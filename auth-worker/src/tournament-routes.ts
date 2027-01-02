// Club-run PDGA events on the club site: PDGA number checks, sign-up with the event's rules and waitlist, payment by
// PayPal (the player can cover PayPal's fee) or Zelle (an admin confirms it arrived), and the admin settings.
// See tournament.ts for the PDGA Competition Manual rules this follows.

import type { Env } from "./env.js";
import * as db from "./db.js";
import * as tdb from "./db-tournament.js";
import { capForDivision, computeOwed, parseDivisionCaps, paypalBase, createOrder as ppCreateOrder, captureOrder as ppCaptureOrder, isCaptureSettled, type OwedConfig } from "./payments.js";
import { clientIp, json, readJson } from "./http.js";
import { asInt, asStr } from "./input.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import { getMember } from "./roster.js";
import { deadlinePassed } from "./event-deadlines.js";
import {
  lookupPdgaEvent, lookupPdgaPlayer, normalPdgaNumber, pdgaApiConfigured, pdgaEventUrl, PdgaApiError, PDGA_ATTRIBUTION, PDGA_PLAYER_CACHE_MAX_MS, type PdgaApiEnv, type PdgaPlayer,
} from "./pdga-api.js";
import { freshPdgaEventCopy, stampPdgaEvent } from "./pdga-event-cache.js";
import {
  eligibilityProblem, nonMemberFeeFor, parseTournamentRules, paypalFeeRates, pdgaCheckMatters, pdgaPlayersUpload, pdgaResultsUpload, tournamentQuote, tournamentRulesInput, zelleCode,
  type PaymentMethod, type PdgaNames, type TournamentRules, type UploadPlayer, type UploadRegistration, type UploadResult, type UploadRound,
} from "./tournament.js";
import { syncPdgaEventResults } from "./pdga-results-sync.js";

type Row = Record<string, unknown>;
type Claims = { sub: string } | null;
const GUEST_REGISTER_IP_LIMIT = 15;

export type TournamentConfig = Row & {
  pdga_event_id?: number | null; pdga_event?: string | null; pdga_rules?: string | null; player_cap?: number | null;
  division_caps?: string | Record<string, number> | null;
  paypal_fee_passthrough?: number | null; zelle_to?: string | null; zelle_name?: string | null; td_email?: string | null;
  registration_open?: number | null; divisions?: string | null; teams?: string | null; play_format?: string | null;
};

/** A club event linked to a PDGA event registers with the tournament rules here. */
export function isTournament(cfg: TournamentConfig | null | undefined): cfg is TournamentConfig {
  return cfg?.pdga_event_id != null && Number(cfg.pdga_event_id) > 0;
}

const apiEnv = (env: Env) => env as unknown as PdgaApiEnv;

function playerView(player: PdgaPlayer) {
  return {
    pdgaNumber: player.pdgaNumber, name: player.name, membershipStatus: player.membershipStatus, membershipExpires: player.membershipExpires,
    rating: player.rating, ratingDate: player.ratingDate, classification: player.classification, url: player.url,
  };
}

/** GET /pdga/player?number=N — a PDGA number checked with the official API (for the registration form). */
export async function handlePdgaPlayerLookup(request: Request, env: Env, origin: string | null): Promise<Response> {
  const number = normalPdgaNumber(new URL(request.url).searchParams.get("number"));
  if (!number) return json({ error: "invalid_pdga_number" }, 400, origin);
  if (!pdgaApiConfigured(apiEnv(env))) return json({ error: "pdga_unavailable" }, 503, origin);
  if (await kvRateLimited(env, "pdgalookup:" + clientIp(request), 30, 60)) return json({ error: "rate_limited" }, 429, origin);
  const refreshThrottled = await kvRateLimited(env, "pdga-refresh:" + clientIp(request) + ":" + number, 3, 300);
  try {
    const player = await lookupPdgaPlayer(apiEnv(env), number, refreshThrottled ? "none" : "lapsed");
    return json({ player: player ? playerView(player) : null, attribution: PDGA_ATTRIBUTION }, 200, origin);
  } catch (error) {
    return json({ error: error instanceof PdgaApiError && error.code === "rate_limited" ? "rate_limited" : "pdga_unavailable" }, 503, origin);
  }
}

