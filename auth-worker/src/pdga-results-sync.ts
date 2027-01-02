import type { Env } from "./env.js";
import { clearResultsStmt, createResultStmt, runBatch, type ResultInput } from "./db-results.js";
import { normalPdgaNumber } from "./pdga-api.js";
import {
  fetchPdgaLiveEvent,
  fetchPdgaLiveRound,
  PdgaLiveApiError,
  type PdgaLiveApiEnv,
  type PdgaLiveRoundBlock,
} from "./pdga-live-api.js";
import { listMembers } from "./roster.js";

export interface SyncRosterMember {
  memberId: string;
  name: string;
  pdgaNo?: string | null;
}

export interface DivisionRoundBlocks {
  division: string;
  blocks: PdgaLiveRoundBlock[];
}

export interface SyncPdgaResult {
  ok: true;
  eventId: number;
  pdgaEventId: number;
  synced: number;
  divisions: number;
  rounds: number;
  matchedMembers: number;
}

export interface SyncPdgaFailure {
  ok: false;
  status: number;
  error: string;
}

type Breakdown = {
  aces: number;
  eagles: number;
  birdies: number;
  pars: number;
  bogeys: number;
  doubles_plus: number;
};

type PlayerAccum = {
  key: string;
  division: string;
  divisionOrder: number;
  name: string;
  pdgaNumber: string | null;
  place: number | null;
  toPar: number | null;
  dnf: boolean;
  roundScores: number[];
  roundRatings: number[];
  breakdown: Breakdown;
  holesCounted: number;
  latestRound: number;
};

