// PDGA event ID parsing, member-to-event link persistence, and POST /pdga/link-event handler.

import { requireAuth } from "./authz.js";
import type { D1Like } from "./db-types.js";
import type { Env } from "./env.js";
import { json, readJson } from "./http.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import { normalPdgaNumber, PDGA_ATTRIBUTION } from "./pdga-api.js";
import {
  fetchPdgaLiveDivisions,
  fetchPdgaLiveEvent,
  PdgaLiveApiError,
  type PdgaLiveApiEnv,
  type PdgaLiveEvent,
} from "./pdga-live-api.js";
import { isMissingTable } from "./pdga-stats-enrich.js";
import { DAY_MS, LINK_KEEP_DAYS, RECENT_DONE_DAYS, WATCH_TTL_MS } from "./pdga-types.js";

export function easternYearNumber(now: number): number {
  try {
    const parsed = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric" }).format(new Date(now)));
    if (Number.isInteger(parsed) && parsed >= 1975 && parsed <= 2100) return parsed;
  } catch { /* fallback below */ }
  return new Date(now).getUTCFullYear();
}

export function isCompletedEventDate(
  endDate: string,
  highestCompletedRound: number | null,
  rounds: number,
  now: number,
): boolean {
  const today = new Date(now).toISOString().slice(0, 10);
  const recentDoneCutoff = new Date(now - RECENT_DONE_DAYS * DAY_MS).toISOString().slice(0, 10);
  return endDate < recentDoneCutoff
    || (endDate < today && highestCompletedRound != null && highestCompletedRound >= rounds);
}

export async function findMemberResultInEvent(
  liveEnv: PdgaLiveApiEnv,
  eventId: number,
  eventInfo: PdgaLiveEvent,
  memberPdga: string,
  isCompleted: boolean,
  now: number,
): Promise<{ resultId: number; division: string } | null> {
  const divCodes = eventInfo.divisions.filter((d) => d.players > 0).map((d) => d.division);
  if (!divCodes.length) return null;
  const blocksByDiv = await fetchPdgaLiveDivisions(liveEnv, eventId, divCodes, 1, now, isCompleted);
  for (const [divCode, blocks] of blocksByDiv) {
    for (const block of blocks) {
      for (const score of block.scores) {
        if (score.pdgaNumber === memberPdga && score.resultId > 0) {
          return { resultId: score.resultId, division: score.division || divCode };
        }
      }
    }
  }
  return null;
}

export async function upsertMatchedEventLink(
  db: D1Like,
  opts: {
    eventId: number;
    memberId: string;
    memberPdga: string;
    matched: { resultId: number; division: string };
    name: string;
    tier: string;
    location: string;
    startDate: string;
    endDate: string;
    isCompleted: boolean;
    now: number;
  },
): Promise<void> {
  const parsedEnd = Date.parse(`${opts.endDate}T23:59:59Z`);
  const linkExpires = (Number.isFinite(parsedEnd) ? parsedEnd : opts.now) + LINK_KEEP_DAYS * DAY_MS;
  try {
    await db.prepare(
      `INSERT INTO pdga_member_event_links
         (event_id, member_id, pdga_number, result_id, division, event_start, event_end, matched_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(event_id, member_id) DO UPDATE SET
         pdga_number = excluded.pdga_number, result_id = excluded.result_id,
         division = excluded.division, event_start = excluded.event_start, event_end = excluded.event_end,
         matched_at = excluded.matched_at, expires_at = excluded.expires_at`,
    ).bind(
      opts.eventId,
      opts.memberId,
      opts.memberPdga,
      opts.matched.resultId,
      opts.matched.division.slice(0, 24),
      opts.startDate,
      opts.endDate,
      opts.now,
      linkExpires,
    ).run();

    await db.prepare(
      `INSERT INTO pdga_watch_events
         (event_id, state, name, tier, location, start_date, end_date, listed_at, read_at, read_error, completed, expires_at)
       VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
       ON CONFLICT(event_id) DO UPDATE SET
         name = excluded.name, tier = excluded.tier, location = excluded.location,
         start_date = excluded.start_date, end_date = excluded.end_date,
         read_at = excluded.read_at, read_error = '', completed = excluded.completed, expires_at = excluded.expires_at`,
    ).bind(
      opts.eventId,
      opts.name.slice(0, 160),
      opts.tier.slice(0, 24),
      opts.location.slice(0, 120),
      opts.startDate,
      opts.endDate,
      opts.now,
      opts.now,
      opts.isCompleted ? 1 : 0,
      opts.now + WATCH_TTL_MS,
    ).run();
  } catch (error) {
    if (!isMissingTable(error)) throw error;
  }
}