function parseAddons(raw: unknown): { ctp?: boolean; ace?: boolean } {
  if (raw && typeof raw === "object") return raw as { ctp?: boolean; ace?: boolean };
  try { return JSON.parse(String(raw || "{}")) as { ctp?: boolean; ace?: boolean }; } catch { return {}; }
}

function rulesOf(cfg: TournamentConfig): TournamentRules {
  return parseTournamentRules(cfg.pdga_rules ?? null);
}

/** What a registration owes the event: entry + add-ons + the non-member fee when it applies. */
export function tournamentOwed(cfg: TournamentConfig, reg: Row): number {
  const standing = reg.pdga_number ? { status: (reg.pdga_status as string | null) ?? null, rating: (reg.pdga_rating as number | null) ?? null } : null;
  const division = (reg.division as string | null) ?? null;
  return computeOwed(cfg as OwedConfig, parseAddons(reg.addons), division) + (isTournament(cfg) ? nonMemberFeeFor(rulesOf(cfg), standing, division) : 0);
}

function quoteFor(env: Env, cfg: TournamentConfig, reg: Row, method: PaymentMethod, donate: boolean) {
  return tournamentQuote({
    owedCents: tournamentOwed(cfg, reg), method, donate, passthrough: Number(cfg.paypal_fee_passthrough) === 1,
    rates: paypalFeeRates(env as unknown as { PAYPAL_FEE_PERCENT?: string; PAYPAL_FEE_FIXED_CENTS?: string }), offerDonation: isTournament(cfg),
  });
}

/** The public part of a tournament's registration page: its PDGA event, rules, cap, the paid field and the waitlist. */
export async function tournamentView(env: Env, eventId: number, cfg: TournamentConfig, registrationId: number | null = null, reg: Row | null = null) {
  const pdgaEvent = freshPdgaEventCopy(cfg.pdga_event) as Row | null;
  const field = await tdb.publicField(env.DB, eventId, new Date(), registrationId);
  const rules = rulesOf(cfg);
  const divisionCaps = parseDivisionCaps(cfg.division_caps);
  const divisionSpotsLeft: Record<string, number> = {};
  for (const [div, divCap] of Object.entries(divisionCaps)) {
    const usedInDiv = Object.entries(field.divisionCounts)
      .filter(([k]) => k.toLowerCase() === div.toLowerCase())
      .reduce((sum, [, n]) => sum + n, 0);
    divisionSpotsLeft[div] = Math.max(0, divCap - usedInDiv);
  }
  return {
    pdgaEventId: Number(cfg.pdga_event_id), pdgaEventUrl: pdgaEventUrl(Number(cfg.pdga_event_id)),
    pdgaEvent: pdgaEvent ? { name: pdgaEvent.name ?? null, tier: pdgaEvent.tier ?? null, startDate: pdgaEvent.startDate ?? null, endDate: pdgaEvent.endDate ?? null } : null,
    rules, cap: cfg.player_cap ?? null, spotsLeft: cfg.player_cap == null ? null : Math.max(0, Number(cfg.player_cap) - field.used),
    divisionCaps, divisionCounts: field.divisionCounts, divisionSpotsLeft,
    field: field.paid, waitlist: field.waitlist, myWaitlistPosition: field.position,
    offerExpired: reg ? tdb.offerExpired(reg) : false,
    payments: {
      paypalFeeCovered: Number(cfg.paypal_fee_passthrough) === 1,
      zelle: cfg.zelle_to ? { to: cfg.zelle_to, name: cfg.zelle_name ?? null } : null,
    },
    tdEmail: cfg.td_email ?? null,
    pdgaLookup: pdgaApiConfigured(apiEnv(env)),
    attribution: PDGA_ATTRIBUTION,
  };
}

