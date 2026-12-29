// Shared types and constants for PDGA stats, event linking, and event discovery.

import type { PdgaAnnualStat } from "./pdga-api.js";
import type { PlayTotals } from "./play-stats.js";

export interface PdgaRoundStatRatio { hit: number; opp: number }
export interface PdgaRoundThrowStats {
  fwh?: PdgaRoundStatRatio;
  c1r?: PdgaRoundStatRatio;
  c2r?: PdgaRoundStatRatio;
  parked?: PdgaRoundStatRatio;
  scramble?: PdgaRoundStatRatio;
  c1p?: PdgaRoundStatRatio;
  c1x?: PdgaRoundStatRatio;
  c2p?: PdgaRoundStatRatio;
  ob?: { count: number; holes: number };
}
export interface PdgaRound {
  rating: number | null;
  score: number | null;
  round: string;
  to_par?: number | null;
  date?: string | null;
  complete?: boolean;
  holes?: number;
  aces?: number;
  eagles?: number;
  birdies?: number;
  pars?: number;
  bogeys?: number;
  doubles_plus?: number;
  stats?: PdgaRoundThrowStats | null;
}
export interface PdgaPlayRound {
  event_id?: string;
  tournament: string;
  date: string;
  division: string;
  round: string;
  breakdown: PlayTotals;
  group_format: "singles" | "doubles";
  scoring_style: "stroke" | "matchplay";
}
export interface PdgaEvent {
  tournament: string;
  date: string;
  epoch: number;
  division: string;
  eventId?: string | null;
  place?: number | null;
  total?: number | null;
  to_par?: number | null;
  average_rating?: number | null;
  dnf?: boolean;
  live_url?: string | null;
  rounds: PdgaRound[];
}
export interface PdgaStats {
  pdga: string;
  name: string | null;
  official_rating: number | null;
  rating_date: string | null;
  previous_rating: number | null;
  previous_rating_date: string | null;
  live_rating: number | null;
  peak_rating: number | null;
  events_count: number;
  events: PdgaEvent[];
  annual_stats?: PdgaAnnualStat[];
  play?: PlayTotals;
  play_rounds?: PdgaPlayRound[];
  live_stats?: { ob_count: number; ob_holes: number } | null;
  stats_version?: number;
  /** Official PDGA REST API + documented PDGA Live API. */
  source?: "pdga-api";
  attribution?: string;
}

export const PDGA_STATS_VERSION = 7;
export const RECENT_RATED_ROUNDS = 8;
export const MAX_PLAYER_EVENTS = 12;
export const MAX_SCORE_STATS_ROUNDS = 10;
export const ANNUAL_STATS_YEARS = 3;
export const STAGING_QA_PDGA = "90000001";

export const LINK_KEEP_DAYS = 365;
export const DAY_MS = 86_400_000;
export const RECENT_DONE_DAYS = 14;
export const WATCH_TTL_MS = 24 * 60 * 60_000;
export const SCAN_DEFAULT_STATES = ["NC", "VA", "SC"] as const;
export const SCAN_BATCH_SIZE = 8;
export const SCAN_LOOKAHEAD = 36;
export const SCAN_DAYS_BACK = 365;
