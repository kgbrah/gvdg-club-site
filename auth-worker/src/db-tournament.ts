// D1 for club-run PDGA events (tournament registration): the field, spot claims, the waitlist and payments.
// "Used" spots are paid entries, PayPal payments in progress (a 15-minute claim) and waitlist offers not yet paid
// (48 hours). Each check and change is one statement, so two players can't both take the last spot.

import type { D1Like } from "./db-types.js";
import { karmaKey } from "./karma-directory.js";
import { waitlistOrder } from "./tournament.js";

export const CLAIM_MINUTES = 15;
export const OFFER_HOURS = 48;
export const ZELLE_HOLD_HOURS = 48;

const cutoff = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

/** Spots used by registrations other than `selfId` (SQL with 5 binds: event, self, claim cutoff, offer cutoff, zelle cutoff). */
const USED_BY_OTHERS = `(SELECT COUNT(*) FROM registrations o WHERE o.event_id = ? AND o.id != ? AND (
    o.paid_entry = 1
    OR (o.spot_claimed_at IS NOT NULL AND o.spot_claimed_at > ?)
    OR (o.offered_at IS NOT NULL AND o.waitlisted = 0 AND o.paid_entry = 0 AND o.offered_at > ?)
    OR (o.payment_method = 'zelle' AND o.zelle_sent_at IS NOT NULL AND o.waitlisted = 0 AND o.paid_entry = 0 AND o.zelle_sent_at > ?)))`;

/** Spots used by registrations other than `selfId` in one division (SQL with 6 binds: event, self, division, claim cutoff, offer cutoff, zelle cutoff). */
const USED_BY_OTHERS_IN_DIV = `(SELECT COUNT(*) FROM registrations o WHERE o.event_id = ? AND o.id != ? AND LOWER(COALESCE(o.division, '')) = LOWER(?) AND (
    o.paid_entry = 1
    OR (o.spot_claimed_at IS NOT NULL AND o.spot_claimed_at > ?)
    OR (o.offered_at IS NOT NULL AND o.waitlisted = 0 AND o.paid_entry = 0 AND o.offered_at > ?)
    OR (o.payment_method = 'zelle' AND o.zelle_sent_at IS NOT NULL AND o.waitlisted = 0 AND o.paid_entry = 0 AND o.zelle_sent_at > ?)))`;

/** Whether another player is already on the waitlist ahead of unoffered signups (SQL with 2 binds: event, self). */
const HAS_WAITLIST = `(EXISTS (SELECT 1 FROM registrations w WHERE w.event_id = ? AND w.id != ? AND w.waitlisted = 1 AND w.paid_entry = 0))`;

/** Whether another player is already on the waitlist for this division (SQL with 3 binds: event, self, division). */
const HAS_WAITLIST_IN_DIV = `(EXISTS (SELECT 1 FROM registrations w WHERE w.event_id = ? AND w.id != ? AND w.waitlisted = 1 AND w.paid_entry = 0 AND LOWER(COALESCE(w.division, '')) = LOWER(?)))`;

function usedBinds(eventId: number, selfId: number, now: Date) {
  return [eventId, selfId, cutoff(now, CLAIM_MINUTES), cutoff(now, OFFER_HOURS * 60), cutoff(now, ZELLE_HOLD_HOURS * 60)];
}

function divUsedBinds(eventId: number, selfId: number, division: string, now: Date) {
  return [eventId, selfId, division, cutoff(now, CLAIM_MINUTES), cutoff(now, OFFER_HOURS * 60), cutoff(now, ZELLE_HOLD_HOURS * 60)];
}

export type DivisionCapCheck = { division: string | null; cap: number | null };

function fullGuard(eventId: number, selfId: number, cap: number | null, divCap: DivisionCapCheck | undefined, now: Date) {
  const parts: string[] = [];
  const binds: unknown[] = [];
  const hasDivCap = Boolean(divCap?.division && divCap.cap != null);
  if (cap != null) {
    parts.push(`${USED_BY_OTHERS} >= ?`);
    binds.push(...usedBinds(eventId, selfId, now), cap);
    if (!hasDivCap) {
      parts.push(HAS_WAITLIST);
      binds.push(eventId, selfId);
    }
  }
  if (hasDivCap) {
    parts.push(`${USED_BY_OTHERS_IN_DIV} >= ?`, HAS_WAITLIST_IN_DIV);
    binds.push(...divUsedBinds(eventId, selfId, divCap!.division!, now), divCap!.cap!, eventId, selfId, divCap!.division!);
  }
  return { sql: parts.length ? `(${parts.join(" OR ")})` : "0", binds };
}

