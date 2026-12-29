// GET /pdga-stats: a member's official PDGA rating (official REST API) enriched with per-round ratings,
// live rating estimate, recent PDGA events, and throw/putting stats from the official PDGA Live API
// (pdga-live-api.ts). All PDGA responses are cached temporarily and purged hourly (License Section 6).

import { requireAuth } from "./authz.js";
import type { D1Like } from "./db-types.js";
import type { Env } from "./env.js";
import { clientIp, json } from "./http.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import {
  cachedPdgaPlayers,
  cachedPdgaPlayerStats,
  lookupPdgaPlayer,
  lookupPdgaPlayers,
  lookupPdgaPlayerStats,
  normalPdgaNumber,
  PDGA_ATTRIBUTION,
  pdgaApiConfigured,
  PdgaApiError,
  type PdgaAnnualStat,
  type PdgaApiEnv,
  type PdgaPlayer,
} from "./pdga-api.js";
import {
  allLiveCacheFresh,
  enrichFromLiveApi,
  loadMatchedEventLinks,
  qaStats,
  recentStatsYears,
  statsFromPlayer,
} from "./pdga-stats-enrich.js";
import type { PdgaStats } from "./pdga-types.js";

export {
  PDGA_STATS_VERSION,
  type PdgaEvent,
  type PdgaPlayRound,
  type PdgaRound,
  type PdgaRoundStatRatio,
  type PdgaRoundThrowStats,
  type PdgaStats,
} from "./pdga-types.js";
export { statsFromPlayer } from "./pdga-stats-enrich.js";
export { handlePdgaLinkEvent, parsePdgaEventIdInput } from "./pdga-event-links.js";
export { handlePdgaEventSearch, handlePdgaScanMyEvents } from "./pdga-event-discovery.js";

/** GET /pdga-stats?pdga=<digits>[&fresh=1]: official rating + annual stats + Live API round ratings & stats (temporary cache, IP-rate-limited). */
export async function handlePdgaStats(request: Request, env: Env, origin: string | null): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const raw = (params.get("pdga") ?? "").trim();
  const fresh = params.get("fresh") === "1";
  const headers = { "Cache-Control": fresh ? "private, no-store" : "private, max-age=300" };
  const qa = qaStats(raw, env);
  if (qa) return json(qa, 200, origin, headers);
  const pdga = normalPdgaNumber(raw);
  if (!pdga) return json({ error: "invalid_pdga" }, 400, origin);

  if (fresh) {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    if (await kvRateLimited(env, "pdga-fresh:" + claims.sub, 6, 3600)) return json({ error: "rate_limited" }, 429, origin);
  }

  const now = Date.now();
  const db = env.DB as unknown as D1Like;
  const apiEnv = env as unknown as PdgaApiEnv;
  const targetYears = recentStatsYears(now);
  const links = await loadMatchedEventLinks(db, pdga, now).catch(() => []);
  const expectedLiveKeys = links.flatMap((link) => (
    link.watch_name ? [`player:${link.result_id}`] : [`player:${link.result_id}`, `event:${link.event_id}`]
  ));
  const liveCached = await allLiveCacheFresh(db, expectedLiveKeys, now).catch(() => false);

  if (!pdgaApiConfigured(apiEnv)) {
    const base = statsFromPlayer(pdga, null);
    if (!liveCached && links.length && await kvRateLimited(env, "pdga:" + clientIp(request), 30, 60)) {
      return json({ error: "rate_limited" }, 429, origin);
    }
    const enriched = await enrichFromLiveApi(env, base, links, now).catch(() => base);
    return json(enriched, 200, origin, { "Cache-Control": "no-store" });
  }

  // Policy A: default loads check the temporary 6h D1 cache first; fresh=1 re-queries official PDGA endpoints on demand.
  const cached = fresh ? new Map<string, PdgaPlayer | null>() : await cachedPdgaPlayers(apiEnv, [pdga], now).catch(() => new Map<string, PdgaPlayer | null>());
  const cachedPlayer = cached.has(pdga) ? (cached.get(pdga) ?? null) : undefined;
  const cachedAnnual = !fresh && cachedPlayer !== undefined && cachedPlayer != null
    ? await cachedPdgaPlayerStats(apiEnv, pdga, targetYears, now).catch(() => new Map<number, PdgaAnnualStat[]>())
    : new Map<number, PdgaAnnualStat[]>();
  const annualCached = !fresh && (cachedPlayer === null || (cachedPlayer !== undefined && cachedAnnual.size === targetYears.length));

  if (!fresh && cachedPlayer !== undefined && annualCached && liveCached) {
    const base = statsFromPlayer(pdga, cachedPlayer);
    if (cachedPlayer) {
      base.annual_stats = targetYears.flatMap((year) => cachedAnnual.get(year) ?? []);
    }
    const enriched = await enrichFromLiveApi(env, base, links, now).catch(() => base);
    return json(enriched, 200, origin, headers);
  }

  if (await kvRateLimited(env, "pdga:" + clientIp(request), 30, 60)) return json({ error: "rate_limited" }, 429, origin);

  let base: PdgaStats;
  try {
    const player = cachedPlayer !== undefined ? cachedPlayer : await lookupPdgaPlayer(apiEnv, pdga, fresh ? "all" : "none");
    base = statsFromPlayer(pdga, player);
    if (player) {
      base.annual_stats = await lookupPdgaPlayerStats(apiEnv, pdga, targetYears, now, fresh).catch(() => []);
    }
  } catch (error) {
    console.warn(JSON.stringify({ message: "pdga_stats_api_failed", error: error instanceof Error ? error.message : String(error) }));
    return json({ error: "pdga_unavailable" }, 503, origin);
  }

  const enriched = await enrichFromLiveApi(env, base, links, now).catch((error) => {
    console.warn(JSON.stringify({ message: "pdga_live_stats_enrich_failed", error: error instanceof Error ? error.message : String(error) }));
    return base;
  });
  return json(enriched, 200, origin, headers);
}