/** POST /events/:id/register for a tournament. */
export async function registerForTournament(
  request: Request, env: Env, origin: string | null, eventId: number, cfg: TournamentConfig, claims: Claims, body: Row,
  guest: { memberId: string; token: string } | null,
): Promise<Response> {
  const division = asStr(body.division, 60);
  let divisions: string[] = [];
  try { divisions = JSON.parse(cfg.divisions || "[]"); } catch { divisions = []; }
  if (!Array.isArray(divisions)) divisions = [];
  if (division && divisions.length && !divisions.includes(division)) return json({ error: "invalid_division" }, 400, origin);
  if (divisions.length && !division) return json({ error: "division_required" }, 400, origin);

  let memberId: string;
  let name = "";
  let email: string | null = null;
  let pdgaRaw: unknown = body.pdgaNumber;
  if (claims) {
    memberId = claims.sub;
    const member = await getMember(env.ROSTER, claims.sub);
    name = member?.name ?? "Member";
    if (pdgaRaw == null || pdgaRaw === "") pdgaRaw = member?.pdgaNo ?? null;
  } else {
    if (await kvRateLimited(env, "evreg:" + clientIp(request), GUEST_REGISTER_IP_LIMIT, 60)) return json({ error: "rate_limited" }, 429, origin);
    memberId = guest!.memberId;
    name = asStr(body.name, 80) ?? "";
    email = asStr(body.email, 120);
  }
  const pdgaNumber = pdgaRaw == null || pdgaRaw === "" ? null : normalPdgaNumber(pdgaRaw);
  if (pdgaRaw != null && pdgaRaw !== "" && !pdgaNumber) return json({ error: "invalid_pdga_number" }, 400, origin);

  const rules = rulesOf(cfg);
  let player: PdgaPlayer | null = null;
  let checked = false;
  if (pdgaNumber && pdgaApiConfigured(apiEnv(env))) {
    try {
      player = await lookupPdgaPlayer(apiEnv(env), pdgaNumber, "lapsed");
      checked = true;
    } catch { /* PDGA unreachable: decided below */ }
    if (checked && !player) return json({ error: "pdga_not_found" }, 400, origin);
  }
  if (pdgaNumber && !checked && pdgaCheckMatters(rules, division)) return json({ error: "pdga_unavailable" }, 503, origin);
  if (!name && player) name = player.name;
  if (!name) return json({ error: "name_required" }, 400, origin);
  const standing = checked && player ? { status: player.membershipStatus, rating: player.rating, classification: player.classification } : null;
  const pdgaEvent = freshPdgaEventCopy(cfg.pdga_event) as { tier?: string | null } | null;
  const problem = eligibilityProblem(rules, division, pdgaNumber ? standing ?? { status: null, rating: null } : null, pdgaEvent?.tier ?? null);
  if (problem) return json(problem, 403, origin);

  const existing = await db.getMyRegistration(env.DB, eventId, memberId) as Row | null;
  if (Number(existing?.paid_entry) === 1) {
    // Paid: details can be fixed, but nothing that would change what's owed (exclude fee/donation from paid sum).
    const draft = {
      ...existing,
      division,
      addons: body.addons && typeof body.addons === "object"
        ? JSON.stringify({ ctp: !!(body.addons as Row).ctp, ace: !!(body.addons as Row).ace })
        : existing!.addons,
      pdga_status: standing?.status ?? existing!.pdga_status,
      pdga_rating: standing?.rating ?? existing!.pdga_rating,
      pdga_number: pdgaNumber,
    };
    const paidForEvent = Math.max(0, Number(existing!.amount_paid_cents ?? 0) - Number(existing!.fee_cents ?? 0) - Number(existing!.donation_cents ?? 0));
    const prevOwed = tournamentOwed(cfg, existing!);
    const nextOwed = tournamentOwed(cfg, draft);
    if (nextOwed > prevOwed || (Number(existing!.amount_paid_cents ?? 0) > 0 && nextOwed > paidForEvent)) {
      return json({ error: "paid_addons_locked" }, 409, origin);
    }
  }
  if (!existing) {
    const sched = (await db.getEventSchedule(env.DB, eventId)) as { registration_deadline?: string | null } | null;
    if (deadlinePassed(sched?.registration_deadline)) return json({ error: "registration_closed" }, 403, origin);
  }
  const addons = body.addons && typeof body.addons === "object"
    ? JSON.stringify({ ctp: !!(body.addons as Row).ctp, ace: !!(body.addons as Row).ace })
    : (existing ? ((existing.addons as string | null) ?? null) : null);
  const row = await tdb.registerTournamentPlayer(env.DB, {
    event_id: eventId, member_id: memberId, name, division, team: asStr(body.team, 40), addons, email,
    pdga_number: pdgaNumber, pdga_status: standing?.status ?? null, pdga_rating: standing?.rating ?? null,
  }, cfg.player_cap ?? null, new Date(), capForDivision(cfg, division));
  const view = { registration: row, ...(player ? { player: playerView(player), attribution: PDGA_ATTRIBUTION } : {}) };
  return json(guest && !claims ? { ...view, guestToken: guest.token } : view, 201, origin);
}