/** Accept a numeric PDGA tournament ID ("107755", "#107755") or a pdga.com tour/live event URL. */
export function parsePdgaEventIdInput(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isInteger(raw) && raw >= 1 && raw <= 99_999_999 ? raw : null;
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  const direct = /^#?([1-9]\d{0,7})$/.exec(s);
  if (direct) return Number(direct[1]);
  const urlMatch = /^https?:\/\/(?:www\.)?pdga\.com\/(?:tour|live)\/event\/([1-9]\d{0,7})(?:[/?#]|$)/i.exec(s);
  if (urlMatch) return Number(urlMatch[1]);
  return null;
}

/**
 * POST /pdga/link-event: look up a single PDGA event via the documented PDGA Live API on demand, confirm the
 * signed-in member's PDGA # appears on its roster, and store ONLY an expiring Section 6(a) record ID link.
 */
export async function handlePdgaLinkEvent(request: Request, env: Env, origin: string | null): Promise<Response> {
  const claims = await requireAuth(request, env);
  if (!claims) return json({ error: "unauthorized" }, 401, origin);
  const memberPdga = normalPdgaNumber(claims.member.pdgaNo);
  if (!memberPdga) return json({ error: "pdga_not_linked" }, 400, origin);
  if (await kvRateLimited(env, "pdga-link:" + claims.sub, 12, 3600)) return json({ error: "rate_limited" }, 429, origin);

  const body = await readJson(request, 1024);
  const eventId = parsePdgaEventIdInput(body?.event);
  if (!eventId) return json({ error: "invalid_pdga_event" }, 400, origin);

  const now = Date.now();
  const db = env.DB as unknown as D1Like;
  const liveEnv = env as unknown as PdgaLiveApiEnv;

  let eventInfo: PdgaLiveEvent | null;
  try {
    eventInfo = await fetchPdgaLiveEvent(liveEnv, eventId, now);
  } catch (error) {
    const code = error instanceof PdgaLiveApiError && error.code === "rate_limited" ? 429 : 503;
    return json({ error: code === 429 ? "rate_limited" : "pdga_unavailable" }, code, origin);
  }
  if (!eventInfo) return json({ error: "event_not_found" }, 404, origin);

  const today = new Date(now).toISOString().slice(0, 10);
  const startDate = eventInfo.startDate || today;
  const endDate = eventInfo.endDate || startDate;
  const isCompleted = isCompletedEventDate(endDate, eventInfo.highestCompletedRound, eventInfo.rounds, now);

  let matched: { resultId: number; division: string } | null = null;
  try {
    matched = await findMemberResultInEvent(liveEnv, eventId, eventInfo, memberPdga, isCompleted, now);
  } catch (error) {
    const code = error instanceof PdgaLiveApiError && error.code === "rate_limited" ? 429 : 503;
    return json({ error: code === 429 ? "rate_limited" : "pdga_unavailable" }, code, origin);
  }
  if (!matched) {
    return json({ error: "player_not_in_event", eventName: eventInfo.name }, 404, origin);
  }

  await upsertMatchedEventLink(db, {
    eventId,
    memberId: claims.sub,
    memberPdga,
    matched,
    name: eventInfo.name,
    tier: eventInfo.tier,
    location: eventInfo.location,
    startDate,
    endDate,
    isCompleted,
    now,
  });

  return json({
    ok: true,
    linked: {
      eventId,
      name: eventInfo.name,
      division: matched.division,
      startDate,
      endDate,
      resultId: matched.resultId,
    },
    attribution: PDGA_ATTRIBUTION,
  }, 200, origin, { "Cache-Control": "private, no-store" });
}
