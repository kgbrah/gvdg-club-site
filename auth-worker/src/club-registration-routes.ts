import type { Env } from "./env.js";
import * as db from "./db.js";
import { requireAuth } from "./authz.js";
import { getMember } from "./roster.js";
import { registrationBlocked } from "./membership-year.js";
import { capForDivision, computeOwed, paypalBase, createOrder as ppCreateOrder, captureOrder as ppCaptureOrder, isCaptureSettled, type CaptureResult, type OwedConfig } from "./payments.js";
import { clientIp, json, readJson } from "./http.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import { notifyRegistration } from "./register-notify.js";
import { asInt, asStr } from "./input.js";
import { deadlinePassed } from "./event-deadlines.js";
import * as shopDb from "./shop-db.js";
import { createWalletDebitOnce, findWalletTransactionByIdempotencyKey } from "./wallet-idempotency.js";
import { handleTournamentPay, isTournament, registerForTournament, tournamentView, type TournamentConfig } from "./tournament-routes.js";

const GUEST_REGISTER_IP_LIMIT = 15; // guest sign-ups per IP per minute

/** A guest manages their own registration with a random token (returned at register time): member_id
 *  is "g_<token>". Read it from ?gt= (GET/DELETE) or the JSON body (POST). Members use their JWT sub. */
function guestMemberId(request: Request, body?: Record<string, unknown> | null): string | null {
  const fromQuery = asStr(new URL(request.url).searchParams.get("gt") ?? undefined, 64);
  const fromBody = body ? asStr(body.guestToken, 64) : null;
  const t = fromQuery || fromBody;
  return t ? "g_" + t : null;
}
function genGuestToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
}

function parseAddons(raw: unknown): { ctp?: boolean; ace?: boolean } {
  if (raw && typeof raw === "object") return raw as { ctp?: boolean; ace?: boolean };
  try { return JSON.parse(String(raw || "{}")) as { ctp?: boolean; ace?: boolean }; } catch { return {}; }
}

function eventWalletKeys(eventId: number, regId: number) {
  return {
    paymentRef: "wallet:event:" + eventId + ":reg:" + regId,
    debitKey: "event_entry:" + regId,
  };
}

async function payEventWithWallet(env: Env, origin: string | null, eventId: number, memberId: string): Promise<Response> {
  if (await kvRateLimited(env, "evwallet:" + memberId, 10, 60)) return json({ error: "rate_limited" }, 429, origin);
  const member = await getMember(env.ROSTER, memberId);
  if (!member) return json({ error: "unauthorized" }, 401, origin);
  const cfg = (await db.getEventConfig(env.DB, eventId)) as TournamentConfig | null;
  if (isTournament(cfg)) return json({ error: "wallet_not_allowed_for_tournament" }, 409, origin);
  const reg = (await db.getMyRegistration(env.DB, eventId, memberId)) as { id: number; division?: string | null; addons?: string; paid_entry?: number; payment_ref?: string } | null;
  if (!reg) return json({ error: "not_registered" }, 400, origin);
  const owed = computeOwed((cfg ?? {}) as OwedConfig, parseAddons(reg.addons), reg.division ?? null);
  if (owed <= 0) return json({ error: "nothing_owed" }, 400, origin);

  const balanceFor = () => shopDb.walletBalance(env.DB, memberId);
  if (reg.paid_entry === 1) return json({ registration: reg, balance_cents: await balanceFor() }, 200, origin);

  const { paymentRef, debitKey } = eventWalletKeys(eventId, reg.id);
  const prior = await findWalletTransactionByIdempotencyKey(env.DB, debitKey);
  if (prior) {
    const priorAmount = Number(prior.amount_cents);
    const priorId = Number(prior.id);
    const reversed = Number.isFinite(priorId)
      ? await findWalletTransactionByIdempotencyKey(env.DB, `reverse:wallet:${priorId}`)
      : null;
    if (priorAmount === -owed && !reversed && String(prior.member_id ?? "") === memberId) {
      const updated = await db.markRegistrationPaid(env.DB, reg.id, paymentRef, owed);
      return json({ registration: updated ?? (await db.getRegistration(env.DB, reg.id)), transaction: prior, balance_cents: await balanceFor() }, 200, origin);
    }
    return json({ error: "payment_reconciliation_required" }, 409, origin);
  }

  const balance = await balanceFor();
  if (balance < owed) return json({ error: "insufficient_store_credit", balance_cents: balance, total_cents: owed }, 402, origin);

  if (!(await db.reserveCapture(env.DB, reg.id, paymentRef))) {
    return json({ error: "capture_in_progress" }, 409, origin);
  }

  const debit = await createWalletDebitOnce(env.DB, {
    member_id: memberId,
    member_name: member.name,
    amount_cents: -owed,
    transaction_type: "debit",
    source: "event_entry",
    event_id: eventId,
    note: "Event entry #" + eventId,
    idempotency_key: debitKey,
  });
  if (!debit.ok) {
    await db.releaseCapture(env.DB, reg.id, paymentRef);
    if (debit.error === "insufficient_balance") {
      return json({ error: "insufficient_store_credit", balance_cents: await balanceFor(), total_cents: owed }, 402, origin);
    }
    return json({ error: "payment_failed" }, 409, origin);
  }

  const updated = await db.markRegistrationPaid(env.DB, reg.id, paymentRef, owed);
  return json({
    registration: updated ?? (await db.getRegistration(env.DB, reg.id)),
    transaction: debit.transaction,
    balance_cents: await balanceFor(),
  }, debit.created ? 201 : 200, origin);
}