type Reg = Row & { id: number; paid_entry?: number; payment_ref?: string | null; waitlisted?: number };

async function refreshLapsedStanding(
  env: Env, cfg: TournamentConfig, reg: Reg, refresh: "none" | "lapsed",
): Promise<Reg> {
  if (!isTournament(cfg) || Number(reg.paid_entry) === 1 || !reg.pdga_number || reg.pdga_status === "current" || !pdgaApiConfigured(apiEnv(env))) {
    return reg;
  }
  try {
    const player = await lookupPdgaPlayer(apiEnv(env), String(reg.pdga_number), refresh);
    if (player && (player.membershipStatus !== reg.pdga_status || player.rating !== reg.pdga_rating)) {
      const now = new Date().toISOString();
      await env.DB.prepare(
        "UPDATE registrations SET pdga_status = ?, pdga_rating = ?, pdga_checked_at = ? WHERE id = ?",
      ).bind(player.membershipStatus, player.rating, now, reg.id).run();
      return { ...reg, pdga_status: player.membershipStatus, pdga_rating: player.rating, pdga_checked_at: now };
    }
  } catch { /* PDGA unreachable: keep stored standing */ }
  return reg;
}

/**
 * /events/:id/pay/{quote,create-order,capture,zelle,zelle/sent} for an event with tournament settings or the new
 * payment options. Members and guests (with their registration token) both pay here.
 */