/** True when a waitlist offer was issued and its 48-hour payment window has elapsed without paying. */
export function offerExpired(reg: { paid_entry?: unknown; waitlisted?: unknown; offered_at?: unknown }, now = new Date()): boolean {
  return Number(reg.paid_entry) !== 1 && Number(reg.waitlisted) === 0
    && Boolean(reg.offered_at) && String(reg.offered_at) <= cutoff(now, OFFER_HOURS * 60);
}

/** Return any expired 48h offers to the waitlist so open spots can go to the next waitlisted player. */
export async function expireStaleOffers(db: D1Like, eventId: number, now = new Date()): Promise<void> {
  const offerCutoff = cutoff(now, OFFER_HOURS * 60);
  await db.prepare(
    `UPDATE registrations SET waitlisted = 1, waitlisted_at = ?, offered_at = NULL, spot_claimed_at = NULL
     WHERE event_id = ? AND paid_entry = 0 AND waitlisted = 0 AND offered_at IS NOT NULL AND offered_at <= ?`,
  ).bind(now.toISOString(), eventId, offerCutoff).run();
}

export type TournamentRegistrationInput = {
  event_id: number;
  member_id: string;
  name: string;
  division: string | null;
  team: string | null;
  addons: string | null;
  email: string | null;
  pdga_number: string | null;
  pdga_status: string | null;
  pdga_rating: number | null;
};

/**
 * Sign a player up (or update their sign-up). A new sign-up joins the waitlist when the published cap is already
 * used or when a waitlist already exists; an existing one keeps its place.
 */
export async function registerTournamentPlayer(
  db: D1Like,
  input: TournamentRegistrationInput,
  cap: number | null,
  now = new Date(),
  divisionCap: number | null = null,
) {
  const at = now.toISOString();
  const guard = fullGuard(input.event_id, -1, cap, { division: input.division, cap: divisionCap }, now);
  return db.prepare(
    `INSERT INTO registrations (event_id, member_id, name, division, team, addons, email, pdga_number, pdga_status, pdga_rating,
        pdga_checked_at, waitlisted, waitlisted_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${guard.sql}, CASE WHEN ${guard.sql} THEN ? END WHERE true
     ON CONFLICT(event_id, member_id) DO UPDATE SET name = excluded.name, division = excluded.division, team = excluded.team,
       addons = COALESCE(excluded.addons, registrations.addons), email = COALESCE(excluded.email, registrations.email),
       pdga_number = excluded.pdga_number,
       pdga_status = CASE
         WHEN excluded.pdga_number IS NULL THEN NULL
         WHEN excluded.pdga_number = registrations.pdga_number AND excluded.pdga_status IS NULL THEN registrations.pdga_status
         ELSE excluded.pdga_status
       END,
       pdga_rating = CASE
         WHEN excluded.pdga_number IS NULL THEN NULL
         WHEN excluded.pdga_number = registrations.pdga_number AND excluded.pdga_status IS NULL THEN registrations.pdga_rating
         ELSE excluded.pdga_rating
       END,
       pdga_checked_at = CASE
         WHEN excluded.pdga_number IS NULL THEN NULL
         WHEN excluded.pdga_number = registrations.pdga_number AND excluded.pdga_status IS NULL THEN registrations.pdga_checked_at
         ELSE excluded.pdga_checked_at
       END
     RETURNING *`,
  ).bind(
    input.event_id, input.member_id, input.name, input.division, input.team, input.addons, input.email, input.pdga_number,
    input.pdga_status, input.pdga_rating, input.pdga_status ? at : null, ...guard.binds, ...guard.binds, at,
  ).first<Record<string, unknown>>();
}

