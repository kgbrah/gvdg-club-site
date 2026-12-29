// PDGA stats baseline construction, QA fixtures, D1 link/cache helpers, and PDGA Live API enrichment.

import type { D1Like } from "./db-types.js";
import type { Env } from "./env.js";
import { emptyPlayTotals, sumPlayTotals, type PlayTotals } from "./play-stats.js";
import { PDGA_ATTRIBUTION, pdgaPlayerStatsUrl, type PdgaPlayer } from "./pdga-api.js";
import {
  applyPdgaLiveStatsToTotals,
  fetchPdgaLiveEvent,
  fetchPdgaLivePlayer,
  fetchPdgaLiveScoreStats,
  playTotalsFromLivePlayerRound,
  type PdgaLiveApiEnv,
  type PdgaLiveStatItem,
} from "./pdga-live-api.js";
import {
  ANNUAL_STATS_YEARS,
  MAX_PLAYER_EVENTS,
  MAX_SCORE_STATS_ROUNDS,
  PDGA_STATS_VERSION,
  RECENT_RATED_ROUNDS,
  STAGING_QA_PDGA,
  type PdgaEvent,
  type PdgaPlayRound,
  type PdgaRound,
  type PdgaRoundThrowStats,
  type PdgaStats,
} from "./pdga-types.js";

const STAGING_QA_PLAY: PlayTotals = {
  ...emptyPlayTotals(),
  holes: 54,
  eagles: 1,
  birdies: 12,
  pars: 28,
  bogeys: 11,
  doubles_plus: 2,
  birdie_hit: 12,
  par_hit: 28,
  fir_hit: 34,
  fir_att: 48,
  c1r_hit: 18,
  c1r_att: 54,
  c2r_hit: 28,
  c2r_att: 54,
  c1x_putt_hit: 19,
  c1x_putt_att: 22,
};

/** Build baseline stats directly from the official REST API player record. */
export function statsFromPlayer(pdga: string, player: PdgaPlayer | null): PdgaStats {
  return {
    pdga,
    name: player?.name ?? null,
    official_rating: player?.rating ?? null,
    rating_date: player?.ratingDate ?? null,
    previous_rating: null,
    previous_rating_date: null,
    live_rating: null,
    peak_rating: null,
    events_count: 0,
    events: [],
    annual_stats: [],
    play: emptyPlayTotals(),
    play_rounds: [],
    live_stats: null,
    stats_version: PDGA_STATS_VERSION,
    source: "pdga-api",
    attribution: PDGA_ATTRIBUTION,
  };
}

