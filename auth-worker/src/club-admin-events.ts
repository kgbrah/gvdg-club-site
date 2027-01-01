import type { Env } from "./env.js";
import * as db from "./db.js";
import * as shopDb from "./shop-db.js";
import { EVENT_FORMATS, EVENT_STATUSES, EVENT_TYPES } from "./db.js";
import { assignShotgun, assignTeams } from "./assign.js";
import { getMember } from "./roster.js";
import { json, readJson } from "./http.js";
import { asInt, asIsoTimestamp, asStr, inSet, namedStringArray, validEventCoursesInput, validEventInput } from "./input.js";
import { AdminLiveConfigError, adminLiveScoringConfigJson, withPreservedPuttingStations } from "./admin-live-config.js";
import { isLiveFormatError, normalizeLiveScoringConfig } from "./live-format.js";
import { inlineLayout } from "./admin-event-layout.js";
import { defaultCtpPayoutNote } from "./admin-payout-notes.js";
import { queueRatingRepair } from "./rating-store.js";
import { playersMatch } from "./player-identity.js";
import { isTournament, type TournamentConfig } from "./tournament-routes.js";
import { createWalletCreditOnce } from "./wallet-idempotency.js";
import { broadcastClubAnnouncement } from "./club-announcements.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import { recordMemberNotices } from "./member-messages.js";
import { notifyMembers } from "./member-push.js";

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const hasField = (body: Record<string, unknown>, field: string): boolean => Object.prototype.hasOwnProperty.call(body, field);

function eventIdOf(row: unknown): number | null {
  if (!row || typeof row !== "object" || !("id" in row)) return null;
  const id = (row as { id?: unknown }).id;
  return typeof id === "number" ? id : null;
}

async function scoringConfigFromBody(
  body: Record<string, unknown>,
  dbLike?: Env["DB"],
  eventId?: number,
): Promise<{ playFormat: "singles" | "doubles"; live: string } | null | "invalid"> {
  const hasPlay = hasField(body, "play_format");
  const hasLive = hasField(body, "liveScoringConfig") || hasField(body, "live_scoring_config");
  if (!hasPlay && !hasLive) return null;
  const rawPlay = body.play_format;
  if (rawPlay != null && rawPlay !== "" && rawPlay !== "singles" && rawPlay !== "doubles") return "invalid";
  const playFormat = rawPlay === "doubles" ? "doubles" : "singles";
  const rawLive = hasField(body, "liveScoringConfig") ? body.liveScoringConfig : body.live_scoring_config;
  try {
    const resolvedRaw = dbLike && eventId != null && rawLive != null
      ? await withPreservedPuttingStations(dbLike, eventId, rawLive)
      : rawLive;
    const normalized = resolvedRaw == null
      ? normalizeLiveScoringConfig({ groupFormat: playFormat, scoringStyle: body.format === "matchplay" ? "matchplay" : body.format === "putting" ? "putting" : "stroke", handicap: false })
      : normalizeLiveScoringConfig(resolvedRaw);
    const groupFormat = normalized.scoringStyle === "putting" ? "singles" : playFormat;
    return { playFormat: groupFormat, live: JSON.stringify({ ...normalized, groupFormat }) };
  } catch (error) {
    if (isLiveFormatError(error)) return "invalid";
    throw error;
  }
}

function rosterHasPlayer(
  rows: readonly { member_id?: string | null; name?: string | null }[],
  candidate: { memberId?: string | null; name?: string | null },
): boolean {
  const memberId = String(candidate.memberId || "").trim();
  const name = String(candidate.name || "").trim();
  return rows.some((row) => {
    const rowId = String(row.member_id || "").trim();
    if (memberId && rowId && memberId === rowId) return true;
    return Boolean(name && row.name && playersMatch(name, row.name));
  });
}

async function liveScoringActive(env: Env, eventId: number): Promise<boolean> {
  if (!env.LIVE) return false;
  try {
    const stub = env.LIVE.get(env.LIVE.idFromName("event:" + eventId));
    const res = await stub.fetch("https://do/snapshot");
    const data = (await res.json().catch(() => ({}))) as { status?: string };
    return data.status === "live" || data.status === "final";
  } catch {
    return false;
  }
}

const scoringStartedBody = {
  error: "scoring_started",
  message: "Live scoring already started. Add or remove players on the live scorecard instead.",
};

const liveViaScoringBody = {
  error: "live_via_scoring",
  message: "Start the round from Live Scoring. Setting an event to Live here does not start a card.",
};

function uniqueMemberIds(raw: unknown): { ids: string[]; error: "invalid_members" | "too_many_members" | null } {
  if (!Array.isArray(raw)) return { ids: [], error: "invalid_members" };
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const id = asStr(item, 64);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (!ids.length) return { ids: [], error: "invalid_members" };
  // Stay under Workers Free's 50 D1 queries/invocation even if each batch statement counts:
  // status + existing roster + N inserts + final roster. 40 leaves headroom.
  if (ids.length > 40) return { ids: [], error: "too_many_members" };
  return { ids, error: null };
}

