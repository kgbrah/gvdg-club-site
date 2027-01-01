// Public club blog, authenticated member PDGA+club scouting reports, and admin AI backfill routes.
import { requireAuth } from "./authz.js";
import { generateAiCompletion } from "./ai-client.js";
import {
  buildCasualBlogPrompt,
  buildCasualHighlights,
  buildEventBlogPrompt,
  buildEventHighlights,
  buildLeagueBlogPrompt,
  buildLeagueHighlights,
  buildMemberMetricPills,
  buildMemberScoutingPrompt,
  classifyEventCategory,
  diagnoseMemberPerformance,
  fallbackCasualArticle,
  fallbackEventArticle,
  fallbackLeagueArticle,
  fallbackMemberScouting,
  parseArticleJson,
  parseScoutingJson,
  type BlogHighlight,
  type CasualBlogInput,
  type CoachingRecommendation,
  type EventBlogInput,
  type LeagueBlogInput,
  type MemberClubProfile,
} from "./blog-writer.js";
import * as db from "./db.js";
import type { D1Like } from "./db-types.js";
import type { Env } from "./env.js";
import { corsHeaders, json } from "./http.js";
import { asInt } from "./input.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import { recordMemberNotices } from "./member-messages.js";
import { notifyMembers } from "./member-push.js";
import {
  cachedPdgaPlayers,
  cachedPdgaPlayerStats,
  lookupPdgaPlayer,
  lookupPdgaPlayerStats,
  normalPdgaNumber,
  PDGA_ATTRIBUTION,
  PDGA_PLAYER_CACHE_MAX_MS,
  pdgaApiConfigured,
  type PdgaAnnualStat,
  type PdgaApiEnv,
  type PdgaPlayer,
} from "./pdga-api.js";
import {
  enrichFromLiveApi,
  isMissingTable,
  loadMatchedEventLinks,
  qaStats,
  recentStatsYears,
  statsFromPlayer,
} from "./pdga-stats-enrich.js";
import type { PdgaStats } from "./pdga-types.js";
import { playersMatch } from "./player-identity.js";
import { emptyPlayTotals, parseBreakdown, sumPlayTotals } from "./play-stats.js";
import { getMember, listMembers, normalizePersonName, type Member } from "./roster.js";
import { computeLeagueStandings, computeTeamStandings } from "./scoring.js";

const PUBLIC_CACHE = { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } as const;
const RSS_CACHE = { "Cache-Control": "public, max-age=300, stale-while-revalidate=600" } as const;
const DEFAULT_PUBLIC_SITE = "https://gvdgclub.com";

function escapeXml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toRssDate(raw: unknown): string {
  const s = String(raw ?? "").trim();
  const dt = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00Z` : s);
  return Number.isNaN(dt.getTime()) ? new Date().toUTCString() : dt.toUTCString();
}

function buildBlogRssXml(rows: readonly BlogPostRow[], feedUrl: string, siteOrigin = DEFAULT_PUBLIC_SITE): string {
  const base = siteOrigin.replace(/\/+$/, "");
  const items = rows.map((row) => {
    const link = `${base}/gvdg-blog.html#story/${encodeURIComponent(row.slug)}`;
    return [
      "    <item>",
      `      <title>${escapeXml(row.headline)}</title>`,
      `      <link>${escapeXml(link)}</link>`,
      `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
      `      <pubDate>${escapeXml(toRssDate(row.published_at))}</pubDate>`,
      `      <category>${escapeXml(row.category)}</category>`,
      `      <description>${escapeXml(row.dek || "")}</description>`,
      "    </item>",
    ].join("\n");
  }).join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>Greenville Disc Golf Club — Sports Desk</title>",
    `    <link>${escapeXml(`${base}/gvdg-blog.html`)}</link>`,
    "    <description>Tournament, league, Ryder Cup, and casual round recaps from Greenville Disc Golf Club.</description>",
    "    <language>en-us</language>",
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
    ...(items ? [items] : []),
    "  </channel>",
    "</rss>",
  ].join("\n");
}
const PRIVATE_CACHE = { "Cache-Control": "private, no-store" } as const;
const SCOUTING_NO_PDGA_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_BACKFILL_BATCH = 5;
const MAX_BACKFILL_BATCH = 10;
const DEFAULT_SCOUTING_BATCH = 4;
const MAX_SCOUTING_BATCH = 8;
const ALLOWED_CATEGORIES = new Set(["tournament", "league_round", "ryder_cup", "league_recap", "casual_round"]);
const RECENT_NOTIFY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CASUAL_BACKFILL_CAP = 100;

type BlogWaitCtx = { waitUntil?: (promise: Promise<unknown>) => void } | undefined;

type BlogPostRow = {
  id: number;
  slug: string;
  kind: string;
  category: string;
  event_id: number | null;
  league_id: number | null;
  round_code: string | null;
  visibility: string | null;
  published_at: string;
  headline: string;
  dek: string;
  dateline: string;
  body: string;
  highlights_json: string | null;
  source_hash: string;
  generator: string;
  model: string | null;
  created_at: string;
  updated_at: string;
};

type ScoutingCacheRow = {
  member_id: string;
  member_name: string;
  pdga_no: string | null;
  headline: string;
  writeup: string;
  recommendations_json: string;
  metrics_json: string;
  uses_pdga: number;
  source_hash: string;
  generator: string;
  model: string | null;
  fetched_at: number;
};

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function safeJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function normalizeIsoDay(raw: unknown): string {
  const text = String(raw || "").trim();
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1]! : new Date().toISOString().slice(0, 10);
}

function serializePost(row: BlogPostRow, includeBody = true) {
  const body = String(row.body || "");
  const paragraphs = body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return {
    id: row.id,
    slug: row.slug,
    kind: row.kind,
    category: row.category,
    eventId: row.event_id,
    leagueId: row.league_id,
    roundCode: row.round_code ?? null,
    visibility: row.visibility === "card" ? "card" : "public",
    publishedAt: row.published_at,
    headline: row.headline,
    dek: row.dek,
    dateline: row.dateline || "GREENVILLE, NC",
    ...(includeBody ? { body, paragraphs } : { excerpt: paragraphs[0] || row.dek }),
    highlights: safeJsonArray<BlogHighlight>(row.highlights_json),
    generator: row.generator,
    updatedAt: row.updated_at,
  };
}

function isRealMemberId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && !id.startsWith("g_") && !id.startsWith("op_");
}

function parseJsonObjectSafe(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function resolveCasualVisibility(env: Env, roundCode: string): Promise<"public" | "card"> {
  try {
    const row = await env.DB.prepare("SELECT visibility FROM casual_round_sharing WHERE round_code = ?")
      .bind(roundCode)
      .first<{ visibility: string | null }>();
    if (!row || !row.visibility || row.visibility === "public") return "public";
    return "card";
  } catch {
    return "public";
  }
}

async function notifyBlogPostPlayers(
  env: Env,
  ctx: BlogWaitCtx,
  input: {
    slug: string;
    headline: string;
    kindLabel: string;
    courseName?: string | null;
    candidateMemberIds: readonly unknown[];
  },
): Promise<number> {
  try {
    const uniqueIds = [...new Set(input.candidateMemberIds.filter(isRealMemberId))].slice(0, 40);
    if (!uniqueIds.length) return 0;
    const checks = await Promise.all(
      uniqueIds.map(async (id) => {
        const member = await getMember(env.ROSTER, id).catch(() => null);
        return member && !member.held ? id : null;
      }),
    );
    const activeIds = checks.filter((id): id is string => Boolean(id));
    if (!activeIds.length) return 0;
    const where = input.courseName ? ` at ${input.courseName}` : "";
    await recordMemberNotices(env, activeIds, {
      kind: "blog",
      title: input.headline.slice(0, 80),
      body: `You're featured in a ${input.kindLabel} recap${where}. Tap to read the writeup.`,
      href: `/gvdg-blog.html#story/${input.slug}`,
      refKey: `blog:${input.slug}`,
    }, 40);
    notifyMembers(ctx, env, activeIds, "announcements", {
      title: "You're in the Club Blog",
      body: input.headline.slice(0, 140),
      url: "/gvdg-members.html#notices",
      tag: `blog:${input.slug}`,
    });
    return activeIds.length;
  } catch {
    return 0;
  }
}