export async function handleTournamentPay(request: Request, env: Env, origin: string | null, method: string, seg: string[], eventId: number,
  cfg: TournamentConfig, reg: Reg, body: Row): Promise<Response | null> {
  const action = seg[3];
  const donate = body.donate === true || new URL(request.url).searchParams.get("donate") === "1";
  if (action === "quote" && method === "GET") {
    const choice = new URL(request.url).searchParams.get("method") === "zelle" ? "zelle" : "paypal";
    const currentReg = await refreshLapsedStanding(env, cfg, reg, "none");
    return json({ quote: quoteFor(env, cfg, currentReg, choice, donate) }, 200, origin);
  }
  if (method !== "POST") return null;
  if (Number(reg.paid_entry) === 1 && action !== "capture") return json({ error: "already_paid" }, 409, origin);
  if (Number(reg.paid_entry) !== 1 && tdb.offerExpired(reg)) {
    await tdb.moveToWaitlist(env.DB, reg.id, new Date(), { toEnd: true });
    return json({ error: "offer_expired" }, 409, origin);
  }
  if (Number(reg.waitlisted) === 1 && action !== "capture") return json({ error: "waitlisted" }, 409, origin);

  const regDivisionCap = { division: (reg.division as string | null) ?? null, cap: capForDivision(cfg, (reg.division as string | null) ?? null) };
  if (action === "zelle" && seg[4] === "sent") {
    if (isTournament(cfg) && !(await tdb.claimSpot(env.DB, reg.id, eventId, cfg.player_cap ?? null, new Date(), regDivisionCap))) {
      await tdb.moveToWaitlist(env.DB, reg.id);
      return json({ error: "field_full" }, 409, origin);
    }
    const row = await tdb.markZelleSent(env.DB, reg.id);
    if (!row) {
      await tdb.releaseSpot(env.DB, reg.id);
      return json({ error: "not_zelle" }, 409, origin);
    }
    return json({ registration: row }, 200, origin);
  }
  if (action === "zelle") {
    if (!cfg.zelle_to) return json({ error: "zelle_not_offered" }, 409, origin);
    if (isTournament(cfg) && !(await tdb.claimSpot(env.DB, reg.id, eventId, cfg.player_cap ?? null, new Date(), regDivisionCap))) {
      await tdb.moveToWaitlist(env.DB, reg.id);
      return json({ error: "field_full" }, 409, origin);
    }
    const currentReg = await refreshLapsedStanding(env, cfg, reg, "lapsed");
    const quote = quoteFor(env, cfg, currentReg, "zelle", donate);
    if (quote.totalCents <= 0) return json({ error: "nothing_owed" }, 400, origin);
    const row = await tdb.setPaymentChoice(env.DB, currentReg.id, { method: "zelle", feeCents: 0, donationCents: quote.donationCents, zelleCode: zelleCode(eventId, currentReg.id) });
    return json({ registration: row, quote, zelle: { to: cfg.zelle_to, name: cfg.zelle_name ?? null, amountCents: quote.totalCents, memo: row?.zelle_code } }, 200, origin);
  }

  if (!(env.PAYPAL_CLIENT_ID && env.PAYPAL_SECRET)) return json({ error: "payments_not_configured" }, 503, origin);
  const creds = { clientId: env.PAYPAL_CLIENT_ID, secret: env.PAYPAL_SECRET, base: paypalBase(env.PAYPAL_ENV, env.PAYPAL_API_BASE) };
  try {
    if (action === "create-order") {
      const currentReg = await refreshLapsedStanding(env, cfg, reg, "lapsed");
      const quote = quoteFor(env, cfg, currentReg, "paypal", donate);
      if (quote.totalCents <= 0) return json({ error: "nothing_owed" }, 400, origin);
      if (isTournament(cfg) && !(await tdb.spotOpen(env.DB, currentReg.id, eventId, cfg.player_cap ?? null, new Date(), regDivisionCap))) {
        await tdb.moveToWaitlist(env.DB, currentReg.id);
        return json({ error: "field_full" }, 409, origin);
      }
      await tdb.setPaymentChoice(env.DB, currentReg.id, { method: "paypal", feeCents: quote.feeCents, donationCents: quote.donationCents });
      const orderId = await ppCreateOrder(creds, quote.totalCents, isTournament(cfg) ? "GVDG tournament entry" : "GVDG event entry");
      await tdb.setPayPalQuote(env.DB, currentReg.id, orderId, quote.totalCents);
      return json({ orderId, quote }, 200, origin);
    }
    if (action === "capture") {
      const orderId = asStr(body.orderId, 100);
      if (!orderId) return json({ error: "invalid_request" }, 400, origin);
      if (Number(reg.paid_entry) === 1) {
        return reg.payment_ref === orderId ? json({ registration: reg }, 200, origin) : json({ error: "already_paid" }, 409, origin);
      }
      const quote = quoteFor(env, cfg, reg, "paypal", Number(reg.donation_cents ?? 0) > 0);
      const storedOrderId = typeof reg.paypal_order_id === "string" ? reg.paypal_order_id : null;
      const storedTotal = typeof reg.quoted_total_cents === "number" && reg.quoted_total_cents > 0 ? reg.quoted_total_cents : null;
      const expected = storedOrderId === orderId && storedTotal != null ? storedTotal : quote.totalCents;
      // Hold the spot before charging (two players can't both buy the last one), then the order id (no double charge).
      if (isTournament(cfg) && !(await tdb.claimSpot(env.DB, reg.id, eventId, cfg.player_cap ?? null, new Date(), regDivisionCap))) {
        await tdb.moveToWaitlist(env.DB, reg.id);
        return json({ error: "field_full" }, 409, origin);
      }
      if (!(await db.reserveCapture(env.DB, reg.id, orderId))) {
        await tdb.releaseSpot(env.DB, reg.id);
        return json({ error: "capture_in_progress" }, 409, origin);
      }
      let captured;
      try {
        captured = await ppCaptureOrder(creds, orderId);
      } catch (error) {
        await db.releaseCapture(env.DB, reg.id, orderId);
        await tdb.releaseSpot(env.DB, reg.id);
        throw error;
      }
      if (!isCaptureSettled(captured, expected)) {
        await db.releaseCapture(env.DB, reg.id, orderId);
        await tdb.releaseSpot(env.DB, reg.id);
        return json({ error: "payment_incomplete" }, 402, origin);
      }
      const row = await tdb.markTournamentPaid(env.DB, reg.id, { ref: orderId, amountCents: captured.amountCents, paidAt: new Date().toISOString(), method: "paypal", feeCents: quote.feeCents });
      return json({ registration: row ?? (await db.getRegistration(env.DB, reg.id)) }, 200, origin);
    }
  } catch (error) {
    console.error("tournament_paypal_error", error instanceof Error ? error.message : String(error));
    return json({ error: "paypal_error" }, 502, origin);
  }
  return null;
}