/** Hold a spot for a payment about to be charged; false when full, division-full, waitlisted, expired offer, or jumping waitlist. */
export async function claimSpot(
  db: D1Like,
  registrationId: number,
  eventId: number,
  cap: number | null,
  now = new Date(),
  divisionCap?: DivisionCapCheck,
): Promise<boolean> {
  const at = now.toISOString();
  const offerCutoff = cutoff(now, OFFER_HOURS * 60);
  const hasDivCap = Boolean(divisionCap?.division && divisionCap.cap != null);
  const waitlistExpr = hasDivCap ? HAS_WAITLIST_IN_DIV : HAS_WAITLIST;
  const waitlistGuard = `(offered_at IS NULL OR offered_at > ?) AND (NOT ${waitlistExpr} OR (offered_at IS NOT NULL AND offered_at > ?))`;
  const waitlistBinds: unknown[] = hasDivCap
    ? [offerCutoff, eventId, registrationId, divisionCap!.division!, offerCutoff]
    : [offerCutoff, eventId, registrationId, offerCutoff];
  const capClauses: string[] = [];
  const capBinds: unknown[] = [];
  if (cap != null) {
    capClauses.push(`${USED_BY_OTHERS} < ?`);
    capBinds.push(...usedBinds(eventId, registrationId, now), cap);
  }
  if (hasDivCap) {
    capClauses.push(`${USED_BY_OTHERS_IN_DIV} < ?`);
    capBinds.push(...divUsedBinds(eventId, registrationId, divisionCap!.division!, now), divisionCap!.cap!);
  }
  const extra = capClauses.length ? ` AND ${capClauses.join(" AND ")}` : "";
  const row = await db.prepare(
    `UPDATE registrations SET spot_claimed_at = ? WHERE id = ? AND paid_entry = 0 AND waitlisted = 0
     AND ${waitlistGuard}${extra} RETURNING id`,
  ).bind(at, registrationId, ...waitlistBinds, ...capBinds).first();
  return row != null;
}

export async function releaseSpot(db: D1Like, registrationId: number) {
  await db.prepare("UPDATE registrations SET spot_claimed_at = NULL WHERE id = ? AND paid_entry = 0").bind(registrationId).run();
}

/** Whether a spot is open right now for this unpaid registration without jumping an active waitlist or expired offer. */
export async function spotOpen(
  db: D1Like,
  registrationId: number,
  eventId: number,
  cap: number | null,
  now = new Date(),
  divisionCap?: DivisionCapCheck,
): Promise<boolean> {
  const offerCutoff = cutoff(now, OFFER_HOURS * 60);
  const hasDivCap = Boolean(divisionCap?.division && divisionCap.cap != null);
  const waitlistExpr = hasDivCap ? HAS_WAITLIST_IN_DIV : HAS_WAITLIST;
  const waitlistBinds = hasDivCap ? [eventId, registrationId, divisionCap!.division!] : [eventId, registrationId];
  const divSelect = hasDivCap ? `, ${USED_BY_OTHERS_IN_DIV} AS div_used` : "";
  const divBinds = hasDivCap ? divUsedBinds(eventId, registrationId, divisionCap!.division!, now) : [];
  const row = await db.prepare(
    `SELECT paid_entry, waitlisted, offered_at,
            ${USED_BY_OTHERS} AS used,
            ${waitlistExpr} AS has_waitlist${divSelect}
     FROM registrations WHERE id = ? AND event_id = ?`,
  ).bind(...usedBinds(eventId, registrationId, now), ...waitlistBinds, ...divBinds, registrationId, eventId).first<{
    paid_entry?: unknown; waitlisted?: unknown; offered_at?: unknown; used?: number; has_waitlist?: number; div_used?: number;
  }>();
  if (!row || Number(row.paid_entry) === 1 || Number(row.waitlisted) === 1) return false;
  if (offerExpired(row, now)) return false;
  const hasOfferedSpot = Boolean(row.offered_at) && String(row.offered_at) > offerCutoff;
  if (Number(row.has_waitlist) > 0 && !hasOfferedSpot) return false;
  if (cap != null && Number(row.used ?? 0) >= cap) return false;
  if (hasDivCap && Number(row.div_used ?? 0) >= divisionCap!.cap!) return false;
  return true;
}