function normalizeNameKey(name: string | null | undefined): string {
  return String(name ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function addHoleBreakdown(breakdown: Breakdown, score: number, par: number): void {
  const delta = score - par;
  if (score === 1) breakdown.aces += 1;
  else if (delta <= -2) breakdown.eagles += 1;
  else if (delta === -1) breakdown.birdies += 1;
  else if (delta === 0) breakdown.pars += 1;
  else if (delta === 1) breakdown.bogeys += 1;
  else breakdown.doubles_plus += 1;
}

function matchRoster(
  roster: readonly SyncRosterMember[],
): { byPdga: Map<string, string>; byName: Map<string, string | null> } {
  const byPdga = new Map<string, string>();
  const byName = new Map<string, string | null>();
  for (const member of roster) {
    if (!member?.memberId) continue;
    const pdga = normalPdgaNumber(member.pdgaNo ?? null);
    if (pdga && !byPdga.has(pdga)) byPdga.set(pdga, member.memberId);
    const key = normalizeNameKey(member.name);
    if (key) {
      if (byName.has(key) && byName.get(key) !== member.memberId) {
        byName.set(key, null);
      } else if (!byName.has(key)) {
        byName.set(key, member.memberId);
      }
    }
  }
  return { byPdga, byName };
}

export function buildPdgaSyncedResults(
  eventId: number,
  divisionRounds: readonly { division: string; round: number; blocks: readonly PdgaLiveRoundBlock[] }[],
  roster: readonly SyncRosterMember[] = [],
): ResultInput[] {
  const { byPdga, byName } = matchRoster(roster);
  const divisionOrderMap = new Map<string, number>();
  const players = new Map<string, PlayerAccum>();

  for (const entry of divisionRounds) {
    const div = entry.division || "OPEN";
    if (!divisionOrderMap.has(div)) divisionOrderMap.set(div, divisionOrderMap.size);
    const divisionOrder = divisionOrderMap.get(div)!;

    for (const block of entry.blocks) {
      for (const row of block.scores || []) {
        const pdga = normalPdgaNumber(row.pdgaNumber);
        const playerIdKey = row.resultId > 0
          ? `${div}:id:${row.resultId}`
          : pdga
            ? `${div}:pdga:${pdga}`
            : `${div}:name:${normalizeNameKey(row.name)}`;
        let acc = players.get(playerIdKey);
        if (!acc) {
          acc = {
            key: playerIdKey,
            division: row.division || div,
            divisionOrder,
            name: String(row.name || "Player").trim(),
            pdgaNumber: pdga,
            place: null,
            toPar: null,
            dnf: false,
            roundScores: [],
            roundRatings: [],
            breakdown: { aces: 0, eagles: 0, birdies: 0, pars: 0, bogeys: 0, doubles_plus: 0 },
            holesCounted: 0,
            latestRound: -1,
          };
          players.set(playerIdKey, acc);
        }
        if (row.dnf) acc.dnf = true;
        if (pdga && !acc.pdgaNumber) acc.pdgaNumber = pdga;
        if (typeof row.roundScore === "number" && Number.isFinite(row.roundScore) && row.roundScore > 0) {
          acc.roundScores.push(row.roundScore);
        }
        if (typeof row.roundRating === "number" && Number.isFinite(row.roundRating) && row.roundRating > 0) {
          acc.roundRatings.push(row.roundRating);
        }
        if (entry.round >= acc.latestRound) {
          acc.latestRound = entry.round;
          if (typeof row.runningPlace === "number" && Number.isFinite(row.runningPlace)) acc.place = row.runningPlace;
          if (typeof row.toPar === "number" && Number.isFinite(row.toPar)) acc.toPar = row.toPar;
        }
        const scores = Array.isArray(row.holeScores) ? row.holeScores : [];
        const pars = Array.isArray(row.holePars) ? row.holePars : [];
        const holeLimit = Math.min(scores.length, pars.length);
        for (let i = 0; i < holeLimit; i += 1) {
          const s = scores[i];
          const p = pars[i];
          if (typeof s === "number" && Number.isInteger(s) && s > 0 && typeof p === "number" && Number.isInteger(p) && p > 0) {
            addHoleBreakdown(acc.breakdown, s, p);
            acc.holesCounted += 1;
          }
        }
      }
    }
  }

  const ordered = [...players.values()].sort((a, b) => {
    if (a.divisionOrder !== b.divisionOrder) return a.divisionOrder - b.divisionOrder;
    const pa = a.place ?? 9999;
    const pb = b.place ?? 9999;
    if (pa !== pb) return pa - pb;
    const ta = a.roundScores.length ? a.roundScores.reduce((s, n) => s + n, 0) : 9999;
    const tb = b.roundScores.length ? b.roundScores.reduce((s, n) => s + n, 0) : 9999;
    if (ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name);
  });

  return ordered.map((acc) => {
    const matchedByPdga = acc.pdgaNumber ? byPdga.get(acc.pdgaNumber) ?? null : null;
    const matchedByName = !matchedByPdga ? (byName.get(normalizeNameKey(acc.name)) ?? null) : null;
    const memberId = matchedByPdga ?? matchedByName ?? null;
    const total = !acc.dnf && acc.roundScores.length
      ? acc.roundScores.reduce((sum, n) => sum + n, 0)
      : null;
    const rating = acc.roundRatings.length
      ? Math.round(acc.roundRatings.reduce((sum, n) => sum + n, 0) / acc.roundRatings.length)
      : null;
    return {
      event_id: eventId,
      member_id: memberId,
      name: acc.name,
      place: acc.place,
      total,
      to_par: acc.toPar,
      rating,
      breakdown: acc.holesCounted > 0 ? JSON.stringify(acc.breakdown) : null,
      scoring_group: JSON.stringify({ label: acc.division }),
    };
  });
}

const LIVE_FETCH_CONCURRENCY = 6;

export async function syncPdgaEventResults(env: Env, eventId: number): Promise<SyncPdgaResult | SyncPdgaFailure> {
  const link = await env.DB.prepare("SELECT pdga_event_id FROM event_config WHERE event_id = ?")
    .bind(eventId)
    .first<{ pdga_event_id: number | null }>();
  const pdgaEventId = Number(link?.pdga_event_id);
  if (!Number.isInteger(pdgaEventId) || pdgaEventId <= 0) {
    return { ok: false, status: 400, error: "not_pdga_event" };
  }

  const liveEnv = env as unknown as PdgaLiveApiEnv;
  let ev;
  try {
    ev = await fetchPdgaLiveEvent(liveEnv, pdgaEventId);
  } catch (error) {
    if (error instanceof PdgaLiveApiError && error.code === "rate_limited") {
      return { ok: false, status: 429, error: "rate_limited" };
    }
    return { ok: false, status: 503, error: "pdga_unavailable" };
  }
  if (!ev) return { ok: false, status: 404, error: "pdga_event_not_found" };

  const completedRound = Math.max(ev.highestCompletedRound ?? 0, ev.latestRound ?? 0);
  if (!ev.divisions.length || completedRound < 1) {
    return { ok: false, status: 409, error: "pdga_results_not_ready" };
  }

  const tasks: { division: string; round: number }[] = [];
  for (const div of ev.divisions) {
    const maxR = Math.min(div.latestRound ?? completedRound, completedRound);
    for (let r = 1; r <= maxR; r += 1) {
      tasks.push({ division: div.division, round: r });
    }
  }

  const divisionRounds: { division: string; round: number; blocks: PdgaLiveRoundBlock[] }[] = [];
  for (let i = 0; i < tasks.length; i += LIVE_FETCH_CONCURRENCY) {
    const slice = tasks.slice(i, i + LIVE_FETCH_CONCURRENCY);
    const fetched = await Promise.all(slice.map(async (task) => {
      try {
        const blocks = await fetchPdgaLiveRound(liveEnv, pdgaEventId, task.division, task.round);
        return { division: task.division, round: task.round, blocks: blocks ?? [] };
      } catch {
        return { division: task.division, round: task.round, blocks: [] as PdgaLiveRoundBlock[] };
      }
    }));
    divisionRounds.push(...fetched);
  }

  let roster: SyncRosterMember[] = [];
  try {
    roster = await listMembers(env.ROSTER);
  } catch {
    roster = [];
  }

  const rows = buildPdgaSyncedResults(eventId, divisionRounds, roster);
  if (!rows.length) {
    return { ok: false, status: 409, error: "pdga_results_not_ready" };
  }

  await runBatch(env.DB, [
    clearResultsStmt(env.DB, eventId),
    ...rows.map((r) => createResultStmt(env.DB, r)),
    env.DB.prepare("UPDATE events SET status = 'final' WHERE id = ?").bind(eventId),
  ]);

  return {
    ok: true,
    eventId,
    pdgaEventId,
    synced: rows.length,
    divisions: ev.divisions.length,
    rounds: completedRound,
    matchedMembers: rows.filter((r) => r.member_id != null).length,
  };
}