/** Admin: /admin/events/:id/tournament (GET, PUT), /admin/events/:id/registrations/:rid/{zelle-received,offer}, /admin/pdga-events/:id. */
/** PDGA's own first and last names for these PDGA numbers, from the stored PDGA player records (no PDGA call). */
async function storedPdgaNames(env: Env, raw: unknown[], now = Date.now()): Promise<PdgaNames> {
  const numbers = [...new Set(raw.map((value) => normalPdgaNumber(value)).filter((n): n is string => Boolean(n)))];
  const names: PdgaNames = new Map();
  if (!numbers.length) return names;
  const freshAfter = now - PDGA_PLAYER_CACHE_MAX_MS;
  for (let offset = 0; offset < numbers.length; offset += 80) {
    const group = numbers.slice(offset, offset + 80);
    const stored = await env.DB.prepare(
      `SELECT pdga_number, data FROM pdga_api_players WHERE pdga_number IN (${group.map(() => "?").join(", ")}) AND fetched_at >= ?`,
    ).bind(...group, freshAfter).all<{ pdga_number: string; data: string | null }>();
    for (const row of stored.results ?? []) {
      try {
        const player = row.data ? JSON.parse(row.data) as { first_name?: unknown; last_name?: unknown } : null;
        if (player && typeof player.first_name === "string" && typeof player.last_name === "string") names.set(row.pdga_number, { first: player.first_name.trim(), last: player.last_name.trim() });
      } catch { /* the first word is the first name */ }
    }
  }
  return names;
}