/** The player's payment choice before paying: method, the fee they cover, their gift, and a Zelle memo code. */
export async function setPaymentChoice(db: D1Like, registrationId: number, choice: { method: string; feeCents: number; donationCents: number; zelleCode?: string | null }) {
  try {
    return await db.prepare(`UPDATE registrations SET payment_method = ?, fee_cents = ?, donation_cents = ?, zelle_code = COALESCE(?, zelle_code),
        paypal_order_id = CASE WHEN ? = 'zelle' THEN NULL ELSE paypal_order_id END,
        quoted_total_cents = CASE WHEN ? = 'zelle' THEN NULL ELSE quoted_total_cents END
        WHERE id = ? AND paid_entry = 0 RETURNING *`)
      .bind(choice.method, choice.feeCents, choice.donationCents, choice.zelleCode ?? null, choice.method, choice.method, registrationId).first<Record<string, unknown>>();
  } catch {
    return db.prepare(`UPDATE registrations SET payment_method = ?, fee_cents = ?, donation_cents = ?, zelle_code = COALESCE(?, zelle_code)
        WHERE id = ? AND paid_entry = 0 RETURNING *`)
      .bind(choice.method, choice.feeCents, choice.donationCents, choice.zelleCode ?? null, registrationId).first<Record<string, unknown>>();
  }
}

/** Persist the server-quoted PayPal order ID and total cents at create-order time so capture verifies against the exact quoted amount. */
export async function setPayPalQuote(db: D1Like, registrationId: number, orderId: string, quotedTotalCents: number): Promise<void> {
  try {
    await db.prepare(`UPDATE registrations SET paypal_order_id = ?, quoted_total_cents = ? WHERE id = ? AND paid_entry = 0`)
      .bind(orderId, quotedTotalCents, registrationId).run();
  } catch { /* partial schemas without migration 0086 */ }
}

export async function markZelleSent(db: D1Like, registrationId: number, now = new Date()) {
  const at = now.toISOString();
  return db.prepare(`UPDATE registrations SET zelle_sent_at = ?, spot_claimed_at = ? WHERE id = ? AND paid_entry = 0 AND payment_method = 'zelle' RETURNING *`)
    .bind(at, at, registrationId).first<Record<string, unknown>>();
}

/** Entered: paid, with when the fee was received (the field's order) and how. */
export async function markTournamentPaid(
  db: D1Like,
  registrationId: number,
  paid: { ref: string; amountCents: number; paidAt: string; method: string; feeCents?: number },
  capGuard?: { eventId: number; cap: number | null; now?: Date; divisionCap?: DivisionCapCheck },
) {
  const clauses: string[] = [];
  const extraBinds: unknown[] = [];
  const now = capGuard?.now ?? new Date();
  if (capGuard && capGuard.cap != null) {
    clauses.push(`${USED_BY_OTHERS} < ?`);
    extraBinds.push(...usedBinds(capGuard.eventId, registrationId, now), capGuard.cap);
  }
  if (capGuard?.divisionCap?.division && capGuard.divisionCap.cap != null) {
    clauses.push(`${USED_BY_OTHERS_IN_DIV} < ?`);
    extraBinds.push(...divUsedBinds(capGuard.eventId, registrationId, capGuard.divisionCap.division, now), capGuard.divisionCap.cap);
  }
  const extra = clauses.length ? ` AND ${clauses.join(" AND ")}` : "";
  return db.prepare(`UPDATE registrations SET paid_entry = 1, payment_ref = ?, amount_paid_cents = ?, paid_at = ?, payment_method = ?,
      fee_cents = COALESCE(?, fee_cents), spot_claimed_at = NULL, waitlisted = 0 WHERE id = ? AND paid_entry = 0${extra} RETURNING *`)
    .bind(paid.ref, paid.amountCents, paid.paidAt, paid.method, paid.feeCents ?? null, registrationId, ...extraBinds).first<Record<string, unknown>>();
}

/** The field was full when they paid or tried to: to the waitlist (toEnd=true moves an expired offer to the back). */
export async function moveToWaitlist(db: D1Like, registrationId: number, now = new Date(), opts: { toEnd?: boolean } = {}) {
  const tsExpr = opts.toEnd ? "?" : "COALESCE(waitlisted_at, ?)";
  await db.prepare(`UPDATE registrations SET waitlisted = 1, waitlisted_at = ${tsExpr}, offered_at = NULL, spot_claimed_at = NULL
      WHERE id = ? AND paid_entry = 0`).bind(now.toISOString(), registrationId).run();
}

export type OfferResult =
  | { ok: true; registration: Record<string, unknown> }
  | { ok: false; error: "not_waitlisted" | "field_full" | "waitlist_order" };