/**
 * GET /pdga/players/batch?numbers=123,456 (max 20): signed-in member on-demand batch PDGA lookup for Member Directory
 * cards using 1 official REST API call (6h temporary cache).
 */
export async function handlePdgaPlayersBatch(request: Request, env: Env, origin: string | null): Promise<Response> {
  const claims = await requireAuth(request, env);
  if (!claims) return json({ error: "unauthorized" }, 401, origin);

  const raw = new URL(request.url).searchParams.get("numbers") ?? "";
  const numbers = [...new Set(raw.split(",").map((part) => normalPdgaNumber(part)).filter((v): v is string => v != null))];
  if (!numbers.length || numbers.length > 20) return json({ error: "invalid_numbers" }, 400, origin);

  const now = Date.now();
  const apiEnv = env as unknown as PdgaApiEnv;
  const cached = await cachedPdgaPlayers(apiEnv, numbers, now).catch(() => new Map<string, PdgaPlayer | null>());
  const allCached = numbers.every((num) => cached.has(num));

  let resolved: Map<string, PdgaPlayer | null>;
  if (allCached) {
    resolved = cached;
  } else {
    if (!pdgaApiConfigured(apiEnv)) return json({ error: "pdga_unavailable" }, 503, origin);
    if (await kvRateLimited(env, "pdga-batch:" + claims.sub, 20, 600)) return json({ error: "rate_limited" }, 429, origin);
    try {
      resolved = await lookupPdgaPlayers(apiEnv, numbers, now);
    } catch (error) {
      const code = error instanceof PdgaApiError && error.code === "rate_limited" ? 429 : 503;
      return json({ error: code === 429 ? "rate_limited" : "pdga_unavailable" }, code, origin);
    }
  }

  const players: Record<string, {
    pdgaNumber: string;
    name: string;
    rating: number | null;
    ratingDate: string | null;
    classification: "P" | "A" | null;
    membershipStatus: string;
    url: string;
  } | null> = {};

  for (const num of numbers) {
    const p = resolved.get(num) ?? null;
    players[num] = p ? {
      pdgaNumber: p.pdgaNumber,
      name: p.name,
      rating: p.rating,
      ratingDate: p.ratingDate,
      classification: p.classification,
      membershipStatus: p.membershipStatus,
      url: p.url,
    } : null;
  }

  return json({ players, attribution: PDGA_ATTRIBUTION }, 200, origin, { "Cache-Control": "private, max-age=300" });
}