/** The live QA drive's dashboard member: fixed numbers, zero PDGA network calls (can be disabled via DISABLE_QA_PDGA=1). */
export function qaStats(pdga: string, env?: Env): PdgaStats | null {
  if ((env as (Env & { DISABLE_QA_PDGA?: string }) | undefined)?.DISABLE_QA_PDGA === "1") return null;
  if (pdga !== STAGING_QA_PDGA) return null;
  return {
    ...statsFromPlayer(pdga, null),
    name: "GVDG QA Dashboard",
    official_rating: 935,
    rating_date: "2026-07-01",
    live_rating: 941,
    peak_rating: 958,
    events_count: 3,
    annual_stats: [
      {
        year: 2026,
        divisionCode: "MA1",
        divisionName: "Mixed Amateur 1",
        classification: "A",
        rating: 935,
        events: 8,
        rounds: 16,
        points: 412,
        prize: 240,
        playersDefeated: 185,
        wins: 2,
        url: pdgaPlayerStatsUrl(pdga, 2026),
      },
      {
        year: 2025,
        divisionCode: "MA1",
        divisionName: "Mixed Amateur 1",
        classification: "A",
        rating: 924,
        events: 11,
        rounds: 22,
        points: 530,
        prize: 190,
        playersDefeated: 210,
        wins: 1,
        url: pdgaPlayerStatsUrl(pdga, 2025),
      },
    ],
    events: [
      {
        tournament: "GVDG QA Monthly",
        date: "2026-06-20",
        epoch: 1781913600,
        division: "MA1",
        eventId: "900001",
        place: 2,
        total: 108,
        to_par: -6,
        average_rating: 950,
        dnf: false,
        live_url: "https://www.pdga.com/live/event/900001/MA1/scores",
        rounds: [{
          rating: 958,
          score: 54,
          round: "1",
          to_par: -3,
          date: "2026-06-20",
          complete: true,
          holes: 18,
          birdies: 6,
          pars: 9,
          bogeys: 3,
          stats: {
            fwh: { hit: 14, opp: 18 },
            c1r: { hit: 8, opp: 18 },
            c1x: { hit: 9, opp: 10 },
          },
        }],
      },
      {
        tournament: "GVDG QA League",
        date: "2026-05-12",
        epoch: 1778544000,
        division: "MA1",
        eventId: "900002",
        place: 4,
        total: 56,
        to_par: -1,
        average_rating: 941,
        dnf: false,
        live_url: "https://www.pdga.com/live/event/900002/MA1/scores",
        rounds: [{ rating: 941, score: 56, round: "1", to_par: -1, date: "2026-05-12", complete: true }],
      },
      {
        tournament: "GVDG QA Flex",
        date: "2026-04-18",
        epoch: 1776470400,
        division: "MA1",
        eventId: "900003",
        place: 7,
        total: 58,
        to_par: 1,
        average_rating: 924,
        dnf: false,
        live_url: "https://www.pdga.com/live/event/900003/MA1/scores",
        rounds: [{ rating: 924, score: 58, round: "1", to_par: 1, date: "2026-04-18", complete: true }],
      },
    ],
    play: STAGING_QA_PLAY,
    play_rounds: [
      { tournament: "GVDG QA Monthly", date: "2026-06-20", division: "MA1", round: "1", breakdown: STAGING_QA_PLAY, group_format: "singles", scoring_style: "stroke" },
    ],
  };
}

export interface MatchedLinkRow {
  event_id: number;
  result_id: number;
  division: string;
  event_start: string;
  event_end: string;
  watch_name: string | null;
  watch_completed: number | null;
}

export function isMissingTable(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /no such table|does not exist/i.test(msg);
}