/** An admin offers the #1 waitlisted player an open spot; checks cap and waitlist order first. */
export async function offerSpot(
  db: D1Like,
  eventId: number,
  registrationId: number,
  cap: number | null = null,
  now = new Date(),
  divisionCaps: Record<string, number> = {},
): Promise<OfferResult> {
  await expireStaleOffers(db, eventId, now);
  const rows = (await db.prepare(
    `SELECT id, division, paid_entry, waitlisted, waitlisted_at, pdga_number, spot_claimed_at, offered_at, payment_method, zelle_sent_at
     FROM registrations WHERE event_id = ?`,
  ).bind(eventId).all<Record<string, unknown>>()).results ?? [];
  const target = rows.find((row) => Number(row.id) === registrationId);
  if (!target || Number(target.waitlisted) !== 1 || Number(target.paid_entry) === 1) {
    return { ok: false, error: "not_waitlisted" };
  }
  const waitlist = rows
    .filter((row) => Number(row.waitlisted) === 1 && Number(row.paid_entry) !== 1)
    .sort(waitlistOrder);
  if (Number(waitlist[0]?.id) !== registrationId) {
    return { ok: false, error: "waitlist_order" };
  }
  const claimCutoff = cutoff(now, CLAIM_MINUTES);
  const offerCutoff = cutoff(now, OFFER_HOURS * 60);
  const zelleCutoff = cutoff(now, ZELLE_HOLD_HOURS * 60);
  const activeOther = (row: Record<string, unknown>) => Number(row.id) !== registrationId && (
    Number(row.paid_entry) === 1
    || (row.spot_claimed_at != null && String(row.spot_claimed_at) > claimCutoff)
    || (row.offered_at != null && Number(row.waitlisted) === 0 && Number(row.paid_entry) !== 1 && String(row.offered_at) > offerCutoff)
    || (row.payment_method === "zelle" && row.zelle_sent_at != null && Number(row.waitlisted) === 0 && Number(row.paid_entry) !== 1 && String(row.zelle_sent_at) > zelleCutoff)
  );
  const used = rows.filter(activeOther).length;
  if (cap != null && used >= cap) {
    return { ok: false, error: "field_full" };
  }
  const targetDiv = typeof target.division === "string" ? target.division.trim() : "";
  const matchedCapKey = targetDiv
    ? Object.keys(divisionCaps).find((k) => k.toLowerCase() === targetDiv.toLowerCase())
    : undefined;
  const divCap = matchedCapKey ? divisionCaps[matchedCapKey]! : null;
  if (divCap != null && targetDiv) {
    const divUsed = rows.filter((row) => activeOther(row) && String(row.division ?? "").trim().toLowerCase() === targetDiv.toLowerCase()).length;
    if (divUsed >= divCap) return { ok: false, error: "field_full" };
  }
  const capClauses: string[] = [];
  const capBinds: unknown[] = [];
  if (cap != null) {
    capClauses.push(`${USED_BY_OTHERS} < ?`);
    capBinds.push(...usedBinds(eventId, registrationId, now), cap);
  }
  if (divCap != null && targetDiv) {
    capClauses.push(`${USED_BY_OTHERS_IN_DIV} < ?`);
    capBinds.push(...divUsedBinds(eventId, registrationId, targetDiv, now), divCap);
  }
  const capSql = capClauses.length ? ` AND ${capClauses.join(" AND ")}` : "";
  const offered = await db.prepare(
    `UPDATE registrations SET waitlisted = 0, offered_at = ?
     WHERE id = ? AND event_id = ? AND waitlisted = 1 AND paid_entry = 0${capSql} RETURNING *`,
  ).bind(now.toISOString(), registrationId, eventId, ...capBinds).first<Record<string, unknown>>();
  return offered ? { ok: true, registration: offered } : { ok: false, error: "field_full" };
}

export type PublicField = {
  paid: { name: string; division: string | null; karmaKey?: string }[];
  waitlist: { position: number; name: string; division: string | null; karmaKey?: string }[];
  used: number;
  divisionCounts: Record<string, number>;
  /** The asking registration's place on the waitlist (1-based), when it's on it. */
  position: number | null;
};