export async function handleTournamentAdmin(request: Request, env: Env, origin: string | null, method: string, seg: string[]): Promise<Response | null> {
  if (seg[1] === "pdga-events" && method === "GET") {
    const pdgaId = asInt(seg[2]);
    if (pdgaId == null || pdgaId <= 0) return json({ error: "invalid_pdga_event" }, 400, origin);
    if (!pdgaApiConfigured(apiEnv(env))) return json({ error: "pdga_unavailable" }, 503, origin);
    try {
      const event = await lookupPdgaEvent(apiEnv(env), pdgaId);
      return event ? json({ event, attribution: PDGA_ATTRIBUTION }, 200, origin) : json({ error: "pdga_event_not_found" }, 404, origin);
    } catch {
      return json({ error: "pdga_unavailable" }, 503, origin);
    }
  }
  if (seg[1] !== "events") return null;
  const eventId = asInt(seg[2]);
  if (eventId == null) return null;
  // The player list for PDGA Tournament Manager (paid in field order, then the waitlist).
  if (seg[3] === "pdga-players" && method === "GET") {
    const link = await env.DB.prepare("SELECT pdga_event_id FROM event_config WHERE event_id = ?").bind(eventId).first<{ pdga_event_id: number | null }>();
    if (!link) return json({ error: "not_found" }, 404, origin);
    if (link.pdga_event_id == null) return json({ error: "not_pdga_event" }, 400, origin);
    const registrations = (await env.DB.prepare(`SELECT id, name, division, team, pdga_number, paid_entry, paid_at, waitlisted, waitlisted_at
        FROM registrations WHERE event_id = ?`).bind(eventId).all<UploadPlayer>()).results ?? [];
    const upload = pdgaPlayersUpload(registrations, await storedPdgaNames(env, registrations.map((row) => row.pdga_number)));
    return json({ pdgaEventId: link.pdga_event_id, ...upload }, 200, origin);
  }
  // Results for PDGA Tournament Manager: every club event linked to the PDGA event is a round, in date order.
  if (seg[3] === "pdga-results" && method === "GET") {
    const link = await env.DB.prepare("SELECT pdga_event_id FROM event_config WHERE event_id = ?").bind(eventId).first<{ pdga_event_id: number | null }>();
    if (!link) return json({ error: "not_found" }, 404, origin);
    if (link.pdga_event_id == null) return json({ error: "not_pdga_event" }, 400, origin);
    const rounds = (await env.DB.prepare(`SELECT e.id AS eventId, e.name, e.date FROM events e JOIN event_config c ON c.event_id = e.id
        WHERE c.pdga_event_id = ? ORDER BY COALESCE(e.date, ''), COALESCE(e.starts_at, ''), e.id LIMIT 8`).bind(link.pdga_event_id)
      .all<UploadRound>()).results ?? [];
    const ids = rounds.slice(0, 4).map((round) => round.eventId);
    const marks = ids.map(() => "?").join(", ");
    const [results, registrations] = ids.length ? await Promise.all([
      env.DB.prepare(`SELECT event_id, member_id, name, place, total FROM results WHERE event_id IN (${marks})`).bind(...ids).all<UploadResult>(),
      env.DB.prepare(`SELECT event_id, member_id, name, division, pdga_number FROM registrations WHERE event_id IN (${marks}) ORDER BY paid_entry DESC, id`).bind(...ids).all<UploadRegistration>(),
    ]) : [{ results: [] }, { results: [] }];
    const names = await storedPdgaNames(env, (registrations.results ?? []).map((row) => row.pdga_number));
    const upload = pdgaResultsUpload(rounds, results.results ?? [], registrations.results ?? [], names);
    return json({ pdgaEventId: link.pdga_event_id, rounds: rounds.slice(0, 4), ...upload }, 200, origin);
  }
  if (seg[3] === "pdga-sync-results" && method === "POST") {
    const outcome = await syncPdgaEventResults(env, eventId);
    if (!outcome.ok) return json({ error: outcome.error }, outcome.status, origin);
    return json(outcome, 200, origin);
  }
  // The event form's "PDGA-sanctioned event": link (or unlink) only the PDGA event; the rest of the settings stay.
  if (seg[3] === "pdga" && method === "PATCH") {
    const body = (await readJson(request)) ?? {};
    const pdgaEventId = body.pdgaEventId == null || body.pdgaEventId === "" ? null : asInt(body.pdgaEventId);
    if (body.pdgaEventId != null && body.pdgaEventId !== "" && (pdgaEventId == null || pdgaEventId <= 0)) return json({ error: "invalid_pdga_event" }, 400, origin);
    if ((await db.getEventStatus(env.DB, eventId)) == null) return json({ error: "not_found" }, 404, origin);
    let pdgaEvent: string | null = null;
    if (pdgaEventId != null && pdgaApiConfigured(apiEnv(env))) {
      try {
        const info = await lookupPdgaEvent(apiEnv(env), pdgaEventId);
        if (!info) return json({ error: "pdga_event_not_found" }, 404, origin);
        pdgaEvent = stampPdgaEvent(info);
      } catch { /* keep the number; the details are read when the settings are next saved */ }
    }
    const row = await env.DB.prepare(`INSERT INTO event_config (event_id, pdga_event_id, pdga_event) VALUES (?, ?, ?)
        ON CONFLICT(event_id) DO UPDATE SET pdga_event_id = excluded.pdga_event_id,
          pdga_event = CASE
            WHEN excluded.pdga_event_id IS NULL THEN NULL
            WHEN excluded.pdga_event IS NOT NULL THEN excluded.pdga_event
            WHEN excluded.pdga_event_id = event_config.pdga_event_id THEN event_config.pdga_event
            ELSE NULL
          END
        RETURNING pdga_event_id, pdga_event`).bind(eventId, pdgaEventId, pdgaEvent).first<{ pdga_event_id: number | null; pdga_event: string | null }>();
    return json({ pdgaEventId: row?.pdga_event_id ?? null, pdgaEvent: freshPdgaEventCopy(row?.pdga_event) }, 200, origin);
  }
  if (seg[3] === "tournament" && method === "GET") {
    const cfg = (await db.getEventConfig(env.DB, eventId)) as TournamentConfig | null;
    return json({ settings: cfg ? tournamentSettingsView(cfg) : null }, 200, origin);
  }
  if (seg[3] === "tournament" && method === "PUT") {
    const body = (await readJson(request)) ?? {};
    const pdgaEventId = body.pdgaEventId == null || body.pdgaEventId === "" ? null : asInt(body.pdgaEventId);
    if (body.pdgaEventId != null && body.pdgaEventId !== "" && (pdgaEventId == null || pdgaEventId <= 0)) return json({ error: "invalid_pdga_event" }, 400, origin);
    const rules = tournamentRulesInput(body.rules ?? {});
    if (!rules) return json({ error: "invalid_rules" }, 400, origin);
    const cap = body.playerCap == null || body.playerCap === "" ? null : asInt(body.playerCap);
    if (body.playerCap != null && body.playerCap !== "" && (cap == null || cap <= 0 || cap > 1000)) return json({ error: "invalid_cap" }, 400, origin);
    const tdEmail = asStr(body.tdEmail, 120);
    if (tdEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(tdEmail)) return json({ error: "invalid_td_email" }, 400, origin);
    if (pdgaEventId != null && !tdEmail) return json({ error: "td_email_required" }, 400, origin);
    const zelleTo = asStr(body.zelleTo, 120);
    let pdgaEvent: string | null = null;
    if (pdgaEventId != null && pdgaApiConfigured(apiEnv(env))) {
      try {
        const info = await lookupPdgaEvent(apiEnv(env), pdgaEventId);
        if (!info) return json({ error: "pdga_event_not_found" }, 404, origin);
        pdgaEvent = stampPdgaEvent(info);
      } catch { /* keep the number; the event's details are read next time */ }
    }
    const row = await tdb.saveTournamentSettings(env.DB, eventId, {
      pdga_event_id: pdgaEventId, pdga_event: pdgaEvent, pdga_rules: JSON.stringify(rules), player_cap: cap,
      paypal_fee_passthrough: body.paypalFeePassthrough === true ? 1 : 0, zelle_to: zelleTo, zelle_name: zelleTo ? asStr(body.zelleName, 80) : null,
      td_email: tdEmail,
    });
    return json({ settings: row ? tournamentSettingsView(row as TournamentConfig) : null }, 200, origin);
  }
  if (seg[3] === "registrations" && method === "POST" && seg[4] != null) {
    const registrationId = asInt(seg[4]);
    if (registrationId == null) return json({ error: "not_found" }, 404, origin);
    const reg = (await db.getRegistration(env.DB, registrationId)) as Reg | null;
    if (!reg || Number(reg.event_id) !== eventId) return json({ error: "not_found" }, 404, origin);
    const cfg = ((await db.getEventConfig(env.DB, eventId)) ?? {}) as TournamentConfig;
    if (seg[5] === "offer") {
      const res = await tdb.offerSpot(env.DB, eventId, registrationId, cfg.player_cap ?? null, new Date(), parseDivisionCaps(cfg.division_caps));
      return res.ok ? json({ registration: res.registration }, 200, origin) : json({ error: res.error }, 409, origin);
    }
    if (seg[5] === "zelle-received") {
      if (Number(reg.paid_entry) === 1) return json({ error: "already_paid" }, 409, origin);
      if (isTournament(cfg) && tdb.offerExpired(reg)) {
        await tdb.moveToWaitlist(env.DB, registrationId);
        return json({ error: "offer_expired" }, 409, origin);
      }
      const body = (await readJson(request)) ?? {};
      const received = asStr(body.receivedAt, 40);
      const paidAt = received && !Number.isNaN(Date.parse(received)) ? new Date(received).toISOString() : new Date().toISOString();
      const divCapCheck = { division: (reg.division as string | null) ?? null, cap: capForDivision(cfg, (reg.division as string | null) ?? null) };
      if (isTournament(cfg) && !(await tdb.spotOpen(env.DB, registrationId, eventId, cfg.player_cap ?? null, new Date(), divCapCheck))) {
        return json({ error: "field_full" }, 409, origin);
      }
      const amount = tournamentOwed(cfg, reg) + Number(reg.donation_cents ?? 0);
      const row = await tdb.markTournamentPaid(
        env.DB,
        registrationId,
        { ref: "zelle:" + (reg.zelle_code ?? registrationId), amountCents: amount, paidAt, method: "zelle" },
        isTournament(cfg) ? { eventId, cap: cfg.player_cap ?? null, divisionCap: divCapCheck } : undefined,
      );
      if (!row) {
        const latest = (await db.getRegistration(env.DB, registrationId)) as Reg | null;
        return json({ error: Number(latest?.paid_entry) === 1 ? "already_paid" : "field_full" }, 409, origin);
      }
      return json({ registration: row }, 200, origin);
    }
  }
  return null;
}

function tournamentSettingsView(cfg: TournamentConfig) {
  return {
    pdgaEventId: cfg.pdga_event_id ?? null, pdgaEvent: freshPdgaEventCopy(cfg.pdga_event), rules: parseTournamentRules(cfg.pdga_rules ?? null), playerCap: cfg.player_cap ?? null,
    paypalFeePassthrough: Number(cfg.paypal_fee_passthrough) === 1, zelleTo: cfg.zelle_to ?? null, zelleName: cfg.zelle_name ?? null,
    tdEmail: cfg.td_email ?? null,
    divisions: (() => { try { const list = JSON.parse(cfg.divisions || "[]"); return Array.isArray(list) ? list.filter((item) => typeof item === "string") : []; } catch { return []; } })(),
  };
}