export function isoToEpoch(isoDay: string): number {
  const ms = Date.parse(`${isoDay}T12:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

export async function loadMatchedEventLinks(db: D1Like, pdga: string, now: number): Promise<MatchedLinkRow[]> {
  if (!db || typeof db.prepare !== "function") return [];
  try {
    const stmt = db.prepare(
      `SELECT l.event_id, l.result_id, l.division, l.event_start, l.event_end,
              e.name AS watch_name, e.completed AS watch_completed
         FROM pdga_member_event_links l
         LEFT JOIN pdga_watch_events e ON e.event_id = l.event_id AND e.expires_at > ?
        WHERE l.pdga_number = ? AND l.result_id > 0 AND l.expires_at > ?
        ORDER BY l.event_start DESC, l.event_id DESC
        LIMIT ?`,
    ).bind(now, pdga, now, MAX_PLAYER_EVENTS);
    if (!stmt || typeof stmt.all !== "function") return [];
    return (await stmt.all<MatchedLinkRow>()).results ?? [];
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

export async function allLiveCacheFresh(db: D1Like, keys: readonly string[], now: number): Promise<boolean> {
  if (!keys.length) return true;
  if (!db || typeof db.prepare !== "function") return false;
  try {
    const placeholders = keys.map(() => "?").join(", ");
    const stmt = db.prepare(
      `SELECT cache_key FROM pdga_live_cache WHERE cache_key IN (${placeholders}) AND expires_at > ?`,
    ).bind(...keys, now);
    if (!stmt || typeof stmt.all !== "function") return false;
    const rows = (await stmt.all<{ cache_key: string }>()).results ?? [];
    return rows.length === keys.length;
  } catch (error) {
    if (isMissingTable(error)) return false;
    throw error;
  }
}

const ROUND_STAT_KEY_MAP: Record<number, keyof Omit<PdgaRoundThrowStats, "ob">> = {
  1: "fwh",
  2: "c1r",
  3: "c2r",
  4: "parked",
  5: "scramble",
  6: "c1p",
  7: "c1x",
  8: "c2p",
};

export function roundThrowStats(
  statsList: readonly PdgaLiveStatItem[] | null | undefined,
  ob: { obCount: number; obHoles: number },
): PdgaRoundThrowStats | null {
  const out: PdgaRoundThrowStats = {};
  let has = false;
  for (const item of statsList ?? []) {
    if (!item || !Number.isFinite(item.statOpportunityCount) || item.statOpportunityCount <= 0) continue;
    if (item.statCount == null || !Number.isFinite(item.statCount) || item.statCount < 0) continue;
    const key = ROUND_STAT_KEY_MAP[item.statId];
    if (!key) continue;
    out[key] = { hit: item.statCount, opp: item.statOpportunityCount };
    has = true;
  }
  if (ob.obHoles > 0) {
    out.ob = { count: ob.obCount, holes: ob.obHoles };
    has = true;
  }
  return has ? out : null;
}

export function recentStatsYears(now: number): number[] {
  let yr = new Date(now).getUTCFullYear();
  try {
    const parsed = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric" }).format(new Date(now)));
    if (Number.isInteger(parsed) && parsed >= 1975 && parsed <= 2100) yr = parsed;
  } catch { /* UTC year fallback */ }
  return Array.from({ length: ANNUAL_STATS_YEARS }, (_, i) => yr - i);
}

export async function enrichFromLiveApi(env: Env, baseStats: PdgaStats, links: readonly MatchedLinkRow[], now: number): Promise<PdgaStats> {
  if (!links.length) return baseStats;
  const liveEnv = env as unknown as PdgaLiveApiEnv;
  const today = new Date(now).toISOString().slice(0, 10);

  const events: PdgaEvent[] = [];
  const playRounds: PdgaPlayRound[] = [];
  const ratedDescending: number[] = [];
  const pendingStatFetches: { playRound: PdgaPlayRound; eventRound: PdgaRound | null; scoreId: number; completed: boolean }[] = [];

  // Fetch per-event player results in bounded parallel batches of 4 instead of sequentially.
  const fetchedLinks: { link: MatchedLinkRow; isCompleted: boolean; playerRes: Awaited<ReturnType<typeof fetchPdgaLivePlayer>>; eventMeta: Awaited<ReturnType<typeof fetchPdgaLiveEvent>> }[] = [];
  for (let i = 0; i < links.length; i += 4) {
    const batch = links.slice(i, i + 4);
    const settled = await Promise.all(
      batch.map(async (link) => {
        const isCompleted = Number(link.watch_completed) === 1 || (Boolean(link.event_end) && link.event_end < today);
        const [playerRes, eventMeta] = await Promise.all([
          fetchPdgaLivePlayer(liveEnv, Number(link.result_id), now, isCompleted).catch(() => null),
          link.watch_name
            ? Promise.resolve(null)
            : fetchPdgaLiveEvent(liveEnv, Number(link.event_id), now, isCompleted).catch(() => null),
        ]);
        return { link, isCompleted, playerRes, eventMeta };
      }),
    );
    fetchedLinks.push(...settled);
  }

  for (const { link, isCompleted, playerRes, eventMeta } of fetchedLinks) {
    if (!playerRes || !playerRes.scores.length) continue;

    let tournamentName = link.watch_name;
    let eventDate = link.event_start || playerRes.scores[0]?.roundDate || "";
    if (!tournamentName && eventMeta) {
      tournamentName = eventMeta.name;
      if (!eventDate) eventDate = eventMeta.startDate;
    }
    const resolvedName = tournamentName || `PDGA Event #${link.event_id}`;
    const division = playerRes.division || link.division;
    const epoch = isoToEpoch(eventDate || link.event_end || today);

    // Order rounds highest-first when computing recent form / peak ratings, and chronological for card display.
    const sortedScores = [...playerRes.scores].sort((a, b) => a.round - b.round);
    const eventRounds: PdgaRound[] = [];
    for (const s of [...sortedScores].reverse()) {
      if (!s.dnf && s.roundRating != null && s.round !== 13) ratedDescending.push(s.roundRating);
    }

    for (const s of sortedScores) {
      if (s.dnf) continue;
      const breakdown = playTotalsFromLivePlayerRound(s);
      let eventRound: PdgaRound | null = null;
      if (s.round !== 13 && (s.roundRating != null || s.roundScore != null || breakdown.holes > 0)) {
        eventRound = {
          rating: s.roundRating,
          score: s.roundScore,
          round: String(s.round),
          to_par: s.roundToPar,
          date: s.roundDate,
          complete: s.roundComplete,
          ...(breakdown.holes > 0 ? {
            holes: breakdown.holes,
            aces: breakdown.aces,
            eagles: breakdown.eagles,
            birdies: breakdown.birdies,
            pars: breakdown.pars,
            bogeys: breakdown.bogeys,
            doubles_plus: breakdown.doubles_plus,
          } : {}),
          stats: null,
        };
        eventRounds.push(eventRound);
      }
      if (breakdown.holes > 0) {
        const playRound: PdgaPlayRound = {
          event_id: String(link.event_id),
          tournament: resolvedName,
          date: s.roundDate || eventDate,
          division,
          round: String(s.round),
          breakdown,
          group_format: "singles",
          scoring_style: "stroke",
        };
        playRounds.push(playRound);
        if (s.round !== 13 && s.scoreId != null && s.scoreId > 0 && pendingStatFetches.length < MAX_SCORE_STATS_ROUNDS) {
          pendingStatFetches.push({
            playRound,
            eventRound,
            scoreId: s.scoreId,
            completed: isCompleted || s.roundComplete,
          });
        }
      } else if (eventRound && s.round !== 13 && s.scoreId != null && s.scoreId > 0 && pendingStatFetches.length < MAX_SCORE_STATS_ROUNDS) {
        pendingStatFetches.push({
          playRound: {
            event_id: String(link.event_id),
            tournament: resolvedName,
            date: s.roundDate || eventDate,
            division,
            round: String(s.round),
            breakdown,
            group_format: "singles",
            scoring_style: "stroke",
          },
          eventRound,
          scoreId: s.scoreId,
          completed: isCompleted || s.roundComplete,
        });
      }
    }

    if (eventRounds.length) {
      const liveUrl = division
        ? `https://www.pdga.com/live/event/${encodeURIComponent(String(link.event_id))}/${encodeURIComponent(division)}/scores`
        : `https://www.pdga.com/live/event/${encodeURIComponent(String(link.event_id))}`;
      events.push({
        tournament: resolvedName,
        date: eventDate,
        epoch,
        division,
        eventId: String(link.event_id),
        place: playerRes.place ?? playerRes.runningPlace,
        total: playerRes.total,
        to_par: playerRes.toPar,
        average_rating: playerRes.averageRoundRating,
        dnf: playerRes.dnf,
        live_url: liveUrl,
        rounds: eventRounds,
      });
    }
  }

  let obCount = 0;
  let obHoles = 0;
  for (let i = 0; i < pendingStatFetches.length; i += 4) {
    const batch = pendingStatFetches.slice(i, i + 4);
    const settled = await Promise.all(
      batch.map(async (task) => ({
        task,
        statItems: await fetchPdgaLiveScoreStats(liveEnv, task.scoreId, now, task.completed).catch(() => null),
      })),
    );
    for (const { task, statItems } of settled) {
      if (!statItems?.length) continue;
      const ob = applyPdgaLiveStatsToTotals(task.playRound.breakdown, statItems);
      obCount += ob.obCount;
      obHoles += ob.obHoles;
      if (task.eventRound) task.eventRound.stats = roundThrowStats(statItems, ob);
    }
  }

  const recentRated = ratedDescending.slice(0, RECENT_RATED_ROUNDS);
  const liveRating = recentRated.length
    ? Math.round(recentRated.reduce((sum, r) => sum + r, 0) / recentRated.length)
    : null;
  const peakRating = ratedDescending.length ? Math.max(...ratedDescending) : null;
  const play = playRounds.length ? sumPlayTotals(playRounds) : baseStats.play;

  return {
    ...baseStats,
    live_rating: liveRating,
    peak_rating: peakRating,
    events_count: events.length,
    events,
    play,
    play_rounds: playRounds,
    live_stats: obHoles > 0 ? { ob_count: obCount, ob_holes: obHoles } : null,
  };
}