function registrationAddonsJson(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const addons = raw as Record<string, unknown>;
  return JSON.stringify({ ctp: !!addons.ctp, ace: !!addons.ace });
}

function withPrimaryLayout(input: db.EventInput, layoutId: number): db.EventInput {
  if (!input.event_courses?.length) return { ...input, layout_id: layoutId };
  return {
    ...input,
    layout_id: layoutId,
    event_courses: input.event_courses.map((course, index) => (index === 0 ? { ...course, layout_id: layoutId } : course)),
  };
}

const LIVE_CTP_PRUNE_ATTEMPTS = 3;

async function pruneLiveCtpClaim(env: Env, eventId: number, ctpId: number): Promise<boolean> {
  for (let attempt = 0; attempt < LIVE_CTP_PRUNE_ATTEMPTS; attempt++) {
    try {
      const stub = env.LIVE.get(env.LIVE.idFromName("event:" + eventId));
      const res = await stub.fetch("https://do/ctp-forget", {
        method: "POST",
        body: JSON.stringify({ ctpId }),
        headers: { "X-Auth-Admin": "true" },
      });
      if (res.ok) return true;
    } catch {
      // Retry transient Durable Object failures before refusing the delete.
    }
  }
  return false;
}

export async function handleAdminEvents(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
  adminId: string,
  id: number | null,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  if (seg[3] === "players" && id != null) {
    if (method === "POST") {
      const b = await readJson(request);
      const name = b && asStr(b.name, 100);
      if (!b || !name) return json({ error: "invalid_player" }, 400, origin);
      if (await liveScoringActive(env, id)) return json(scoringStartedBody, 409, origin);
      const existingRegs = (await db.listRegistrations(env.DB, id)) as { member_id?: string | null; name?: string | null }[];
      const ev = (await db.getEvent(env.DB, id)) as { players?: { member_id?: string | null; name?: string | null }[] } | null;
      const existingPlayers = Array.isArray(ev?.players) ? ev.players : [];
      const memberId = asStr(b.member_id, 64);
      if (rosterHasPlayer([...existingRegs, ...existingPlayers], { memberId, name })) {
        return json({ error: "already_registered" }, 409, origin);
      }
      const row = await db.addEventPlayer(env.DB, { event_id: id, member_id: memberId, name, pdga_no: asStr(b.pdga_no, 20), division: asStr(b.division, 40), team: asStr(b.team, 40) });
      return json({ player: row }, 201, origin);
    }
    if (method === "DELETE" && seg[4] != null) {
      const pid = asInt(seg[4]);
      if (pid == null) return json({ error: "not_found" }, 404, origin);
      if (await liveScoringActive(env, id)) return json(scoringStartedBody, 409, origin);
      await db.removeEventPlayer(env.DB, id, pid);
      return json({ ok: true }, 200, origin);
    }
  }
  if (seg[3] === "config" && id != null && method === "PUT") {
    const b = (await readJson(request)) ?? {};
    const divs = namedStringArray(b.divisions, 40, 40);
    const fmt = b.play_format == null ? null : (inSet(["singles", "doubles", "teams"], b.play_format) ? (b.play_format as string) : undefined);
    if (fmt === undefined) return json({ error: "invalid_config" }, 400, origin);
    const teams = Object.prototype.hasOwnProperty.call(b, "teams") ? namedStringArray(b.teams, 24, 40) : null;
    let liveScoringConfig: string;
    try {
      liveScoringConfig = await adminLiveScoringConfigJson({ env, eventId: id, body: b, playFormat: fmt });
    } catch (error) {
      if (error instanceof AdminLiveConfigError) return json({ error: "invalid_config" }, 400, origin);
      throw error;
    }
    const parseFee = (raw: unknown): number | null | "invalid" => {
      if (raw == null || raw === "") return null;
      const n = asInt(raw);
      return n == null || n < 0 || n > 10_000_000 ? "invalid" : n;
    };
    const parseDivisionFees = (raw: unknown): string | null | "invalid" => {
      if (raw === undefined) return null;
      if (raw == null || raw === "") return "{}";
      if (typeof raw !== "object" || Array.isArray(raw)) return "invalid";
      const out: Record<string, number> = {};
      const blocked = new Set(["__proto__", "constructor", "prototype"]);
      for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
        const key = String(rawKey || "").trim().slice(0, 40);
        if (!key || blocked.has(key.toLowerCase())) continue;
        if (rawVal == null || rawVal === "") continue;
        const cents = asInt(rawVal);
        if (cents == null || cents < 0 || cents > 10_000_000) return "invalid";
        out[key] = cents;
      }
      return JSON.stringify(out);
    };
    const parseDivisionCapsInput = (raw: unknown): string | null | "invalid" => {
      if (raw === undefined) return null;
      if (raw == null || raw === "") return "{}";
      if (typeof raw !== "object" || Array.isArray(raw)) return "invalid";
      const out: Record<string, number> = {};
      const blocked = new Set(["__proto__", "constructor", "prototype"]);
      for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
        const key = String(rawKey || "").trim().slice(0, 40);
        if (!key || blocked.has(key.toLowerCase())) continue;
        if (rawVal == null || rawVal === "") continue;
        const cap = asInt(rawVal);
        if (cap == null || cap < 1 || cap > 500) return "invalid";
        out[key] = cap;
      }
      return JSON.stringify(out);
    };
    const entryFee = parseFee(b.entry_fee_cents);
    const ctpFee = parseFee(b.ctp_fee_cents);
    const aceFee = parseFee(b.ace_fee_cents);
    const divisionEntryFees = Object.prototype.hasOwnProperty.call(b, "division_entry_fees")
      ? parseDivisionFees(b.division_entry_fees)
      : null;
    const divisionCaps = Object.prototype.hasOwnProperty.call(b, "division_caps")
      ? parseDivisionCapsInput(b.division_caps)
      : null;
    if (entryFee === "invalid" || ctpFee === "invalid" || aceFee === "invalid" || divisionEntryFees === "invalid" || divisionCaps === "invalid") {
      return json({ error: "invalid_config" }, 400, origin);
    }
    const row = await db.upsertEventConfig(env.DB, id, {
      registration_open: b.registration_open ? 1 : 0, entry_fee_cents: entryFee, division_entry_fees: divisionEntryFees, division_caps: divisionCaps, ctp_fee_cents: ctpFee,
      ace_fee_cents: aceFee, divisions: divs, teams, play_format: fmt, live_scoring_config: liveScoringConfig, notes: asStr(b.notes, 2000),
    });
    return json({ config: row }, 200, origin);
  }
  if (seg[3] === "nudge-checkin" && id != null && method === "POST") {
    const ev = (await db.getEvent(env.DB, id)) as { id?: number; name?: string | null; status?: string | null } | null;
    if (!ev) return json({ error: "not_found" }, 404, origin);
    if (ev.status !== "scheduled" && ev.status !== "live") {
      return json({ error: "event_not_active", message: "Check-in reminders are only available for scheduled or live events." }, 409, origin);
    }
    const b = (await readJson(request)) ?? {};
    const customMessage = asStr(b.message, 160);
    const regs = (await db.listRegistrations(env.DB, id)) as Array<{ member_id?: string | null; checked_in?: number | null; waitlisted?: number | null }>;
    const pending = regs.filter((r) => Number(r.checked_in) !== 1 && Number(r.waitlisted) !== 1);
    const memberIds = [...new Set(
      pending
        .map((r) => String(r.member_id || "").trim())
        .filter((mid) => Boolean(mid) && !mid.startsWith("g_")),
    )];
    const skippedGuests = pending.filter((r) => !r.member_id || String(r.member_id).startsWith("g_")).length;
    if (memberIds.length === 0) {
      return json({ nudged: 0, skippedGuests }, 200, origin);
    }
    if (await kvRateLimited(env, `checkin-nudge:${id}`, 1, 1800)) {
      return json({ error: "nudge_cooldown", retryAfterSeconds: 1800 }, 429, origin);
    }
    const title = `Check in: ${String(ev.name || "Club event").trim()}`.slice(0, 80);
    const body = (customMessage || "Check-in is open — open the member app to check in before tee-off.").slice(0, 180);
    const href = `/gvdg-members.html#events?event=${id}`;
    const bucket = Math.floor(Date.now() / 1_800_000);
    const refKey = `event-checkin-${id}:${bucket}`;
    await recordMemberNotices(env, memberIds, { kind: "event", title, body, href, refKey }, 200).catch(() => {});
    const pushTargets = memberIds.slice(0, 40);
    for (let i = 0; i < pushTargets.length; i += 20) {
      notifyMembers(ctx, env, pushTargets.slice(i, i + 20), "announcements", {
        title,
        body,
        url: href,
        tag: `event-checkin-${id}`,
      });
    }
    return json({ nudged: memberIds.length, skippedGuests }, 200, origin);
  }
  if (seg[3] === "registrations" && id != null) {
    if (method === "GET" && seg[4] == null) return json({ registrations: await db.listRegistrations(env.DB, id) }, 200, origin);
    if (method === "POST" && seg[4] == null) {
      const b = (await readJson(request)) ?? {};
      const parsed = uniqueMemberIds(b.member_ids);
      if (parsed.error) return json({ error: parsed.error }, 400, origin);
      const status = await db.getEventStatus(env.DB, id);
      if (status == null) return json({ error: "not_found" }, 404, origin);
      // Live scoring snapshots the roster into the Durable Object at start. Adding D1
      // registrations after that would leave the member with no live card. Cash signup
      // is allowed while the event is scheduled, and also if someone marked it Live
      // before actually starting scoring.
      if (status !== "scheduled" && status !== "live") return json({ error: "event_not_open" }, 403, origin);
      if (status === "live" && await liveScoringActive(env, id)) return json(scoringStartedBody, 409, origin);
      const division = asStr(b.division, 60);
      const team = asStr(b.team, 40);
      const addons = registrationAddonsJson(b.addons);
      const paid = b.paid_entry === true ? 1 : 0;
      const existing = (await db.listRegistrations(env.DB, id)) as { id?: number; member_id?: string | null; name?: string | null }[];
      const added: { id: number; member_id: string; name: string }[] = [];
      const skipped: { member_id: string; reason: string }[] = [];
      const pending: { member_id: string; name: string }[] = [];
      for (const memberId of parsed.ids) {
        const member = await getMember(env.ROSTER, memberId);
        if (!member) {
          skipped.push({ member_id: memberId, reason: "not_found" });
          continue;
        }
        if (rosterHasPlayer([...existing, ...pending], { memberId, name: member.name })) {
          skipped.push({ member_id: memberId, reason: "already_registered" });
          continue;
        }
        pending.push({ member_id: memberId, name: member.name });
      }
      if (pending.length) {
        await db.runBatch(
          env.DB,
          pending.map((row) =>
            db.registerMemberStmt(env.DB, {
              event_id: id,
              member_id: row.member_id,
              name: row.name,
              division,
              team,
              addons,
              paid_entry: paid,
            }),
          ),
        );
      }
      const registrations = pending.length
        ? ((await db.listRegistrations(env.DB, id)) as { id?: number; member_id?: string | null; name?: string | null }[])
        : existing;
      const after = new Map(registrations.map((row) => [String(row.member_id || ""), row]));
      for (const row of pending) {
        const created = after.get(row.member_id);
        if (created?.id != null) added.push({ id: created.id, member_id: row.member_id, name: row.name });
        else skipped.push({ member_id: row.member_id, reason: "failed" });
      }
      return json({ registrations, added, skipped }, 200, origin);
    }
    if (method === "PATCH" && seg[4] != null) {
      const rid = asInt(seg[4]);
      if (rid == null) return json({ error: "not_found" }, 404, origin);
      const b = (await readJson(request)) ?? {};
      const patch: Parameters<typeof db.adminUpdateRegistration>[2] = {};
      if (hasField(b, "division")) {
        if (b.division == null || (typeof b.division === "string" && b.division.trim() === "")) {
          patch.division = null;
        } else {
          const division = asStr(b.division, 60);
          if (!division) return json({ error: "invalid_registration" }, 400, origin);
          patch.division = division;
        }
      }
      if (hasField(b, "team")) {
        if (b.team == null || (typeof b.team === "string" && b.team.trim() === "")) {
          patch.team = null;
        } else {
          const team = asStr(b.team, 40);
          if (!team) return json({ error: "invalid_registration" }, 400, origin);
          patch.team = team;
        }
      }
      if (hasField(b, "starting_hole")) {
        if (b.starting_hole == null || b.starting_hole === "") {
          patch.starting_hole = null;
        } else {
          const hole = asInt(b.starting_hole);
          if (hole == null || hole < 1) return json({ error: "invalid_registration" }, 400, origin);
          patch.starting_hole = hole;
        }
      }
      if (hasField(b, "checked_in")) patch.checked_in = b.checked_in == null ? null : (b.checked_in ? 1 : 0);
      if (hasField(b, "paid_entry")) patch.paid_entry = b.paid_entry == null ? null : (b.paid_entry ? 1 : 0);
      const touchesLiveCard = patch.starting_hole !== undefined || patch.team !== undefined || patch.division !== undefined;
      if (touchesLiveCard && await liveScoringActive(env, id)) {
        return json({ error: "scoring_started", message: "Live scoring is active — move cards or edit pairs on the Live Scoring screen." }, 409, origin);
      }
      const row = await db.adminUpdateRegistration(env.DB, rid, patch, id);
      return row ? json({ registration: row }, 200, origin) : json({ error: "not_found" }, 404, origin);
    }
    if (method === "DELETE" && seg[4] != null) {
      const rid = asInt(seg[4]);
      if (rid == null) return json({ error: "not_found" }, 404, origin);
      const status = await db.getEventStatus(env.DB, id);
      if (status == null) return json({ error: "not_found" }, 404, origin);
      if (status === "final") return json({ error: "event_started" }, 409, origin);
      if (await liveScoringActive(env, id)) return json(scoringStartedBody, 409, origin);
      const row = await db.adminDeleteRegistration(env.DB, id, rid);
      return row ? json({ ok: true, registration: row }, 200, origin) : json({ error: "not_found" }, 404, origin);
    }
  }
  if (seg[3] === "store-credit" && id != null) {
    if (method === "GET") return json({ payouts: await shopDb.listEventStoreCreditPayouts(env.DB, id) }, 200, origin);
    if (method === "POST") {
      const body = (await readJson(request)) ?? {};
      const memberId = asStr(body.member_id, 80);
      const amount = asInt(body.amount_cents);
      if (!memberId || amount == null || amount <= 0) return json({ error: "invalid_store_credit" }, 400, origin);
      const event = await db.getEvent(env.DB, id);
      if (!event) return json({ error: "not_found" }, 404, origin);
      const member = await getMember(env.ROSTER, memberId);
      if (!member) return json({ error: "member_not_found" }, 404, origin);
      const idemKey = asStr(body.idempotency_key, 160);
      const txInput = {
        member_id: memberId,
        member_name: member.name,
        amount_cents: amount,
        transaction_type: "credit",
        source: "event_payout",
        event_id: id,
        note: asStr(body.note, 300) ?? "Store credit payout",
        created_by: adminId,
      };
      if (idemKey) {
        const res = await createWalletCreditOnce(env.DB, { ...txInput, idempotency_key: `event_payout:${id}:${idemKey}` });
        if (!res.ok) return json({ error: res.error }, 409, origin);
        return json({ transaction: res.transaction, balance_cents: await shopDb.walletBalance(env.DB, memberId), payouts: await shopDb.listEventStoreCreditPayouts(env.DB, id) }, res.created ? 201 : 200, origin);
      }
      const tx = await shopDb.createWalletTransaction(env.DB, txInput);
      return json({ transaction: tx, balance_cents: await shopDb.walletBalance(env.DB, memberId), payouts: await shopDb.listEventStoreCreditPayouts(env.DB, id) }, 201, origin);
    }
  }
  if (seg[3] === "ctps" && id != null) {
    if (method === "POST" && seg[4] == null) {
      const b = await readJson(request);
      const hole = b && asInt(b.hole);
      if (!b || hole == null) return json({ error: "invalid_ctp" }, 400, origin);
      const row = await db.createCtp(env.DB, { event_id: id, hole, division: asStr(b.division, 60), prize: asStr(b.prize, 200) });
      return json({ ctp: row }, 201, origin);
    }
    const cid = seg[4] != null ? asInt(seg[4]) : null;
    if (method === "POST" && cid != null && seg[5] === "store-credit") {
      const body = (await readJson(request)) ?? {};
      const memberId = asStr(body.member_id, 80);
      const amount = asInt(body.amount_cents);
      if (!memberId || amount == null || amount <= 0) return json({ error: "invalid_store_credit" }, 400, origin);
      const event = await db.getEvent(env.DB, id);
      if (!event) return json({ error: "not_found" }, 404, origin);
      const existingCtp = ((await db.listCtps(env.DB, id)) as Record<string, unknown>[]).find((row) => Number(row.id) === cid);
      if (!existingCtp) return json({ error: "not_found" }, 404, origin);
      const member = await getMember(env.ROSTER, memberId);
      if (!member) return json({ error: "member_not_found" }, 404, origin);
      const winnerName = asStr(body.winner_name, 100) ?? member.name;
      const allowDuplicate = body.allow_duplicate === true;
      const rawKey = asStr(body.idempotency_key, 120);
      const ctpKey = allowDuplicate
        ? `ctp_payout:${id}:${cid}:${rawKey || crypto.randomUUID()}`
        : `ctp_payout:${id}:${cid}`;
      const res = await createWalletCreditOnce(env.DB, {
        member_id: memberId,
        member_name: member.name,
        amount_cents: amount,
        transaction_type: "credit",
        source: "event_payout",
        event_id: id,
        note: asStr(body.note, 300) ?? defaultCtpPayoutNote(event, existingCtp),
        created_by: adminId,
        idempotency_key: ctpKey,
      });
      if (!res.ok) return json({ error: "ctp_already_paid" }, 409, origin);
      const ctp = res.created
        ? ((await db.setCtpWinner(env.DB, cid, id, memberId, winnerName)) ?? existingCtp)
        : (((await db.listCtps(env.DB, id)) as Record<string, unknown>[]).find((row) => Number(row.id) === cid) ?? existingCtp);
      return json({ ctp, transaction: res.transaction, balance_cents: await shopDb.walletBalance(env.DB, memberId), payouts: await shopDb.listEventStoreCreditPayouts(env.DB, id) }, res.created ? 201 : 200, origin);
    }
    if (method === "PATCH" && cid != null && seg[5] == null) {
      const b = (await readJson(request)) ?? {};
      const row = await db.setCtpWinner(env.DB, cid, id, asStr(b.winner_member_id, 64), asStr(b.winner_name, 100));
      return row ? json({ ctp: row }, 200, origin) : json({ error: "not_found" }, 404, origin);
    }
    if (method === "DELETE" && cid != null && seg[5] == null) {
      // Drop the live claim first. If prune fails, D1 still has the CTP so the admin can retry
      // without snapshots advertising a deleted award.
      if ((await db.getEventStatus(env.DB, id)) === "live") {
        const pruned = await pruneLiveCtpClaim(env, id, cid);
        if (!pruned) return json({ error: "live_ctp_prune_failed" }, 502, origin);
      }
      await db.deleteCtp(env.DB, id, cid);
      return json({ ok: true }, 200, origin);
    }
  }
  if (seg[3] === "ace-pot" && id != null && method === "PUT") {
    const b = (await readJson(request)) ?? {};
    const status = b.status == null ? "active" : (inSet(["active", "paid_out", "carried"], b.status) ? (b.status as string) : undefined);
    if (status === undefined) return json({ error: "invalid_ace_pot" }, 400, origin);
    const row = await db.upsertAcePot(env.DB, id, {
      carryover_in_cents: asInt(b.carryover_in_cents), status, winner_member_id: asStr(b.winner_member_id, 64),
      winner_name: asStr(b.winner_name, 100), payout_cents: asInt(b.payout_cents), resolved_at: status === "active" ? null : new Date().toISOString(),
    });
    return json({ ace_pot: row }, 200, origin);
  }
  if ((seg[3] === "assign-starting-holes" || seg[3] === "assign-teams") && id != null && method === "POST") {
    const b = (await readJson(request)) ?? {};
    const cfg = (await db.getEventConfig(env.DB, id)) as TournamentConfig | null;
    const allRegs = (await db.listRegistrations(env.DB, id)) as { id: number; paid_entry?: unknown; waitlisted?: unknown }[];
    const regs = isTournament(cfg) ? allRegs.filter((r) => Number(r.paid_entry) === 1 && Number(r.waitlisted) !== 1) : allRegs;
    let order = regs.map((r) => r.id);
    if (b.shuffle !== false) order = shuffle(order);
    if (seg[3] === "assign-starting-holes") {
      const ev = (await db.getEvent(env.DB, id)) as { layout_id?: number | null } | null;
      let holes = (await db.getLayoutHoles(env.DB, ev?.layout_id)).map((h) => h.hole);
      if (!holes.length) holes = Array.from({ length: asInt(b.holeCount) || 18 }, (_, i) => i + 1);
      const assigned = assignShotgun(order.map(String), holes, asInt(b.groupSize) || 4);
      await db.batchUpdateRegistrations(env.DB, order.map((rid, i) => ({ id: rid, starting_hole: assigned[i]!.hole })));
    } else {
      const opts = asInt(b.size) ? { size: asInt(b.size)! } : { count: asInt(b.count) || 2 };
      const assigned = assignTeams(order.map(String), opts);
      await db.batchUpdateRegistrations(env.DB, order.map((rid, i) => ({ id: rid, team: assigned[i]!.team })));
    }
    return json({ registrations: await db.listRegistrations(env.DB, id) }, 200, origin);
  }
  if (seg[3] === "results" && seg.length === 5 && id != null && method === "PATCH") {
    const rid = asInt(seg[4]);
    if (rid == null) return json({ error: "not_found" }, 404, origin);
    const b = (await readJson(request)) ?? {};
    const existing = await env.DB.prepare("SELECT * FROM results WHERE id = ? AND event_id = ?").bind(rid, id).first<Record<string, unknown>>();
    if (!existing) return json({ error: "not_found" }, 404, origin);
    const sets: string[] = [];
    const binds: unknown[] = [];
    if (hasField(b, "total")) {
      const total = asInt(b.total);
      if (total == null || total < 1 || total > 500) return json({ error: "invalid_result" }, 400, origin);
      sets.push("total = ?");
      binds.push(total);
    }
    if (hasField(b, "to_par")) {
      const toPar = b.to_par == null ? null : asInt(b.to_par);
      if (b.to_par != null && (toPar == null || toPar < -100 || toPar > 300)) return json({ error: "invalid_result" }, 400, origin);
      sets.push("to_par = ?");
      binds.push(toPar);
    }
    if (hasField(b, "place")) {
      const place = b.place == null ? null : asInt(b.place);
      if (b.place != null && (place == null || place < 1)) return json({ error: "invalid_result" }, 400, origin);
      sets.push("place = ?");
      binds.push(place);
    }
    if (hasField(b, "scorecard")) {
      if (b.scorecard == null) {
        sets.push("scorecard = NULL");
      } else if (Array.isArray(b.scorecard)) {
        sets.push("scorecard = ?");
        binds.push(JSON.stringify(b.scorecard));
      } else {
        return json({ error: "invalid_result" }, 400, origin);
      }
    }
    if (!sets.length) return json({ result: existing }, 200, origin);
    binds.push(rid, id);
    const updated = await env.DB.prepare(`UPDATE results SET ${sets.join(", ")} WHERE id = ? AND event_id = ? RETURNING *`).bind(...binds).first();
    try { await queueRatingRepair(env.DB, "competition", id, "admin_result_edit"); } catch { /* optional */ }
    return json({ result: updated }, 200, origin);
  }
  if (method === "POST" && seg.length === 2) {
    const b = await readJson(request);
    const v = b && validEventInput(b);
    if (!v) return json({ error: "invalid_event" }, 400, origin);
    if (v.source === "udisc" && v.external_url) {
      const existing = await env.DB.prepare("SELECT id, name, external_url FROM events WHERE external_url = ? LIMIT 1").bind(v.external_url).first();
      if (existing) return json({ event: existing, duplicate: true }, 200, origin);
    }
    let layout: unknown = null;
    let eventInput = v;
    const layoutBody = b && typeof b === "object" ? (b as Record<string, unknown>).layout : null;
    if (layoutBody != null && v.layout_id == null) {
      if (v.course_id == null) return json({ error: "invalid_layout" }, 400, origin);
      const cleanLayout = inlineLayout(layoutBody);
      if (!cleanLayout) return json({ error: "invalid_layout" }, 400, origin);
      layout = await db.createLayout(env.DB, { course_id: v.course_id, ...cleanLayout });
      const layoutId = asInt((layout as { id?: unknown } | null)?.id);
      if (layoutId == null) return json({ error: "invalid_layout" }, 500, origin);
      eventInput = withPrimaryLayout(v, layoutId);
    }
    if (eventInput.status === "live") return json(liveViaScoringBody, 400, origin);
    const scoring = await scoringConfigFromBody(b as Record<string, unknown>);
    if (scoring === "invalid") return json({ error: "invalid_config" }, 400, origin);
    const row = await db.createEvent(env.DB, { ...eventInput, created_by: adminId });
    const createdId = eventIdOf(row);
    if (createdId != null && scoring) await db.saveEventScoringConfig(env.DB, createdId, scoring.playFormat, scoring.live);
    if (
      createdId != null
      && eventInput.status === "scheduled"
      && eventInput.source !== "udisc"
      && eventInput.source !== "pdga"
      && eventInput.source !== "csv"
      && (b as Record<string, unknown>).notify_members !== false
    ) {
      const noteText = asStr(eventInput.notes, 100);
      const summary = [eventInput.date, noteText].filter(Boolean).join(" · ") || "Registration details are in the member app.";
      await broadcastClubAnnouncement(ctx, env, {
        kind: "event",
        title: `New event: ${eventInput.name}`.slice(0, 80),
        body: summary.slice(0, 180),
        href: "/gvdg-members.html#events",
        refKey: `event-announce-${createdId}`,
        tag: `event-${createdId}`,
      });
    }
    return json(layout ? { event: row, layout } : { event: row }, 201, origin);
  }
  if (method === "PATCH" && seg.length === 3 && id != null) {
    const b = (await readJson(request)) ?? {};
    const patch: db.EventPatch = {};
    if (hasField(b, "type")) {
      if (!inSet(EVENT_TYPES, b.type)) return json({ error: "invalid_event" }, 400, origin);
      patch.type = b.type;
    }
    if (hasField(b, "name")) {
      const name = asStr(b.name, 200);
      if (!name) return json({ error: "invalid_event" }, 400, origin);
      patch.name = name;
    }
    if (hasField(b, "status")) {
      if (!inSet(EVENT_STATUSES, b.status)) return json({ error: "invalid_event" }, 400, origin);
      if (b.status === "live" && !(await liveScoringActive(env, id))) return json(liveViaScoringBody, 400, origin);
      patch.status = b.status;
    }
    if (hasField(b, "format")) {
      if (b.format == null || b.format === "") patch.format = null;
      else if (inSet(EVENT_FORMATS, b.format)) patch.format = b.format;
      else return json({ error: "invalid_event" }, 400, origin);
    }
    if (hasField(b, "date")) {
      const date = b.date == null || b.date === "" ? null : asStr(b.date, 40);
      if (date == null && b.date != null && b.date !== "") return json({ error: "invalid_event" }, 400, origin);
      patch.date = date;
    }
    if (hasField(b, "course_id")) {
      const courseId = b.course_id == null || b.course_id === "" ? null : asInt(b.course_id);
      if (courseId == null && b.course_id != null && b.course_id !== "") return json({ error: "invalid_event" }, 400, origin);
      patch.course_id = courseId;
    }
    if (hasField(b, "layout_id")) {
      const layoutId = b.layout_id == null || b.layout_id === "" ? null : asInt(b.layout_id);
      if (layoutId == null && b.layout_id != null && b.layout_id !== "") return json({ error: "invalid_event" }, 400, origin);
      patch.layout_id = layoutId;
    }
    if (hasField(b, "event_courses")) {
      const eventCourses = validEventCoursesInput(b.event_courses);
      if (!eventCourses) return json({ error: "invalid_event" }, 400, origin);
      patch.event_courses = eventCourses;
    }
    if (hasField(b, "league_id")) {
      const leagueId = b.league_id == null || b.league_id === "" ? null : asInt(b.league_id);
      if (leagueId == null && b.league_id != null && b.league_id !== "") return json({ error: "invalid_event" }, 400, origin);
      patch.league_id = leagueId;
    }
    if (hasField(b, "notes")) {
      const notes = b.notes == null || b.notes === "" ? null : asStr(b.notes, 5000);
      if (notes == null && b.notes != null && b.notes !== "") return json({ error: "invalid_event" }, 400, origin);
      patch.notes = notes;
    }
    if (hasField(b, "starts_at") || hasField(b, "start_time")) {
      const startsAt = asIsoTimestamp(hasField(b, "starts_at") ? b.starts_at : b.start_time);
      if (startsAt === undefined) return json({ error: "invalid_event" }, 400, origin);
      patch.starts_at = startsAt;
    }
    if (hasField(b, "registration_deadline")) {
      const rd = asIsoTimestamp(b.registration_deadline);
      if (rd === undefined) return json({ error: "invalid_event" }, 400, origin);
      patch.registration_deadline = rd;
    }
    if (hasField(b, "checkin_deadline")) {
      const cd = asIsoTimestamp(b.checkin_deadline);
      if (cd === undefined) return json({ error: "invalid_event" }, 400, origin);
      patch.checkin_deadline = cd;
    }
    const scoring = await scoringConfigFromBody(b, env.DB, id);
    if (scoring === "invalid") return json({ error: "invalid_config" }, 400, origin);
    let createdLayout: unknown = null;
    const layoutBody = b && typeof b === "object" ? b.layout : null;
    if (layoutBody != null && patch.layout_id == null && patch.event_courses?.[0]?.layout_id == null) {
      const existing = await db.getEvent(env.DB, id);
      if (!existing) return json({ error: "not_found" }, 404, origin);
      const explicitEmptyCourses = hasField(b, "event_courses") && (!patch.event_courses || patch.event_courses.length === 0);
      const targetCourseId = explicitEmptyCourses
        ? null
        : patch.event_courses?.length
          ? patch.event_courses[0]!.course_id
          : (hasField(b, "course_id") ? patch.course_id : asInt((existing as Record<string, unknown>).course_id));
      if (targetCourseId == null) return json({ error: "invalid_layout" }, 400, origin);
      const cleanLayout = inlineLayout(layoutBody);
      if (!cleanLayout) return json({ error: "invalid_layout" }, 400, origin);
      createdLayout = await db.createLayout(env.DB, { course_id: targetCourseId, ...cleanLayout });
      const layoutId = asInt((createdLayout as { id?: unknown } | null)?.id);
      if (layoutId == null) return json({ error: "invalid_layout" }, 500, origin);
      patch.layout_id = layoutId;
      if (patch.event_courses?.length) {
        patch.event_courses = patch.event_courses.map((course, index) => (index === 0 ? { ...course, layout_id: layoutId } : course));
      }
    }
    const row = await db.updateEvent(env.DB, id, patch);
    if (!row) return json({ error: "not_found" }, 404, origin);
    if (scoring) await db.saveEventScoringConfig(env.DB, id, scoring.playFormat, scoring.live);
    return json(createdLayout ? { event: row, layout: createdLayout } : { event: row }, 200, origin);
  }
  if (method === "DELETE" && seg.length === 3 && id != null) {
    const status = await db.getEventStatus(env.DB, id);
    if (status === "live" || await liveScoringActive(env, id)) {
      return json({ error: "event_live", message: "Finish or cancel live scoring before deleting this event." }, 409, origin);
    }
    const force = new URL(request.url).searchParams.get("force") === "1";
    if (!force) {
      let paidCount = 0;
      let resultsCount = 0;
      try {
        const paidRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations WHERE event_id = ? AND paid_entry = 1").bind(id).first<{ n?: number }>();
        paidCount = Number(paidRow?.n ?? 0);
      } catch { /* partial schema */ }
      try {
        const resRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM results WHERE event_id = ?").bind(id).first<{ n?: number }>();
        resultsCount = Number(resRow?.n ?? 0);
      } catch { /* partial schema */ }
      if (paidCount > 0 || resultsCount > 0) {
        return json({
          error: "event_has_data",
          paidCount,
          resultsCount,
          message: `This event has ${paidCount} paid registration(s) and ${resultsCount} recorded result(s). Cancel the event instead, or confirm force delete.`,
        }, 409, origin);
      }
    }
    await db.deleteEvent(env.DB, id);
    await env.DB.prepare("DELETE FROM member_notices WHERE ref_key = ? OR ref_key LIKE ?")
      .bind(`event-announce-${id}`, `event-checkin-${id}:%`)
      .run()
      .catch(() => {});
    return json({ ok: true }, 200, origin);
  }
  return null;
}