export async function handleClubRegistration(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
  ctx?: ExecutionContext,
): Promise<Response | null> {
  if (seg[0] !== "events" || !(seg[2] === "registration" || seg[2] === "register" || seg[2] === "checkin" || seg[2] === "pay")) return null;
  const eid = asInt(seg[1]);
  if (eid == null) return json({ error: "not_found" }, 404, origin);
  // Auth is OPTIONAL: members act via their JWT, guests via a registration token. Only `pay` requires a member.
  const claims = await requireAuth(request, env);
  // A present-but-invalid bearer token is an EXPIRED session, not a guest — say so (so the UI re-prompts
  // login) instead of silently falling through to the name-required guest path (the old confusing error).
  if (!claims && (request.headers.get("authorization") || "").toLowerCase().startsWith("bearer ")) {
    return json({ error: "session_expired" }, 401, origin);
  }

  // Club-run PDGA events: guests pay too (with their registration token), and the payment options are the event's.
  if (seg[2] === "pay" && (method === "POST" || method === "GET") && seg[3] !== "wallet") {
    const cfg = (await db.getEventConfig(env.DB, eid)) as TournamentConfig | null;
    if (isTournament(cfg)) {
      const body = method === "POST" ? ((await readJson(request)) ?? {}) : {};
      const memberId = claims ? claims.sub : guestMemberId(request, body);
      if (!memberId) return json({ error: "unauthorized" }, 401, origin);
      const reg = (await db.getMyRegistration(env.DB, eid, memberId)) as ({ id: number } & Record<string, unknown>) | null;
      if (!reg) return json({ error: "not_registered" }, 400, origin);
      return (await handleTournamentPay(request, env, origin, method, seg, eid, cfg, reg, body)) ?? json({ error: "not_found" }, 404, origin);
    }
  }
  if (seg[2] === "pay" && method === "POST") {
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    if (seg[3] === "wallet") return payEventWithWallet(env, origin, eid, claims.sub);
    if (!(env.PAYPAL_CLIENT_ID && env.PAYPAL_SECRET)) return json({ error: "payments_not_configured" }, 503, origin);
    const reg = (await db.getMyRegistration(env.DB, eid, claims.sub)) as { id: number; division?: string | null; addons?: string; paid_entry?: number; payment_ref?: string } | null;
    if (!reg) return json({ error: "not_registered" }, 400, origin);
    const cfg = (await db.getEventConfig(env.DB, eid)) as OwedConfig | null;
    let addons: { ctp?: boolean; ace?: boolean } = {};
    try { addons = JSON.parse(reg.addons || "{}"); } catch { addons = {}; }
    const owed = computeOwed(cfg ?? {}, addons, reg.division ?? null);
    if (owed <= 0) return json({ error: "nothing_owed" }, 400, origin);
    const creds = { clientId: env.PAYPAL_CLIENT_ID, secret: env.PAYPAL_SECRET, base: paypalBase(env.PAYPAL_ENV, env.PAYPAL_API_BASE) };
    try {
      if (seg[3] === "create-order") {
        if (reg.paid_entry === 1) return json({ error: "already_paid" }, 409, origin);
        const orderId = await ppCreateOrder(creds, owed, "GVDG event entry");
        return json({ orderId }, 200, origin);
      }
      if (seg[3] === "capture") {
        const b = (await readJson(request)) ?? {};
        const orderId = asStr(b.orderId, 100);
        if (!orderId) return json({ error: "invalid_request" }, 400, origin);
        if (reg.paid_entry === 1) {
          return reg.payment_ref === orderId ? json({ registration: reg }, 200, origin) : json({ error: "already_paid" }, 409, origin);
        }
        // Reserve this registration for exactly one order id BEFORE charging PayPal, so two
        // concurrently-approved orders can't both capture and double-charge the member.
        if (!(await db.reserveCapture(env.DB, reg.id, orderId))) {
          return json({ error: "capture_in_progress" }, 409, origin);
        }
        let cap: CaptureResult;
        try {
          cap = await ppCaptureOrder(creds, orderId);
        } catch (e) {
          await db.releaseCapture(env.DB, reg.id, orderId);
          throw e;
        }
        // Same settled-funds gate as the pro-shop path: reject unsettled (PENDING eCheck) or
        // wrong-currency captures so a registration is never marked PAID on money that may not clear.
        if (!isCaptureSettled(cap, owed)) {
          await db.releaseCapture(env.DB, reg.id, orderId);
          return json({ error: "payment_incomplete" }, 402, origin);
        }
        const updated = await db.markRegistrationPaid(env.DB, reg.id, orderId, cap.amountCents);
        return json({ registration: updated ?? (await db.getRegistration(env.DB, reg.id)) }, 200, origin);
      }
    } catch (e) {
      console.error("event_paypal_error", e instanceof Error ? e.message : String(e));
      return json({ error: "paypal_error" }, 502, origin);
    }
    return json({ error: "not_found" }, 404, origin);
  }

  if (seg[2] === "registration" && method === "GET") {
    const memberId = claims ? claims.sub : guestMemberId(request);
    const [registration, rawConfig] = await Promise.all([
      memberId ? db.getMyRegistration(env.DB, eid, memberId) : Promise.resolve(null),
      db.getEventConfig(env.DB, eid) as Promise<TournamentConfig | null>,
    ]);
    const config = rawConfig ? (({ pdga_event: _ignored, ...rest }) => rest)(rawConfig) : null;
    // A club-run PDGA event also shows its PDGA event, rules, cap, the paid field and the waitlist.
    const tournament = isTournament(rawConfig)
      ? await tournamentView(env, eid, rawConfig, registration ? Number((registration as { id?: unknown }).id) : null, registration as Record<string, unknown> | null) : null;
    return json(tournament ? { config, registration, tournament } : { config, registration }, 200, origin);
  }
  if (seg[2] === "register" && method === "POST") {
    const status = await db.getEventStatus(env.DB, eid);
    if (status !== "scheduled" && status !== "live") return json({ error: "registration_closed" }, 403, origin);
    if (status === "live") {
      try {
        if (env.LIVE) {
          const snap = (await (await env.LIVE.get(env.LIVE.idFromName("event:" + eid)).fetch("https://do/snapshot")).json().catch(() => ({}))) as { status?: string };
          if (snap.status === "live") return json({ error: "event_live", message: "Scoring has started. Ask an admin to add you to a live card." }, 409, origin);
        }
      } catch { /* ignore */ }
    }
    const cfg = (await db.getEventConfig(env.DB, eid)) as { registration_open?: number; divisions?: string; teams?: string | null; play_format?: string | null } | null;
    if (!cfg || cfg.registration_open !== 1) return json({ error: "registration_closed" }, 403, origin);
    const b = (await readJson(request)) ?? {};
    if (isTournament(cfg as TournamentConfig)) {
      const token = claims ? "" : (asStr(b.guestToken, 64) || genGuestToken());
      return registerForTournament(request, env, origin, eid, cfg as TournamentConfig, claims, b, claims ? null : { memberId: "g_" + token, token });
    }
    const division = asStr(b.division, 60);
    let divs: string[] = [];
    try { divs = JSON.parse(cfg.divisions || "[]"); } catch { divs = []; }
    if (!Array.isArray(divs)) divs = [];
    if (division && divs.length && !divs.includes(division)) return json({ error: "invalid_division" }, 400, origin);
    let teamNames: string[] = [];
    try { teamNames = JSON.parse(cfg.teams || "[]"); } catch { teamNames = []; }
    if (!Array.isArray(teamNames)) teamNames = [];
    teamNames = teamNames.filter((item) => typeof item === "string");
    const team = asStr(b.team, 40);
    if (cfg.play_format === "teams" && teamNames.length && (!team || !teamNames.includes(team))) {
      return json({ error: "invalid_team" }, 400, origin);
    }

    // Resolve who is registering: a signed-in member, or a guest (name required; gets a token to manage it).
    let memberId: string, name: string, email: string | null = null, guestToken: string | null = null;
    let rosterMember: Awaited<ReturnType<typeof getMember>> = null;
    if (claims) {
      memberId = claims.sub;
      rosterMember = await getMember(env.ROSTER, claims.sub);
      name = rosterMember?.name ?? "Member";
    } else {
      if (await kvRateLimited(env, "evreg:" + clientIp(request), GUEST_REGISTER_IP_LIMIT, 60)) return json({ error: "rate_limited" }, 429, origin);
      name = asStr(b.name, 80) ?? "";
      if (!name) return json({ error: "name_required" }, 400, origin);
      email = asStr(b.email, 120);
      guestToken = asStr(b.guestToken, 64) || genGuestToken(); // reuse the token to edit an existing guest reg
      memberId = "g_" + guestToken;
    }

    const existing = (await db.getMyRegistration(env.DB, eid, memberId)) as { division?: string | null; addons?: string | null; paid_entry?: number; amount_paid_cents?: number } | null;
    const divCap = division ? capForDivision(cfg as unknown as OwedConfig, division) : null;
    if (divCap != null && division) {
      const countRow = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM registrations WHERE event_id = ? AND LOWER(COALESCE(division, '')) = LOWER(?) AND member_id != ?",
      ).bind(eid, division, memberId).first<{ n?: number }>();
      if (Number(countRow?.n ?? 0) >= divCap) {
        return json({ error: "division_full", division, cap: divCap }, 409, origin);
      }
    }
    const addons = b.addons && typeof b.addons === "object"
      ? JSON.stringify({ ctp: !!(b.addons as Record<string, unknown>).ctp, ace: !!(b.addons as Record<string, unknown>).ace })
      : b.addons === undefined && existing ? (existing.addons ?? null) : null;
    // Once entry is paid, a re-registration must not silently add a paid add-on (ace pot / CTP) that was
    // never charged — that would put the registrant into a real-cash pool for free. Block any change that
    // raises the amount owed above what was actually captured (removing add-ons / editing division is fine).
    if (existing?.paid_entry === 1) {
      const owedNow = computeOwed(cfg as unknown as OwedConfig, addons ? (JSON.parse(addons) as { ctp?: boolean; ace?: boolean }) : {}, division);
      if (owedNow > (existing.amount_paid_cents ?? 0)) return json({ error: "paid_addons_locked" }, 409, origin);
    }
    if (!existing) {
      if (registrationBlocked(rosterMember)) return json({ error: "membership_lapsed" }, 403, origin);
      // A passed registration deadline closes NEW sign-ups; an existing registrant can still edit/withdraw.
      const sched = (await db.getEventSchedule(env.DB, eid)) as { registration_deadline?: string | null } | null;
      if (deadlinePassed(sched?.registration_deadline)) return json({ error: "registration_closed" }, 403, origin);
    }
    const row = await db.registerForEvent(env.DB, { event_id: eid, member_id: memberId, name, division, team, addons, email });
    // Email a guest (who gave an address) a confirmation + manage/cancel link so they can withdraw from
    // any device. Members manage via their account; this is a no-op unless RESEND_API_KEY is configured.
    if (guestToken && email) {
      const ev = (await db.getEvent(env.DB, eid)) as { name?: string; date?: string | null } | null;
      const owedCents = computeOwed(cfg as unknown as OwedConfig, addons ? (JSON.parse(addons) as { ctp?: boolean; ace?: boolean }) : {}, division);
      const manageUrl = origin ? `${origin}/events.html#manage=${eid}-${guestToken}` : null;
      ctx?.waitUntil(notifyRegistration(env, { to: email, name, eventName: ev?.name ?? "your event", eventDate: ev?.date ?? null, manageUrl, owedCents }));
    }
    return json(guestToken ? { registration: row, guestToken } : { registration: row }, 201, origin);
  }
  if (seg[2] === "register" && method === "DELETE") {
    const memberId = claims ? claims.sub : guestMemberId(request);
    if (!memberId) return json({ error: "unauthorized" }, 401, origin);
    const reg = (await db.getMyRegistration(env.DB, eid, memberId)) as { paid_entry?: number } | null;
    if (reg?.paid_entry === 1) return json({ error: "paid_contact_admin" }, 403, origin);
    // No self-withdraw once the event has started or finished — deleting the registration mid-round would
    // desync the registration roster from live scoring / final results. An admin must handle those cases.
    const status = await db.getEventStatus(env.DB, eid);
    if (status === "live" || status === "final") return json({ error: "event_started" }, 409, origin);
    await db.withdrawRegistration(env.DB, eid, memberId);
    return json({ ok: true }, 200, origin);
  }
  if (seg[2] === "checkin" && method === "POST") {
    const b = (await readJson(request)) ?? {};
    const memberId = claims ? claims.sub : guestMemberId(request, b);
    if (!memberId) return json({ error: "unauthorized" }, 401, origin);
    const sched = (await db.getEventSchedule(env.DB, eid)) as { checkin_deadline?: string | null } | null;
    if (deadlinePassed(sched?.checkin_deadline)) return json({ error: "checkin_closed" }, 403, origin);
    const row = await db.setCheckedIn(env.DB, eid, memberId, true);
    return row ? json({ registration: row }, 200, origin) : json({ error: "not_registered" }, 404, origin);
  }
  return json({ error: "not_found" }, 404, origin);
}