/** The published lists (PDGA 1.02.7–8): paid players in field order, and the waitlist in order. */
export async function publicField(db: D1Like, eventId: number, now = new Date(), registrationId: number | null = null): Promise<PublicField> {
  const rows = (await db.prepare(`SELECT id, member_id, name, division, paid_entry, paid_at, pdga_number, waitlisted, waitlisted_at, spot_claimed_at, offered_at, payment_method, zelle_sent_at
      FROM registrations WHERE event_id = ?`).bind(eventId).all<Record<string, unknown>>()).results ?? [];
  const claim = cutoff(now, CLAIM_MINUTES);
  const offer = cutoff(now, OFFER_HOURS * 60);
  const zelleCutoff = cutoff(now, ZELLE_HOLD_HOURS * 60);
  const paid = rows.filter((row) => Number(row.paid_entry) === 1).sort((a, b) => {
    const at = String(a.paid_at ?? "￿").localeCompare(String(b.paid_at ?? "￿"));
    return at || (Number(a.pdga_number) || Number.MAX_SAFE_INTEGER) - (Number(b.pdga_number) || Number.MAX_SAFE_INTEGER) || Number(a.id) - Number(b.id);
  });
  const waitlist = rows.filter((row) => Number(row.waitlisted) === 1 && Number(row.paid_entry) !== 1)
    .sort(waitlistOrder);
  const usedRows = rows.filter((row) => Number(row.paid_entry) === 1
    || (row.spot_claimed_at != null && String(row.spot_claimed_at) > claim)
    || (row.offered_at != null && Number(row.waitlisted) === 0 && String(row.offered_at) > offer)
    || (row.payment_method === "zelle" && row.zelle_sent_at != null && Number(row.waitlisted) === 0 && Number(row.paid_entry) !== 1 && String(row.zelle_sent_at) > zelleCutoff));
  const used = usedRows.length;
  const divisionCounts: Record<string, number> = {};
  for (const row of usedRows) {
    const div = typeof row.division === "string" ? row.division.trim() : "";
    if (!div) continue;
    divisionCounts[div] = (divisionCounts[div] ?? 0) + 1;
  }
  const fieldKey = (row: Record<string, unknown>) => karmaKey(typeof row.member_id === "string" ? row.member_id : null);
  return {
    paid: paid.map((row) => {
      const key = fieldKey(row);
      return key
        ? { name: String(row.name), division: (row.division as string | null) ?? null, karmaKey: key }
        : { name: String(row.name), division: (row.division as string | null) ?? null };
    }),
    waitlist: waitlist.map((row, index) => {
      const key = fieldKey(row);
      return key
        ? { position: index + 1, name: String(row.name), division: (row.division as string | null) ?? null, karmaKey: key }
        : { position: index + 1, name: String(row.name), division: (row.division as string | null) ?? null };
    }),
    used,
    divisionCounts,
    position: registrationId == null ? null : (waitlist.findIndex((row) => Number(row.id) === registrationId) + 1) || null,
  };
}

export type TournamentSettings = {
  pdga_event_id: number | null;
  pdga_event: string | null;
  pdga_rules: string;
  player_cap: number | null;
  paypal_fee_passthrough: number;
  zelle_to: string | null;
  zelle_name: string | null;
  td_email: string | null;
};

export async function saveTournamentSettings(db: D1Like, eventId: number, settings: TournamentSettings) {
  return db.prepare(`INSERT INTO event_config (event_id, pdga_event_id, pdga_event, pdga_rules, player_cap, paypal_fee_passthrough, zelle_to, zelle_name, td_email)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_id) DO UPDATE SET pdga_event_id = excluded.pdga_event_id,
        pdga_event = CASE
          WHEN excluded.pdga_event_id IS NULL THEN NULL
          WHEN excluded.pdga_event IS NOT NULL THEN excluded.pdga_event
          WHEN excluded.pdga_event_id = event_config.pdga_event_id THEN event_config.pdga_event
          ELSE NULL
        END,
        pdga_rules = excluded.pdga_rules, player_cap = excluded.player_cap, paypal_fee_passthrough = excluded.paypal_fee_passthrough,
        zelle_to = excluded.zelle_to, zelle_name = excluded.zelle_name, td_email = excluded.td_email
      RETURNING *`)
    .bind(eventId, settings.pdga_event_id, settings.pdga_event, settings.pdga_rules, settings.player_cap, settings.paypal_fee_passthrough,
      settings.zelle_to, settings.zelle_name, settings.td_email)
    .first<Record<string, unknown>>();
}