function serializeScouting(row: ScoutingCacheRow) {
  return {
    memberId: row.member_id,
    memberName: row.member_name,
    pdgaNo: row.pdga_no,
    headline: row.headline,
    writeup: row.writeup,
    paragraphs: String(row.writeup || "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean),
    recommendations: safeJsonArray<CoachingRecommendation>(row.recommendations_json),
    metrics: safeJsonArray<BlogHighlight>(row.metrics_json),
    usesPdga: Boolean(row.uses_pdga),
    generator: row.generator,
    generatedAt: new Date(row.fetched_at).toISOString(),
    attribution: PDGA_ATTRIBUTION,
  };
}

async function buildEventInput(env: Env, eventId: number): Promise<EventBlogInput | null> {
  const event = (await db.getEvent(env.DB, eventId)) as Record<string, unknown> | null;
  if (!event || String(event.status || "") !== "final") return null;

  const [resultsRaw, ctpsRaw, acePotRaw, coursesRaw, leaguesRaw] = await Promise.all([
    db.listResults(env.DB, eventId).catch(() => []),
    db.listCtps(env.DB, eventId).catch(() => []),
    db.getAcePot(env.DB, eventId).catch(() => null),
    db.listCourses(env.DB).catch(() => []),
    db.listLeagues(env.DB).catch(() => []),
  ]);

  const courseId = asInt(event.course_id);
  const leagueId = asInt(event.league_id);
  const course = courseId != null
    ? (coursesRaw as Array<Record<string, unknown>>).find((c) => Number(c.id) === courseId)
    : null;
  const league = leagueId != null
    ? (leaguesRaw as Array<Record<string, unknown>>).find((l) => Number(l.id) === leagueId)
    : null;

  let layoutName: string | null = null;
  const layoutId = asInt(event.layout_id);
  if (layoutId != null) {
    try {
      const lrow = await env.DB.prepare("SELECT name FROM course_layouts WHERE id = ?").bind(layoutId).first<{ name: string }>();
      layoutName = lrow?.name || null;
    } catch {
      layoutName = null;
    }
  }

  let leagueLeaders: EventBlogInput["leagueLeaders"] = [];
  if (leagueId != null) {
    try {
      const leagueEvents = (await db.listLeagueEvents(env.DB, leagueId)) as Array<Record<string, unknown>>;
      const finalLeagueEvents = leagueEvents.filter((e) => String(e.status) === "final");
      const allLeagueResults = (await Promise.all(
        finalLeagueEvents.map((e) => db.listResults(env.DB, Number(e.id)).catch(() => [])),
      )).flat() as Array<Record<string, unknown>>;
      const standings = computeLeagueStandings(
        allLeagueResults.map((r) => ({
          member_id: r.member_id == null ? null : String(r.member_id),
          name: String(r.name || "Player"),
          place: r.place == null ? null : Number(r.place),
          to_par: r.to_par == null ? null : Number(r.to_par),
          match_result: typeof r.match_result === "string" ? r.match_result : null,
          breakdown: typeof r.breakdown === "string" ? r.breakdown : null,
        })),
      );
      leagueLeaders = standings.slice(0, 4).map((s) => ({
        name: s.name,
        wins: s.wins,
        events: s.events,
        total_to_par: s.total_to_par,
      }));
    } catch {
      leagueLeaders = [];
    }
  }

  const results = (resultsRaw as Array<Record<string, unknown>>).map((r) => ({
    name: String(r.name || "Player"),
    division: typeof r.division === "string" ? r.division : null,
    place: r.place == null ? null : Number(r.place),
    total: r.total == null ? null : Number(r.total),
    to_par: r.to_par == null ? null : Number(r.to_par),
    rating: r.rating == null ? null : Number(r.rating),
    match_result: typeof r.match_result === "string" ? r.match_result : null,
  }));

  const ctps = (ctpsRaw as Array<Record<string, unknown>>).map((c) => ({
    hole: c.hole == null ? null : Number(c.hole),
    division: typeof c.division === "string" ? c.division : null,
    prize: typeof c.prize === "string" ? c.prize : null,
    winner_name: typeof c.winner_name === "string" ? c.winner_name : null,
  }));

  const ace = acePotRaw && typeof acePotRaw === "object" ? (acePotRaw as Record<string, unknown>) : null;

  return {
    event: {
      id: eventId,
      name: String(event.name || "Club Event"),
      date: normalizeIsoDay(event.date || event.created_at),
      type: typeof event.type === "string" ? event.type : null,
      format: typeof event.format === "string" ? event.format : null,
      playFormat: typeof event.play_format === "string" ? event.play_format : null,
      courseName: course ? String(course.name || "") || null : null,
      layoutName,
      leagueId,
      leagueName: league ? String(league.name || "") || null : null,
      notes: typeof event.notes === "string" ? event.notes : null,
    },
    results,
    ctps,
    acePot: ace ? {
      total_cents: ace.total_cents == null ? null : Number(ace.total_cents),
      status: typeof ace.status === "string" ? ace.status : null,
      winner_name: typeof ace.winner_name === "string" ? ace.winner_name : null,
    } : null,
    leagueLeaders,
  };
}

export async function generateEventBlogPost(
  env: Env,
  eventId: number,
  { force = false, useAi = true, notify = false, ctx }: { force?: boolean; useAi?: boolean; notify?: boolean; ctx?: BlogWaitCtx } = {},
): Promise<{ status: "generated" | "skipped" | "missing"; slug?: string; generator?: string }> {
  const input = await buildEventInput(env, eventId);
  if (!input) return { status: "missing" };
  const slug = `event-${eventId}`;
  const category = classifyEventCategory(input.event);
  const sourceHash = await sha256Hex(JSON.stringify({ v: 1, event: input.event, results: input.results, ctps: input.ctps, acePot: input.acePot }));

  const existing = await env.DB.prepare("SELECT source_hash FROM club_blog_posts WHERE slug = ?")
    .bind(slug)
    .first<{ source_hash: string }>();
  if (!force && existing && existing.source_hash === sourceHash) return { status: "skipped", slug };

  let article = null;
  let generator: "ai" | "template" = "template";
  let model: string | null = null;
  if (useAi) {
    const completion = await generateAiCompletion(env, buildEventBlogPrompt(input), {
      maxTokens: 700,
      timeoutMs: 14_000,
      temperature: 0.55,
      title: "GVDG Sports Desk",
    });
    if (completion) {
      article = parseArticleJson(completion.text);
      if (article) {
        generator = "ai";
        model = completion.model;
      }
    }
  }
  const finalArticle = article ?? fallbackEventArticle(input);
  const highlights = buildEventHighlights(input);

  await env.DB.prepare(
    `INSERT INTO club_blog_posts
      (slug, kind, category, event_id, league_id, round_code, visibility, published_at, headline, dek, dateline, body, highlights_json, source_hash, generator, model, updated_at)
     VALUES (?, 'event', ?, ?, ?, NULL, 'public', ?, ?, ?, 'GREENVILLE, NC', ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(slug) DO UPDATE SET
       category = excluded.category,
       event_id = excluded.event_id,
       league_id = excluded.league_id,
       visibility = 'public',
       published_at = excluded.published_at,
       headline = excluded.headline,
       dek = excluded.dek,
       body = excluded.body,
       highlights_json = excluded.highlights_json,
       source_hash = excluded.source_hash,
       generator = excluded.generator,
       model = excluded.model,
       updated_at = datetime('now')`,
  )
    .bind(
      slug,
      category,
      eventId,
      input.event.leagueId ?? null,
      input.event.date,
      finalArticle.headline,
      finalArticle.dek,
      finalArticle.body,
      JSON.stringify(highlights),
      sourceHash,
      generator,
      model,
    )
    .run();

  if (notify && !existing) {
    const resultsRaw = (await db.listResults(env.DB, eventId).catch(() => [])) as Array<Record<string, unknown>>;
    await notifyBlogPostPlayers(env, ctx, {
      slug,
      headline: finalArticle.headline,
      kindLabel: category === "tournament" ? "tournament" : category === "ryder_cup" ? "Ryder Cup" : "league",
      courseName: input.event.courseName,
      candidateMemberIds: resultsRaw.map((r) => r.member_id),
    });
  }

  return { status: "generated", slug, generator };
}

export async function generateCasualBlogPost(
  env: Env,
  rawRoundCode: string,
  { force = false, useAi = true, notify = false, ctx }: { force?: boolean; useAi?: boolean; notify?: boolean; ctx?: BlogWaitCtx } = {},
): Promise<{ status: "generated" | "skipped" | "missing"; slug?: string; generator?: string; visibility?: "public" | "card" }> {
  const code = String(rawRoundCode || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return { status: "missing" };
  const data = await db.listCasualRoundResults(env.DB, code).catch(() => null);
  if (!data) return { status: "missing" };

  const round = data.round as Record<string, unknown>;
  const resultsRaw = Array.isArray(data.results) ? (data.results as Array<Record<string, unknown>>) : [];
  const scoringConfig = parseJsonObjectSafe(round.scoring_config);
  if (String(scoringConfig?.scoringStyle || "") === "putting") return { status: "skipped" };

  const hasFinished = resultsRaw.some((r) => r.place != null || (typeof r.match_result === "string" && r.match_result.trim() !== "" && r.match_result !== "null"));
  if (!resultsRaw.length || !hasFinished) return { status: "skipped" };

  const holesParsed = safeJsonArray<unknown>(typeof round.holes === "string" ? round.holes : null);
  const visibility = await resolveCasualVisibility(env, code);
  const slug = `casual-${code.toLowerCase()}`;
  const publishedAt = normalizeIsoDay(round.started_at || round.finalized_at);

  const results: CasualBlogInput["results"] = resultsRaw.map((r) => {
    const bd = parseJsonObjectSafe(r.breakdown);
    return {
      name: String(r.name || "Player"),
      member_id: isRealMemberId(r.member_id) ? r.member_id : null,
      place: r.place == null ? null : Number(r.place),
      total: r.total == null ? null : Number(r.total),
      to_par: r.to_par == null ? null : Number(r.to_par),
      match_result: typeof r.match_result === "string" ? r.match_result : null,
      breakdown: bd ? {
        aces: Number(bd.aces) || 0,
        eagles: Number(bd.eagles) || 0,
        birdies: Number(bd.birdies) || 0,
        pars: Number(bd.pars) || 0,
        bogeys: Number(bd.bogeys) || 0,
        doubles_plus: Number(bd.doubles_plus) || 0,
      } : null,
    };
  });

  const input: CasualBlogInput = {
    round: {
      code,
      date: publishedAt,
      courseName: typeof round.course_name === "string" && round.course_name.trim() ? round.course_name.trim() : null,
      layoutName: typeof round.layout_name === "string" && round.layout_name.trim() ? round.layout_name.trim() : null,
      groupFormat: typeof scoringConfig?.groupFormat === "string" ? scoringConfig.groupFormat : "singles",
      scoringStyle: typeof scoringConfig?.scoringStyle === "string" ? scoringConfig.scoringStyle : "stroke",
      holeCount: holesParsed.length || null,
    },
    results,
  };

  const sourceHash = await sha256Hex(JSON.stringify({ v: 1, input }));
  const existing = await env.DB.prepare("SELECT source_hash, visibility FROM club_blog_posts WHERE slug = ?")
    .bind(slug)
    .first<{ source_hash: string; visibility: string | null }>();
  if (!force && existing && existing.source_hash === sourceHash) {
    if (existing.visibility !== visibility) {
      await env.DB.prepare("UPDATE club_blog_posts SET visibility = ?, updated_at = datetime('now') WHERE slug = ?")
        .bind(visibility, slug)
        .run();
    }
    return { status: "skipped", slug, visibility };
  }

  let article = null;
  let generator: "ai" | "template" = "template";
  let model: string | null = null;
  if (useAi) {
    const completion = await generateAiCompletion(env, buildCasualBlogPrompt(input), {
      maxTokens: 560,
      timeoutMs: 14_000,
      temperature: 0.6,
      title: "GVDG Sports Desk",
    });
    if (completion) {
      article = parseArticleJson(completion.text);
      if (article) {
        generator = "ai";
        model = completion.model;
      }
    }
  }
  const finalArticle = article ?? fallbackCasualArticle(input);
  const highlights = buildCasualHighlights(input);

  await env.DB.prepare(
    `INSERT INTO club_blog_posts
      (slug, kind, category, event_id, league_id, round_code, visibility, published_at, headline, dek, dateline, body, highlights_json, source_hash, generator, model, updated_at)
     VALUES (?, 'casual', 'casual_round', NULL, NULL, ?, ?, ?, ?, ?, 'GREENVILLE, NC', ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(slug) DO UPDATE SET
       round_code = excluded.round_code,
       visibility = excluded.visibility,
       published_at = excluded.published_at,
       headline = excluded.headline,
       dek = excluded.dek,
       body = excluded.body,
       highlights_json = excluded.highlights_json,
       source_hash = excluded.source_hash,
       generator = excluded.generator,
       model = excluded.model,
       updated_at = datetime('now')`,
  )
    .bind(
      slug,
      code,
      visibility,
      publishedAt,
      finalArticle.headline,
      finalArticle.dek,
      finalArticle.body,
      JSON.stringify(highlights),
      sourceHash,
      generator,
      model,
    )
    .run();

  if (notify && !existing) {
    await notifyBlogPostPlayers(env, ctx, {
      slug,
      headline: finalArticle.headline,
      kindLabel: "casual round",
      courseName: input.round.courseName,
      candidateMemberIds: resultsRaw.map((r) => r.member_id),
    });
  }

  return { status: "generated", slug, generator, visibility };
}

export async function generateLeagueBlogPost(
  env: Env,
  leagueId: number,
  { force = false, useAi = true }: { force?: boolean; useAi?: boolean } = {},
): Promise<{ status: "generated" | "skipped" | "missing"; slug?: string; generator?: string }> {
  const league = (await db.getLeague(env.DB, leagueId)) as Record<string, unknown> | null;
  if (!league) return { status: "missing" };
  const eventsRaw = (await db.listLeagueEvents(env.DB, leagueId)) as Array<Record<string, unknown>>;
  const finalEvents = eventsRaw.filter((e) => String(e.status || "") === "final");
  const slug = `league-${leagueId}`;

  const eventSummaries = await Promise.all(finalEvents.map(async (e) => {
    const eid = Number(e.id);
    const res = (await db.listResults(env.DB, eid).catch(() => [])) as Array<Record<string, unknown>>;
    const sorted = [...res].sort((a, b) => (Number(a.place) || 999) - (Number(b.place) || 999));
    const win = sorted[0];
    const winningScore = win?.to_par != null
      ? (Number(win.to_par) === 0 ? "E" : Number(win.to_par) > 0 ? `+${win.to_par}` : String(win.to_par))
      : null;
    return {
      id: eid,
      name: String(e.name || "League Round"),
      date: normalizeIsoDay(e.date || e.created_at),
      winner: win ? String(win.name || "") || null : null,
      winningScore,
      results: res,
    };
  }));

  const flatRows = eventSummaries.flatMap((e) => e.results.map((r) => ({
    event_id: e.id,
    member_id: r.member_id == null ? null : String(r.member_id),
    name: String(r.name || "Player"),
    place: r.place == null ? null : Number(r.place),
    to_par: r.to_par == null ? null : Number(r.to_par),
    match_result: typeof r.match_result === "string" ? r.match_result : null,
    breakdown: typeof r.breakdown === "string" ? r.breakdown : null,
    scoring_group: typeof r.scoring_group === "string" ? r.scoring_group : null,
  })));
  const standings = computeLeagueStandings(flatRows);
  const teamStandings = computeTeamStandings(flatRows);
  const publishedAt = eventSummaries.map((e) => e.date).sort().at(-1) || new Date().toISOString().slice(0, 10);

  const input: LeagueBlogInput = {
    league: {
      id: leagueId,
      name: String(league.name || "Club League"),
      season: league.season == null ? "2026" : String(league.season),
      format: typeof league.format === "string" ? league.format : "stroke",
      description: typeof league.description === "string" ? league.description : null,
    },
    events: eventSummaries.map(({ results: _r, ...rest }) => rest),
    standings: standings.map((s) => ({
      name: s.name,
      events: s.events,
      wins: s.wins,
      podiums: s.podiums,
      total_to_par: s.total_to_par,
      points: s.points,
      current_place: s.current_place ?? undefined,
    })),
    teamStandings: teamStandings.map((t) => ({ team: t.team, wins: t.wins, losses: t.losses, ties: t.ties, points: t.points })),
  };

  const sourceHash = await sha256Hex(JSON.stringify({ v: 1, input }));
  if (!force) {
    const existing = await env.DB.prepare("SELECT source_hash FROM club_blog_posts WHERE slug = ?")
      .bind(slug)
      .first<{ source_hash: string }>();
    if (existing && existing.source_hash === sourceHash) return { status: "skipped", slug };
  }

  let article = null;
  let generator: "ai" | "template" = "template";
  let model: string | null = null;
  if (useAi) {
    const completion = await generateAiCompletion(env, buildLeagueBlogPrompt(input), {
      maxTokens: 800,
      timeoutMs: 14_000,
      temperature: 0.55,
      title: "GVDG Sports Desk",
    });
    if (completion) {
      article = parseArticleJson(completion.text);
      if (article) {
        generator = "ai";
        model = completion.model;
      }
    }
  }
  const finalArticle = article ?? fallbackLeagueArticle(input);
  const highlights = buildLeagueHighlights(input);

  await env.DB.prepare(
    `INSERT INTO club_blog_posts
      (slug, kind, category, event_id, league_id, published_at, headline, dek, dateline, body, highlights_json, source_hash, generator, model, updated_at)
     VALUES (?, 'league', 'league_recap', NULL, ?, ?, ?, ?, 'GREENVILLE, NC', ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(slug) DO UPDATE SET
       published_at = excluded.published_at,
       headline = excluded.headline,
       dek = excluded.dek,
       body = excluded.body,
       highlights_json = excluded.highlights_json,
       source_hash = excluded.source_hash,
       generator = excluded.generator,
       model = excluded.model,
       updated_at = datetime('now')`,
  )
    .bind(
      slug,
      leagueId,
      publishedAt,
      finalArticle.headline,
      finalArticle.dek,
      finalArticle.body,
      JSON.stringify(highlights),
      sourceHash,
      generator,
      model,
    )
    .run();

  return { status: "generated", slug, generator };
}

export async function backfillMissingBlogPosts(
  env: Env,
  {
    batch = DEFAULT_BACKFILL_BATCH,
    force = false,
    useAi = true,
    includeCasual = true,
    notifyRecentCasual = false,
    ctx,
  }: {
    batch?: number;
    force?: boolean;
    useAi?: boolean;
    includeCasual?: boolean;
    notifyRecentCasual?: boolean;
    ctx?: BlogWaitCtx;
  } = {},
): Promise<{ generated: number; skipped: number; remaining: number; total: number; slugs: string[] }> {
  const capped = Math.max(1, Math.min(MAX_BACKFILL_BATCH, Number(batch) || DEFAULT_BACKFILL_BATCH));
  const [eventsRaw, leaguesRaw, casualRaw, existingRaw] = await Promise.all([
    env.DB.prepare("SELECT id FROM events WHERE status = 'final' ORDER BY COALESCE(date, created_at) DESC, id DESC").all<{ id: number }>(),
    env.DB.prepare("SELECT id FROM leagues ORDER BY id ASC").all<{ id: number }>(),
    includeCasual
      ? env.DB.prepare(
        `SELECT r.round_code, r.finalized_at
         FROM casual_rounds r
         WHERE COALESCE(json_extract(r.scoring_config, '$.scoringStyle'), 'stroke') != 'putting'
           AND EXISTS (
             SELECT 1 FROM casual_results cr
             WHERE cr.casual_round_id = r.id
               AND (cr.place IS NOT NULL OR (cr.match_result IS NOT NULL AND TRIM(cr.match_result) != '' AND cr.match_result != 'null'))
           )
         ORDER BY r.finalized_at DESC, r.id DESC
         LIMIT ${CASUAL_BACKFILL_CAP}`,
      ).all<{ round_code: string; finalized_at: string | null }>().catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    env.DB.prepare("SELECT slug FROM club_blog_posts").all<{ slug: string }>(),
  ]);

  const existingSlugs = new Set((existingRaw.results || []).map((r) => r.slug));
  const targets: Array<{ kind: "event" | "league" | "casual"; id?: number; roundCode?: string; finalizedAt?: string | null; slug: string }> = [
    ...(leaguesRaw.results || []).map((l) => ({ kind: "league" as const, id: Number(l.id), slug: `league-${l.id}` })),
    ...(eventsRaw.results || []).map((e) => ({ kind: "event" as const, id: Number(e.id), slug: `event-${e.id}` })),
    ...(casualRaw.results || []).map((c) => ({
      kind: "casual" as const,
      roundCode: String(c.round_code || "").toUpperCase(),
      finalizedAt: c.finalized_at ?? null,
      slug: `casual-${String(c.round_code || "").toLowerCase()}`,
    })),
  ];

  const queue = force ? targets : targets.filter((t) => !existingSlugs.has(t.slug));
  const chunk = queue.slice(0, capped);
  const now = Date.now();
  let generated = 0;
  let skipped = 0;
  const slugs: string[] = [];

  for (const item of chunk) {
    try {
      let res: { status: "generated" | "skipped" | "missing"; slug?: string };
      if (item.kind === "league") {
        res = await generateLeagueBlogPost(env, item.id!, { force, useAi });
      } else if (item.kind === "casual") {
        const finMs = Date.parse(String(item.finalizedAt || "").replace(" ", "T"));
        const isRecent = notifyRecentCasual && Number.isFinite(finMs) && now - finMs <= RECENT_NOTIFY_WINDOW_MS;
        res = await generateCasualBlogPost(env, item.roundCode!, { force, useAi, notify: isRecent, ctx });
      } else {
        res = await generateEventBlogPost(env, item.id!, { force, useAi });
      }
      if (res.status === "generated") {
        generated += 1;
        if (res.slug) slugs.push(res.slug);
      } else {
        skipped += 1;
      }
    } catch {
      skipped += 1;
    }
  }

  return {
    generated,
    skipped,
    remaining: Math.max(0, queue.length - chunk.length),
    total: targets.length,
    slugs,
  };
}

async function loadMemberClubProfile(env: Env, member: Pick<Member, "memberId" | "name" | "pdgaNo">): Promise<MemberClubProfile> {
  const [allResRows, memberCasualRows, ratingRows] = await Promise.all([
    env.DB.prepare(
      `SELECT res.member_id, res.name, res.place, res.total, res.to_par, res.rating, res.breakdown,
              e.name AS event_name, e.date AS event_date, e.league_id, l.name AS league_name, c.name AS course_name
       FROM results res
       JOIN events e ON e.id = res.event_id
       LEFT JOIN leagues l ON l.id = e.league_id
       LEFT JOIN courses c ON c.id = e.course_id
       WHERE e.status = 'final'
       ORDER BY COALESCE(e.date, res.created_at) DESC, res.id DESC`,
    ).all<Record<string, unknown>>().catch(() => ({ results: [] })),
    db.listMemberCasualResults(env.DB, member.memberId, { limit: 100 }).catch(() => []),
    env.DB.prepare(
      "SELECT rating FROM round_ratings WHERE member_id = ? AND rating IS NOT NULL ORDER BY round_date DESC, id DESC LIMIT 12",
    ).bind(member.memberId).all<{ rating: number }>().catch(() => ({ results: [] })),
  ]);

  const matchedEvents = (allResRows.results || []).filter((r) => (
    String(r.member_id || "") === member.memberId || playersMatch(String(r.name || ""), member.name)
  ));
  const casualList = Array.isArray(memberCasualRows) ? (memberCasualRows as Array<Record<string, unknown>>) : [];

  const toPars = matchedEvents.map((r) => (r.to_par == null ? null : Number(r.to_par))).filter((v): v is number => v != null && Number.isFinite(v));
  const avgToPar = toPars.length ? Math.round((toPars.reduce((a, b) => a + b, 0) / toPars.length) * 10) / 10 : null;
  const bestToPar = toPars.length ? Math.min(...toPars) : null;
  const wins = matchedEvents.filter((r) => Number(r.place) === 1).length;
  const podiums = matchedEvents.filter((r) => Number(r.place) >= 1 && Number(r.place) <= 3).length;

  const leagueMap = new Map<string, { name: string; events: number; wins: number }>();
  const courseMap = new Map<string, { courseName: string; rounds: number; sumToPar: number; countToPar: number; bestToPar: number | null }>();

  const recordCourse = (name: unknown, toPar: unknown) => {
    const label = String(name || "").trim();
    if (!label) return;
    const key = normalizePersonName(label);
    const cur = courseMap.get(key) || { courseName: label, rounds: 0, sumToPar: 0, countToPar: 0, bestToPar: null };
    cur.rounds += 1;
    const tp = toPar == null ? null : Number(toPar);
    if (tp != null && Number.isFinite(tp)) {
      cur.sumToPar += tp;
      cur.countToPar += 1;
      cur.bestToPar = cur.bestToPar == null ? tp : Math.min(cur.bestToPar, tp);
    }
    courseMap.set(key, cur);
  };

  for (const r of matchedEvents) {
    if (r.league_name) {
      const lName = String(r.league_name);
      const cur = leagueMap.get(lName) || { name: lName, events: 0, wins: 0 };
      cur.events += 1;
      if (Number(r.place) === 1) cur.wins += 1;
      leagueMap.set(lName, cur);
    }
    recordCourse(r.course_name, r.to_par);
  }
  for (const c of casualList) recordCourse(c.course_name, c.to_par);

  const ratings = (ratingRows.results || []).map((r) => Number(r.rating)).filter((v) => Number.isFinite(v) && v > 0);
  const clubRating = ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length) : null;

  const breakdowns = [
    ...matchedEvents.map((r) => parseBreakdown(r.breakdown)),
    ...casualList.map((r) => parseBreakdown(r.breakdown)),
  ];
  const play = breakdowns.length ? sumPlayTotals(breakdowns) : emptyPlayTotals();

  return {
    memberId: member.memberId,
    name: member.name,
    pdgaNo: member.pdgaNo || null,
    eventCount: matchedEvents.length,
    wins,
    podiums,
    avgToPar,
    bestToPar,
    casualCount: casualList.length,
    clubRating,
    recentEvents: matchedEvents.slice(0, 6).map((r) => ({
      name: String(r.event_name || "Event"),
      date: normalizeIsoDay(r.event_date),
      place: r.place == null ? null : Number(r.place),
      total: r.total == null ? null : Number(r.total),
      toPar: r.to_par == null ? null : Number(r.to_par),
      courseName: typeof r.course_name === "string" ? r.course_name : null,
    })),
    leagues: [...leagueMap.values()].sort((a, b) => b.events - a.events),
    courses: [...courseMap.values()]
      .map((c) => ({
        courseName: c.courseName,
        rounds: c.rounds,
        avgToPar: c.countToPar ? Math.round((c.sumToPar / c.countToPar) * 10) / 10 : null,
        bestToPar: c.bestToPar,
      }))
      .sort((a, b) => b.rounds - a.rounds),
    play,
  };
}

async function loadLivePdgaForMember(env: Env, rawPdgaNo: string | null | undefined): Promise<PdgaStats | null> {
  const pdga = normalPdgaNumber(String(rawPdgaNo || ""));
  if (!pdga) return null;
  const qa = qaStats(pdga, env);
  if (qa) return qa;
  const now = Date.now();
  const d1 = env.DB as unknown as D1Like;
  const apiEnv = env as unknown as PdgaApiEnv;
  const targetYears = recentStatsYears(now);
  const links = await loadMatchedEventLinks(d1, pdga, now).catch(() => []);

  let player: PdgaPlayer | null = null;
  let annualStats: PdgaAnnualStat[] = [];
  if (pdgaApiConfigured(apiEnv)) {
    const cached = await cachedPdgaPlayers(apiEnv, [pdga], now).catch(() => new Map<string, PdgaPlayer | null>());
    player = cached.has(pdga) ? (cached.get(pdga) ?? null) : await lookupPdgaPlayer(apiEnv, pdga).catch(() => null);
    if (player) {
      const cachedAnnual = await cachedPdgaPlayerStats(apiEnv, pdga, targetYears, now).catch(() => new Map<number, PdgaAnnualStat[]>());
      const missingYears = targetYears.filter((year) => !cachedAnnual.has(year));
      const fetchedAnnual = missingYears.length
        ? await lookupPdgaPlayerStats(apiEnv, pdga, missingYears).catch(() => [])
        : [];
      annualStats = [
        ...targetYears.flatMap((year) => cachedAnnual.get(year) ?? []),
        ...fetchedAnnual,
      ];
    }
  }

  const base = statsFromPlayer(pdga, player);
  base.annual_stats = annualStats;
  const enriched = await enrichFromLiveApi(env, base, links, now).catch(() => base);
  return (enriched.official_rating != null || enriched.live_rating != null || (enriched.annual_stats?.length ?? 0) > 0 || enriched.events.length > 0)
    ? enriched
    : null;
}

export async function getOrGenerateMemberScouting(
  env: Env,
  member: Pick<Member, "memberId" | "name" | "pdgaNo">,
  { force = false, useAi = true }: { force?: boolean; useAi?: boolean } = {},
) {
  const now = Date.now();
  if (!force) {
    try {
      const cached = await env.DB.prepare("SELECT * FROM club_member_scouting_cache WHERE member_id = ?")
        .bind(member.memberId)
        .first<ScoutingCacheRow>();
      if (cached) {
        const ttl = cached.uses_pdga ? PDGA_PLAYER_CACHE_MAX_MS : SCOUTING_NO_PDGA_TTL_MS;
        if (now - Number(cached.fetched_at) < ttl) {
          return { ...serializeScouting(cached), cached: true };
        }
      }
    } catch (error) {
      if (!isMissingTable(error)) throw error;
    }
  }

  const [club, pdga] = await Promise.all([
    loadMemberClubProfile(env, member),
    member.pdgaNo ? loadLivePdgaForMember(env, member.pdgaNo) : Promise.resolve(null),
  ]);
  const input = { club, pdga };
  const usesPdga = pdga != null ? 1 : 0;
  const baselineRecs = diagnoseMemberPerformance(input);
  const metrics = buildMemberMetricPills(input);
  const sourceHash = await sha256Hex(JSON.stringify({ v: 1, club, pdgaRating: pdga?.official_rating ?? null, live: pdga?.live_rating ?? null }));

  let generated = null;
  let generator: "ai" | "template" = "template";
  let model: string | null = null;
  if (useAi) {
    const completion = await generateAiCompletion(env, buildMemberScoutingPrompt(input, baselineRecs), {
      maxTokens: 700,
      timeoutMs: 14_000,
      temperature: 0.5,
      title: "GVDG Player Scouting",
    });
    if (completion) {
      generated = parseScoutingJson(completion.text);
      if (generated) {
        generator = "ai";
        model = completion.model;
      }
    }
  }
  const finalScouting = generated ?? fallbackMemberScouting(input);
  const row: ScoutingCacheRow = {
    member_id: member.memberId,
    member_name: member.name,
    pdga_no: member.pdgaNo || null,
    headline: finalScouting.headline,
    writeup: finalScouting.writeup,
    recommendations_json: JSON.stringify(finalScouting.recommendations),
    metrics_json: JSON.stringify(metrics),
    uses_pdga: usesPdga,
    source_hash: sourceHash,
    generator,
    model,
    fetched_at: now,
  };

  try {
    await env.DB.prepare(
      `INSERT INTO club_member_scouting_cache
        (member_id, member_name, pdga_no, headline, writeup, recommendations_json, metrics_json, uses_pdga, source_hash, generator, model, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(member_id) DO UPDATE SET
         member_name = excluded.member_name,
         pdga_no = excluded.pdga_no,
         headline = excluded.headline,
         writeup = excluded.writeup,
         recommendations_json = excluded.recommendations_json,
         metrics_json = excluded.metrics_json,
         uses_pdga = excluded.uses_pdga,
         source_hash = excluded.source_hash,
         generator = excluded.generator,
         model = excluded.model,
         fetched_at = excluded.fetched_at`,
    )
      .bind(
        row.member_id,
        row.member_name,
        row.pdga_no,
        row.headline,
        row.writeup,
        row.recommendations_json,
        row.metrics_json,
        row.uses_pdga,
        row.source_hash,
        row.generator,
        row.model,
        row.fetched_at,
      )
      .run();
  } catch (error) {
    if (!isMissingTable(error)) { /* best-effort cache */ }
  }

  return { ...serializeScouting(row), cached: false };
}

async function listRosterScoutingDirectory(env: Env) {
  const [membersRaw, resRows, cacheRows] = await Promise.all([
    env.ROSTER && typeof (env.ROSTER as { list?: unknown }).list === "function"
      ? listMembers(env.ROSTER as Parameters<typeof listMembers>[0]).catch(() => [])
      : Promise.resolve([]),
    env.DB.prepare(
      `SELECT res.member_id, res.name, res.place, res.to_par
       FROM results res JOIN events e ON e.id = res.event_id
       WHERE e.status = 'final'`,
    ).all<{ member_id: string | null; name: string; place: number | null; to_par: number | null }>().catch(() => ({ results: [] })),
    env.DB.prepare("SELECT member_id, headline, fetched_at, uses_pdga FROM club_member_scouting_cache")
      .all<{ member_id: string; headline: string; fetched_at: number; uses_pdga: number }>().catch(() => ({ results: [] })),
  ]);

  const now = Date.now();
  const cacheMap = new Map<string, { headline: string; fresh: boolean }>();
  for (const c of cacheRows.results || []) {
    const ttl = c.uses_pdga ? PDGA_PLAYER_CACHE_MAX_MS : SCOUTING_NO_PDGA_TTL_MS;
    cacheMap.set(c.member_id, { headline: c.headline, fresh: now - Number(c.fetched_at) < ttl });
  }

  const members = membersRaw
    .filter((m) => !m.held && !m.guest)
    .map((m) => {
      const matched = (resRows.results || []).filter((r) => (
        r.member_id === m.memberId || playersMatch(r.name, m.name)
      ));
      const wins = matched.filter((r) => Number(r.place) === 1).length;
      const toPars = matched.map((r) => r.to_par).filter((v): v is number => v != null && Number.isFinite(Number(v)));
      const avgToPar = toPars.length ? Math.round((toPars.reduce((a, b) => a + Number(b), 0) / toPars.length) * 10) / 10 : null;
      const cached = cacheMap.get(m.memberId);
      return {
        memberId: m.memberId,
        name: m.name,
        pdgaNo: m.pdgaNo || null,
        clubEvents: matched.length,
        clubWins: wins,
        avgToPar,
        hasFreshReport: Boolean(cached?.fresh),
        headline: cached?.fresh ? cached.headline : null,
      };
    })
    .sort((a, b) => b.clubEvents - a.clubEvents || b.clubWins - a.clubWins || a.name.localeCompare(b.name));

  return members;
}

async function listPublicSpotlights(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT res.name, res.place, res.to_par, e.date
     FROM results res JOIN events e ON e.id = res.event_id
     WHERE e.status = 'final'`,
  ).all<{ name: string; place: number | null; to_par: number | null; date: string | null }>().catch(() => ({ results: [] }));

  const map = new Map<string, { name: string; events: number; wins: number; podiums: number; sumToPar: number; countToPar: number }>();
  for (const r of rows.results || []) {
    const key = normalizePersonName(r.name);
    if (!key) continue;
    const cur = map.get(key) || { name: r.name, events: 0, wins: 0, podiums: 0, sumToPar: 0, countToPar: 0 };
    cur.events += 1;
    if (Number(r.place) === 1) cur.wins += 1;
    if (Number(r.place) >= 1 && Number(r.place) <= 3) cur.podiums += 1;
    if (r.to_par != null && Number.isFinite(Number(r.to_par))) {
      cur.sumToPar += Number(r.to_par);
      cur.countToPar += 1;
    }
    map.set(key, cur);
  }
  return [...map.values()]
    .map((p) => ({
      name: p.name,
      events: p.events,
      wins: p.wins,
      podiums: p.podiums,
      avgToPar: p.countToPar ? Math.round((p.sumToPar / p.countToPar) * 10) / 10 : null,
    }))
    .sort((a, b) => b.wins - a.wins || b.events - a.events || a.name.localeCompare(b.name))
    .slice(0, 12);
}

export async function handleBlogRoute(
  request: Request,
  env: Env,
  origin: string | null,
  pathname: string,
  method: string,
): Promise<Response | null> {
  if (pathname !== "/blog" && !pathname.startsWith("/blog/")) return null;
  if (method !== "GET") return json({ error: "method_not_allowed" }, 405, origin);
  const seg = pathname.split("/").filter(Boolean);
  const url = new URL(request.url);

  // GET /blog/rss.xml (public RSS 2.0 feed — strictly public posts, never card-only casual rounds)
  if (seg.length === 2 && seg[1] === "rss.xml") {
    const feedUrl = `${url.origin}/blog/rss.xml`;
    let rows: BlogPostRow[] = [];
    try {
      const res = await env.DB.prepare(
        `SELECT * FROM club_blog_posts
         WHERE COALESCE(visibility, 'public') = 'public'
         ORDER BY published_at DESC, id DESC LIMIT 40`,
      ).all<BlogPostRow>();
      rows = res.results || [];
    } catch (error) {
      if (!isMissingTable(error)) throw error;
    }
    const xml = buildBlogRssXml(rows, feedUrl, DEFAULT_PUBLIC_SITE);
    return new Response(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/rss+xml; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        ...RSS_CACHE,
        ...corsHeaders(origin),
      },
    });
  }

  // GET /blog/posts (guests see public posts; signed-in members also see their own card-only casual round writeups)
  if (seg.length === 2 && seg[1] === "posts") {
    const claims = await requireAuth(request, env);
    const viewerId = claims && isRealMemberId(claims.sub) ? claims.sub : null;
    const rawCat = (url.searchParams.get("category") || "").trim();
    const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : "";
    const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
    const rawLimit = parseInt(url.searchParams.get("limit") || "50", 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 50;
    const rawOffset = parseInt(url.searchParams.get("offset") || "0", 10);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const visClause = viewerId
      ? `(COALESCE(visibility, 'public') = 'public' OR EXISTS (
           SELECT 1 FROM casual_rounds r
           LEFT JOIN casual_results cr ON cr.casual_round_id = r.id
           WHERE r.round_code = club_blog_posts.round_code COLLATE NOCASE
             AND (cr.member_id = ? OR r.created_by = ?)
         ))`
      : "COALESCE(visibility, 'public') = 'public'";
    const visBinds: unknown[] = viewerId ? [viewerId, viewerId] : [];
    const where: string[] = [visClause];
    const binds: unknown[] = [...visBinds];
    if (category) {
      where.push("category = ?");
      binds.push(category);
    }
    const rawEventId = url.searchParams.get("event_id");
    if (rawEventId != null && rawEventId.trim() !== "") {
      const eventId = asInt(rawEventId);
      if (eventId != null && eventId > 0) {
        where.push("event_id = ?");
        binds.push(eventId);
      } else {
        where.push("1 = 0");
      }
    }
    if (q) {
      const like = `%${q.toLowerCase()}%`;
      where.push("(lower(headline) LIKE ? OR lower(dek) LIKE ? OR lower(body) LIKE ?)");
      binds.push(like, like, like);
    }
    const cacheHeaders = viewerId ? PRIVATE_CACHE : PUBLIC_CACHE;

    try {
      const [rows, countRows] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM club_blog_posts WHERE ${where.join(" AND ")} ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`,
        ).bind(...binds, limit, offset).all<BlogPostRow>(),
        env.DB.prepare(
          `SELECT category, COUNT(*) AS cnt FROM club_blog_posts WHERE ${visClause} GROUP BY category`,
        ).bind(...visBinds).all<{ category: string; cnt: number }>(),
      ]);
      const counts: Record<string, number> = { all: 0 };
      for (const c of countRows.results || []) {
        counts[c.category] = Number(c.cnt) || 0;
        counts.all = (counts.all || 0) + (Number(c.cnt) || 0);
      }
      return json({
        posts: (rows.results || []).map((row) => serializePost(row, false)),
        counts,
      }, 200, origin, cacheHeaders);
    } catch (error) {
      if (isMissingTable(error)) return json({ posts: [], counts: { all: 0 } }, 200, origin, cacheHeaders);
      throw error;
    }
  }

  // GET /blog/posts/:slug
  if (seg.length === 3 && seg[1] === "posts") {
    const slug = decodeURIComponent(seg[2] || "").slice(0, 80);
    if (!slug) return json({ error: "not_found" }, 404, origin);
    try {
      const row = await env.DB.prepare("SELECT * FROM club_blog_posts WHERE slug = ?").bind(slug).first<BlogPostRow>();
      if (!row) return json({ error: "not_found" }, 404, origin);
      const isPrivate = row.visibility === "card";
      if (isPrivate) {
        const claims = await requireAuth(request, env);
        const viewerId = claims && isRealMemberId(claims.sub) ? claims.sub : null;
        if (!viewerId || !row.round_code) return json({ error: "not_found" }, 404, origin, PRIVATE_CACHE);
        const access = await env.DB.prepare(
          `SELECT 1 AS ok FROM casual_rounds r
           LEFT JOIN casual_results cr ON cr.casual_round_id = r.id
           WHERE r.round_code = ? COLLATE NOCASE AND (cr.member_id = ? OR r.created_by = ?)
           LIMIT 1`,
        ).bind(row.round_code, viewerId, viewerId).first<{ ok: number }>();
        if (!access) return json({ error: "not_found" }, 404, origin, PRIVATE_CACHE);
      }
      return json({ post: serializePost(row, true) }, 200, origin, isPrivate ? PRIVATE_CACHE : PUBLIC_CACHE);
    } catch (error) {
      if (isMissingTable(error)) return json({ error: "not_found" }, 404, origin);
      throw error;
    }
  }

  // GET /blog/mentions (authenticated member's recent blog writeups mentioning them)
  if (seg.length === 2 && seg[1] === "mentions") {
    const claims = await requireAuth(request, env);
    if (!claims || !isRealMemberId(claims.sub)) return json({ error: "unauthorized" }, 401, origin);
    const member = await getMember(env.ROSTER, claims.sub);
    if (!member || member.held) return json({ error: "unauthorized" }, 401, origin);
    const rawLimit = parseInt(url.searchParams.get("limit") || "5", 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, rawLimit)) : 5;
    try {
      const [rows, eventIdsRaw, casualCodesRaw] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM club_blog_posts
           WHERE COALESCE(visibility, 'public') = 'public'
              OR EXISTS (
                SELECT 1 FROM casual_rounds r
                LEFT JOIN casual_results cr ON cr.casual_round_id = r.id
                WHERE r.round_code = club_blog_posts.round_code COLLATE NOCASE
                  AND (cr.member_id = ? OR r.created_by = ?)
              )
           ORDER BY published_at DESC, id DESC LIMIT 120`,
        ).bind(member.memberId, member.memberId).all<BlogPostRow>(),
        env.DB.prepare(
          "SELECT DISTINCT event_id FROM results WHERE member_id = ?",
        ).bind(member.memberId).all<{ event_id: number }>(),
        env.DB.prepare(
          `SELECT DISTINCT r.round_code FROM casual_rounds r
           LEFT JOIN casual_results cr ON cr.casual_round_id = r.id
           WHERE cr.member_id = ? OR r.created_by = ?`,
        ).bind(member.memberId, member.memberId).all<{ round_code: string }>(),
      ]);
      const myEvents = new Set((eventIdsRaw.results || []).map((r) => Number(r.event_id)));
      const myCasual = new Set((casualCodesRaw.results || []).map((r) => String(r.round_code || "").toUpperCase()));
      const normName = normalizePersonName(member.name);
      const posts = (rows.results || []).filter((row) => {
        if (row.event_id != null && myEvents.has(Number(row.event_id))) return true;
        if (row.round_code && myCasual.has(String(row.round_code).toUpperCase())) return true;
        if (normName && normName.length >= 4) {
          const hay = normalizePersonName(`${row.headline} ${row.dek} ${row.body}`);
          if (hay.includes(normName)) return true;
        }
        return false;
      }).slice(0, limit).map((row) => serializePost(row, false));
      return json({ posts }, 200, origin, PRIVATE_CACHE);
    } catch (error) {
      if (isMissingTable(error)) return json({ posts: [] }, 200, origin, PRIVATE_CACHE);
      throw error;
    }
  }

  // GET /blog/spotlights (public standouts derived strictly from finalized club results)
  if (seg.length === 2 && seg[1] === "spotlights") {
    const spotlights = await listPublicSpotlights(env);
    return json({ spotlights }, 200, origin, PUBLIC_CACHE);
  }

  // GET /blog/scouting (authenticated directory — no email/phone/PIN/wallet)
  if (seg.length === 2 && seg[1] === "scouting") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    const members = await listRosterScoutingDirectory(env);
    return json({ members, attribution: PDGA_ATTRIBUTION }, 200, origin, PRIVATE_CACHE);
  }

  // GET /blog/scouting/me or GET /blog/scouting/:memberId
  if (seg.length === 3 && seg[1] === "scouting") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    const targetId = seg[2] === "me" ? claims.sub : decodeURIComponent(seg[2] || "").slice(0, 80);
    const target = await getMember(env.ROSTER, targetId);
    if (!target || target.held) return json({ error: "not_found" }, 404, origin);
    const refresh = url.searchParams.get("refresh") === "1";
    if (refresh && await kvRateLimited(env, `blog-scout-refresh:${claims.sub}`, 6, 3600)) {
      return json({ error: "rate_limited" }, 429, origin);
    }
    const report = await getOrGenerateMemberScouting(env, target, { force: refresh });
    return json({ report }, 200, origin, PRIVATE_CACHE);
  }

  return json({ error: "not_found" }, 404, origin);
}

export async function handleAdminBlogRoute(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
): Promise<Response | null> {
  if (seg[0] !== "admin" || seg[1] !== "blog") return null;
  if (method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  const url = new URL(request.url);

  // POST /admin/blog/backfill?batch=5&force=0 (or ?event_id=<id> for targeted single-event recap)
  if (seg.length === 3 && seg[2] === "backfill") {
    const force = url.searchParams.get("force") === "1" || url.searchParams.get("force") === "true";
    const rawEventId = url.searchParams.get("event_id");
    if (rawEventId != null && rawEventId.trim() !== "") {
      const eventId = asInt(rawEventId);
      if (eventId == null || eventId <= 0) return json({ error: "invalid_event_id" }, 400, origin);
      const res = await generateEventBlogPost(env, eventId, { force, useAi: true });
      if (res.status === "missing") {
        return json({ error: "event_not_final", generated: 0, skipped: 0, remaining: 0, total: 0, slug: null, slugs: [] }, 404, origin);
      }
      return json({
        generated: res.status === "generated" ? 1 : 0,
        skipped: res.status === "skipped" ? 1 : 0,
        remaining: 0,
        total: 1,
        slug: res.slug ?? null,
        slugs: res.slug && res.status === "generated" ? [res.slug] : [],
      }, 200, origin);
    }
    const batch = asInt(url.searchParams.get("batch")) ?? DEFAULT_BACKFILL_BATCH;
    const result = await backfillMissingBlogPosts(env, { batch, force, useAi: true });
    return json(result, 200, origin);
  }

  // POST /admin/blog/scouting/backfill?batch=4
  if (seg.length === 4 && seg[2] === "scouting" && seg[3] === "backfill") {
    const batch = Math.max(1, Math.min(MAX_SCOUTING_BATCH, asInt(url.searchParams.get("batch")) ?? DEFAULT_SCOUTING_BATCH));
    const force = url.searchParams.get("force") === "1" || url.searchParams.get("force") === "true";
    const membersRaw = env.ROSTER && typeof (env.ROSTER as { list?: unknown }).list === "function"
      ? await listMembers(env.ROSTER as Parameters<typeof listMembers>[0]).catch(() => [])
      : [];
    const active = membersRaw.filter((m) => !m.held && !m.guest);
    const cacheRows = await env.DB.prepare("SELECT member_id, fetched_at, uses_pdga FROM club_member_scouting_cache")
      .all<{ member_id: string; fetched_at: number; uses_pdga: number }>().catch(() => ({ results: [] }));
    const now = Date.now();
    const freshIds = new Set(
      (cacheRows.results || [])
        .filter((r) => now - Number(r.fetched_at) < (r.uses_pdga ? PDGA_PLAYER_CACHE_MAX_MS : SCOUTING_NO_PDGA_TTL_MS))
        .map((r) => r.member_id),
    );
    const queue = force ? active : active.filter((m) => !freshIds.has(m.memberId));
    const chunk = queue.slice(0, batch);
    let generated = 0;
    let skipped = 0;
    for (const m of chunk) {
      try {
        await getOrGenerateMemberScouting(env, m, { force, useAi: true });
        generated += 1;
      } catch {
        skipped += 1;
      }
    }
    return json({
      generated,
      skipped,
      remaining: Math.max(0, queue.length - chunk.length),
      total: active.length,
    }, 200, origin);
  }

  return json({ error: "not_found" }, 404, origin);
}
