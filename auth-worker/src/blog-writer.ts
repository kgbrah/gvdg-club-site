// Pure sports-reporter article & member coaching prompt/fallback generators (no D1 or fetch).
import type { ChatMessage } from "./assistant.js";
import type { PdgaStats } from "./pdga-types.js";
import type { PlayTotals } from "./play-stats.js";

export type BlogCategory = "tournament" | "league_round" | "ryder_cup" | "league_recap" | "casual_round";

export interface BlogHighlight {
  label: string;
  value: string;
}

export interface GeneratedArticle {
  headline: string;
  dek: string;
  body: string;
}

export interface CoachingRecommendation {
  title: string;
  action: string;
  metric: string;
}

export interface GeneratedScouting {
  headline: string;
  writeup: string;
  recommendations: CoachingRecommendation[];
}

export interface EventBlogInput {
  event: {
    id: number;
    name: string;
    date: string;
    type?: string | null;
    format?: string | null;
    playFormat?: string | null;
    courseName?: string | null;
    layoutName?: string | null;
    leagueId?: number | null;
    leagueName?: string | null;
    notes?: string | null;
  };
  results: Array<{
    name: string;
    division?: string | null;
    place?: number | null;
    total?: number | null;
    to_par?: number | null;
    rating?: number | null;
    match_result?: string | null;
  }>;
  ctps?: Array<{ hole?: number | null; division?: string | null; prize?: string | null; winner_name?: string | null }>;
  acePot?: { total_cents?: number | null; status?: string | null; winner_name?: string | null } | null;
  leagueLeaders?: Array<{ name: string; wins?: number; events?: number; total_to_par?: number }>;
}

export interface LeagueBlogInput {
  league: {
    id: number;
    name: string;
    season?: string | null;
    format?: string | null;
    description?: string | null;
  };
  events: Array<{ id: number; name: string; date: string; winner?: string | null; winningScore?: string | null }>;
  standings: Array<{
    name: string;
    events?: number;
    wins?: number;
    podiums?: number;
    total_to_par?: number;
    points?: number;
    current_place?: number;
  }>;
  teamStandings?: Array<{ team: string; wins?: number; losses?: number; ties?: number; points?: number }>;
}

export interface CasualBlogInput {
  round: {
    code: string;
    date: string;
    courseName?: string | null;
    layoutName?: string | null;
    groupFormat?: string | null;
    scoringStyle?: string | null;
    holeCount?: number | null;
  };
  results: Array<{
    name: string;
    member_id?: string | null;
    place?: number | null;
    total?: number | null;
    to_par?: number | null;
    match_result?: string | null;
    breakdown?: {
      aces?: number;
      eagles?: number;
      birdies?: number;
      pars?: number;
      bogeys?: number;
      doubles_plus?: number;
    } | null;
  }>;
}

export interface MemberClubProfile {
  memberId: string;
  name: string;
  pdgaNo: string | null;
  eventCount: number;
  wins: number;
  podiums: number;
  avgToPar: number | null;
  bestToPar: number | null;
  casualCount: number;
  clubRating: number | null;
  recentEvents: Array<{ name: string; date: string; place: number | null; total: number | null; toPar: number | null; courseName: string | null }>;
  leagues: Array<{ name: string; events: number; wins: number }>;
  courses: Array<{ courseName: string; rounds: number; avgToPar: number | null; bestToPar: number | null }>;
  play: PlayTotals;
}

export interface MemberScoutingInput {
  club: MemberClubProfile;
  pdga: PdgaStats | null;
}

export function classifyEventCategory(event: EventBlogInput["event"]): BlogCategory {
  if (event.leagueId === 4 || /ryder\s*cup/i.test(event.name) || /ryder\s*cup/i.test(event.leagueName || "")) {
    return "ryder_cup";
  }
  if (String(event.type || "").toLowerCase() === "tournament") return "tournament";
  return "league_round";
}

export function cleanDisplayEventName(raw: string, leagueName?: string | null): string {
  const title = String(raw || "Club Event").trim();
  const league = String(leagueName || "").trim();
  if (!league) return title;
  const escaped = league.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = title.replace(new RegExp(`^${escaped}\\s*[-–—:]\\s*`, "i"), "").trim();
  return stripped || title;
}

export function formatToPar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(Number(value))) return "";
  const n = Math.round(Number(value));
  return n === 0 ? "E" : n > 0 ? `+${n}` : String(n);
}

function money(cents: number | null | undefined): string {
  const n = Number(cents) || 0;
  return `$${(n / 100).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: n % 100 ? 2 : 0 })}`;
}

export function parseMatchSummary(raw: string | null | undefined): { status?: string; winner?: string; margin?: string; holes?: number } | null {
  if (!raw) return null;
  try {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    return obj && typeof obj === "object" ? (obj as { status?: string; winner?: string; margin?: string; holes?: number }) : null;
  } catch {
    return null;
  }
}

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function sanitizeText(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

export function parseArticleJson(raw: string): GeneratedArticle | null {
  const parsed = extractJsonObject(raw);
  if (!parsed) return null;
  const headline = sanitizeText(parsed.headline, 140);
  const dek = sanitizeText(parsed.dek, 240);
  const body = sanitizeText(parsed.body, 4000);
  if (headline.length < 6 || dek.length < 10 || body.length < 60) return null;
  return { headline, dek, body };
}

export function parseScoutingJson(raw: string): GeneratedScouting | null {
  const parsed = extractJsonObject(raw);
  if (!parsed) return null;
  const headline = sanitizeText(parsed.headline, 140);
  const writeup = sanitizeText(parsed.writeup, 2000);
  const recsRaw = Array.isArray(parsed.recommendations) ? parsed.recommendations : [];
  const recommendations: CoachingRecommendation[] = [];
  for (const item of recsRaw.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const title = sanitizeText(obj.title, 80);
    const action = sanitizeText(obj.action, 320);
    const metric = sanitizeText(obj.metric, 80);
    if (title && action) recommendations.push({ title, action, metric });
  }
  if (headline.length < 6 || writeup.length < 40 || recommendations.length < 2) return null;
  return { headline, writeup, recommendations };
}

function sortedResults<T extends EventBlogInput["results"][number]>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const pa = Number.isFinite(Number(a.place)) && Number(a.place) > 0 ? Number(a.place) : Infinity;
    const pb = Number.isFinite(Number(b.place)) && Number(b.place) > 0 ? Number(b.place) : Infinity;
    if (pa !== pb) return pa - pb;
    const ta = Number.isFinite(Number(a.total)) ? Number(a.total) : Infinity;
    const tb = Number.isFinite(Number(b.total)) ? Number(b.total) : Infinity;
    if (ta !== tb) return ta - tb;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

function describeResultScore(row: EventBlogInput["results"][number]): string {
  const match = parseMatchSummary(row.match_result);
  if (match?.status) return String(match.status);
  const hasTotal = row.total != null && Number.isFinite(Number(row.total));
  const hasToPar = row.to_par != null && Number.isFinite(Number(row.to_par));
  if (hasTotal && hasToPar) return `${Number(row.total)} (${formatToPar(row.to_par)})`;
  if (hasToPar) return formatToPar(row.to_par);
  if (hasTotal) return String(Number(row.total));
  return "";
}

export function buildEventHighlights(input: EventBlogInput): BlogHighlight[] {
  const sorted = sortedResults(input.results);
  const out: BlogHighlight[] = [];
  if (sorted.length) {
    const winner = sorted[0]!;
    out.push({ label: "Winner", value: winner.name });
    const score = describeResultScore(winner);
    if (score) out.push({ label: input.event.format === "matchplay" ? "Result" : "Winning Score", value: score });
    if (sorted.length > 1) out.push({ label: "Field", value: `${sorted.length} players` });
  }
  if (input.event.courseName) {
    out.push({
      label: "Course",
      value: input.event.layoutName ? `${input.event.courseName} (${input.event.layoutName})` : input.event.courseName,
    });
  }
  const ctpWin = (input.ctps || []).find((c) => String(c.winner_name || "").trim());
  if (ctpWin?.winner_name) {
    out.push({ label: ctpWin.hole ? `Hole ${ctpWin.hole} CTP` : "CTP", value: ctpWin.winner_name.trim() });
  }
  if (input.acePot && (Number(input.acePot.total_cents) || 0) > 0) {
    const amt = money(input.acePot.total_cents);
    out.push({
      label: "Ace Pot",
      value: input.acePot.status === "paid_out" && input.acePot.winner_name
        ? `${amt} to ${input.acePot.winner_name}`
        : amt,
    });
  }
  return out.slice(0, 5);
}

export function buildEventBlogPrompt(input: EventBlogInput): ChatMessage[] {
  const sorted = sortedResults(input.results);
  const facts = {
    category: classifyEventCategory(input.event),
    event: {
      name: cleanDisplayEventName(input.event.name, input.event.leagueName),
      rawName: input.event.name,
      date: input.event.date,
      league: input.event.leagueName || null,
      course: input.event.courseName || null,
      layout: input.event.layoutName || null,
      format: input.event.format || "stroke",
      playFormat: input.event.playFormat || null,
    },
    fieldSize: sorted.length,
    results: sorted.slice(0, 12).map((r) => ({
      place: r.place ?? null,
      name: r.name,
      division: r.division || null,
      score: describeResultScore(r) || null,
      total: r.total ?? null,
      toPar: r.to_par ?? null,
      matchStatus: parseMatchSummary(r.match_result)?.status || null,
    })),
    ctps: (input.ctps || []).filter((c) => c.winner_name).map((c) => ({
      hole: c.hole ?? null,
      winner: c.winner_name,
      prize: c.prize || null,
    })),
    acePot: input.acePot && (Number(input.acePot.total_cents) || 0) > 0
      ? { amount: money(input.acePot.total_cents), status: input.acePot.status || "active", winner: input.acePot.winner_name || null }
      : null,
    leagueLeaders: (input.leagueLeaders || []).slice(0, 4),
  };
  return [
    {
      role: "system",
      content: [
        "You are the beat sports reporter for the Greenville Disc Golf Club (GVDG) in Greenville, North Carolina.",
        "Write crisp, lively AP-style sports-desk recaps covering local disc golf tournaments, Sunday Baggers league rounds, and Ryder Cup matchplay clashes.",
        "STRICT ACCURACY: Use ONLY facts explicitly present in the JSON payload. NEVER invent weather, hole numbers, shots, quotes, putts, scores, margins, or players not in the JSON.",
        "Write in past tense as if filing the story on the evening of the event date.",
        "Respond with STRICT JSON only (no markdown fences, no commentary): {\"headline\": string, \"dek\": string, \"body\": string}.",
        "headline: punchy sports headline (<= 95 chars). dek: one-sentence subhead (<= 160 chars). body: 2-3 short paragraphs separated by \\n\\n (130-230 words total). No emojis.",
      ].join(" "),
    },
    { role: "user", content: JSON.stringify(facts) },
  ];
}

export function fallbackEventArticle(input: EventBlogInput): GeneratedArticle {
  const category = classifyEventCategory(input.event);
  const title = cleanDisplayEventName(input.event.name, input.event.leagueName);
  const course = input.event.courseName || "Greenville";
  const sorted = sortedResults(input.results);
  const winner = sorted[0];
  const runnerUp = sorted[1];

  if (!winner) {
    return {
      headline: `${title} Enters the Club Books`,
      dek: `Action wrapped on ${input.event.date} at ${course} for ${input.event.leagueName || "Greenville Disc Golf Club"}.`,
      body: `The Greenville Disc Golf Club wrapped ${title} on ${input.event.date}${input.event.courseName ? ` at ${input.event.courseName}` : ""}.\n\nOfficial scores and leaderboard snapshots are archived on the club events page as part of the ${input.event.date.slice(0, 4)} season record.`,
    };
  }

  const winScore = describeResultScore(winner);
  const isRyder = category === "ryder_cup" || input.event.format === "matchplay";

  if (isRyder) {
    const scoreNote = winScore ? ` (${winScore})` : "";
    const vsLine = runnerUp ? ` against ${runnerUp.name}` : "";
    return {
      headline: `${winner.name} Takes ${title}`,
      dek: `Ryder Cup matchplay action wrapped on ${input.event.date} with ${winner.name} finishing on top${scoreNote}.`,
      body: [
        `${winner.name} claimed the edge in ${title} on ${input.event.date}${input.event.courseName ? ` at ${input.event.courseName}` : ""}${vsLine}${scoreNote ? `, closing out the match${scoreNote}` : ""}.`,
        sorted.length > 1
          ? `The finalized match card featured ${sorted.map((r) => `${r.name}${describeResultScore(r) ? ` (${describeResultScore(r)})` : ""}`).slice(0, 6).join(", ")}, adding another chapter to GVDG's 2026 Ryder Cup slate.`
          : `The result is locked in the club's 2026 Ryder Cup ledger.`,
      ].join("\n\n"),
    };
  }

  const margin = winner.total != null && runnerUp?.total != null ? Number(runnerUp.total) - Number(winner.total) : null;
  const marginText = margin === 0
    ? "in a dead heat atop the board"
    : margin != null && margin > 0
      ? `by ${margin} stroke${margin === 1 ? "" : "s"} over ${runnerUp!.name}`
      : runnerUp ? `ahead of runner-up ${runnerUp.name}` : "";
  const podium = sorted.slice(0, 3)
    .map((r, i) => `${i === 0 ? "1st" : i === 1 ? "2nd" : "3rd"} ${r.name}${describeResultScore(r) ? ` (${describeResultScore(r)})` : ""}`)
    .join(", ");
  const extras: string[] = [];
  const ctpWinners = (input.ctps || []).filter((c) => c.winner_name);
  if (ctpWinners.length) {
    extras.push(`Closest-to-pin honors went to ${ctpWinners.map((c) => `${c.winner_name}${c.hole ? ` on Hole ${c.hole}` : ""}`).join(" and ")}.`);
  }
  if (input.acePot && (Number(input.acePot.total_cents) || 0) > 0) {
    const amt = money(input.acePot.total_cents);
    extras.push(input.acePot.status === "paid_out" && input.acePot.winner_name
      ? `${input.acePot.winner_name} cashed the ${amt} ace pot.`
      : `The ace pot stood at ${amt}.`);
  }

  const headlineScore = winner.to_par != null ? ` at ${formatToPar(winner.to_par)}` : "";
  const paragraphs = [
    `${winner.name} paced a ${sorted.length}-player field at ${title} on ${input.event.date}${input.event.courseName ? ` at ${input.event.courseName}` : ""}${winScore ? `, posting ${winScore}` : ""}${marginText ? ` to finish ${marginText}` : ""}.`,
    sorted.length >= 2 ? `The top of the leaderboard settled with ${podium}.` : "",
    extras.join(" "),
    `Full event records remain available on the Greenville Disc Golf Club results archive.`,
  ].filter(Boolean);

  return {
    headline: `${winner.name} Tops ${title}${headlineScore}`.slice(0, 110),
    dek: `${winner.name} outpaced ${sorted.length} player${sorted.length === 1 ? "" : "s"}${input.event.courseName ? ` at ${input.event.courseName}` : ""}${winScore ? ` with a ${winScore}` : ""} on ${input.event.date}.`,
    body: paragraphs.join("\n\n"),
  };
}

export function buildLeagueHighlights(input: LeagueBlogInput): BlogHighlight[] {
  const out: BlogHighlight[] = [];
  if (input.events.length) out.push({ label: "Rounds", value: String(input.events.length) });
  if (input.standings.length) {
    const leader = input.standings[0]!;
    out.push({ label: "Leader", value: leader.name });
    if (leader.wins != null && leader.wins > 0) out.push({ label: "Wins", value: String(leader.wins) });
    if (leader.total_to_par != null && Number.isFinite(Number(leader.total_to_par))) {
      out.push({ label: "Total to Par", value: formatToPar(leader.total_to_par) });
    }
    out.push({ label: "Players", value: String(input.standings.length) });
  }
  return out.slice(0, 5);
}

export function buildLeagueBlogPrompt(input: LeagueBlogInput): ChatMessage[] {
  const dates = input.events.map((e) => e.date).filter(Boolean).sort();
  const facts = {
    league: input.league.name,
    season: input.league.season || "2026",
    format: input.league.format || "stroke",
    roundsCount: input.events.length,
    dateRange: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
    recentWinners: input.events.slice(0, 10).map((e) => ({ name: e.name, date: e.date, winner: e.winner || null, score: e.winningScore || null })),
    topStandings: input.standings.slice(0, 8),
    teamStandings: (input.teamStandings || []).slice(0, 4),
  };
  return [
    {
      role: "system",
      content: [
        "You are the beat sports reporter for the Greenville Disc Golf Club (GVDG) in Greenville, NC.",
        "Write a crisp AP-style season recap article summarizing the league's standings, top contenders, win totals, and arc across the recorded rounds.",
        "STRICT ACCURACY: Use ONLY facts explicitly in the JSON. NEVER invent players, scores, holes, quotes, or weather.",
        "Respond with STRICT JSON only: {\"headline\": string, \"dek\": string, \"body\": string}.",
        "headline <= 95 chars, dek <= 160 chars, body: 3 short paragraphs separated by \\n\\n (180-280 words). No emojis.",
      ].join(" "),
    },
    { role: "user", content: JSON.stringify(facts) },
  ];
}

export function fallbackLeagueArticle(input: LeagueBlogInput): GeneratedArticle {
  const season = input.league.season || "2026";
  const top = input.standings.slice(0, 3);
  const leader = top[0];
  const topLine = top.length
    ? top.map((row, idx) => `${idx + 1}. ${row.name} (${row.wins ?? 0} win${row.wins === 1 ? "" : "s"}, ${row.events ?? 0} rd${row.events === 1 ? "" : "s"}${row.total_to_par != null ? `, ${formatToPar(row.total_to_par)}` : ""})`).join("; ")
    : "Standings continue to update as rounds finalize";
  const teamLine = (input.teamStandings || []).length
    ? ` Team standings feature ${input.teamStandings!.map((t) => `${t.team} (${t.points ?? t.wins ?? 0})`).join(" vs. ")}.`
    : "";
  return {
    headline: `${season} ${input.league.name} Season Ledger${leader ? `: ${leader.name} Leads` : ""}`.slice(0, 110),
    dek: `A recap across ${input.events.length} recorded ${input.league.name} round${input.events.length === 1 ? "" : "s"} in the ${season} GVDG campaign.`,
    body: [
      `Across ${input.events.length} recorded round${input.events.length === 1 ? "" : "s"}, the ${season} ${input.league.name} series has produced consistent local competition for Greenville Disc Golf Club players.${teamLine}`,
      top.length ? `At the top of the table: ${topLine}.` : topLine + ".",
      `Every round result and standings snapshot is tracked inside the GVDG events archive.`,
    ].join("\n\n"),
  };
}

export function buildCasualHighlights(input: CasualBlogInput): BlogHighlight[] {
  const sorted = sortedResults(input.results);
  const out: BlogHighlight[] = [];
  if (sorted.length === 1) {
    const solo = sorted[0]!;
    out.push({ label: "Player", value: solo.name });
    const score = describeResultScore(solo);
    if (score) out.push({ label: "Score", value: score });
    out.push({ label: "Card", value: "Solo round" });
  } else if (sorted.length > 1) {
    const winner = sorted[0]!;
    out.push({ label: "Low Round", value: winner.name });
    const score = describeResultScore(winner);
    if (score) out.push({ label: input.round.scoringStyle === "matchplay" ? "Result" : "Score", value: score });
    out.push({ label: "Card", value: `${sorted.length} players` });
  }
  if (input.round.courseName) {
    out.push({
      label: "Course",
      value: input.round.layoutName ? `${input.round.courseName} (${input.round.layoutName})` : input.round.courseName,
    });
  }
  const aces = input.results.reduce((sum, r) => sum + (Number(r.breakdown?.aces) || 0), 0);
  const birdies = input.results.reduce((sum, r) => sum + (Number(r.breakdown?.birdies) || 0), 0);
  if (aces > 0) out.push({ label: aces === 1 ? "Ace" : "Aces", value: String(aces) });
  else if (birdies > 0) out.push({ label: "Card Birdies", value: String(birdies) });
  return out.slice(0, 5);
}

export function buildCasualBlogPrompt(input: CasualBlogInput): ChatMessage[] {
  const sorted = sortedResults(input.results);
  const facts = {
    category: "casual_round",
    round: {
      date: input.round.date,
      course: input.round.courseName || "local course",
      layout: input.round.layoutName || null,
      format: input.round.groupFormat || "singles",
      style: input.round.scoringStyle || "stroke",
      holes: input.round.holeCount ?? null,
    },
    cardSize: sorted.length,
    players: sorted.slice(0, 8).map((r) => ({
      place: r.place ?? null,
      name: r.name,
      score: describeResultScore(r) || null,
      total: r.total ?? null,
      toPar: r.to_par ?? null,
      matchStatus: parseMatchSummary(r.match_result)?.status || null,
      aces: Number(r.breakdown?.aces) || 0,
      eagles: Number(r.breakdown?.eagles) || 0,
      birdies: Number(r.breakdown?.birdies) || 0,
      pars: Number(r.breakdown?.pars) || 0,
      bogeys: Number(r.breakdown?.bogeys) || 0,
      doublesPlus: Number(r.breakdown?.doubles_plus) || 0,
    })),
  };
  return [
    {
      role: "system",
      content: [
        "You are the friendly beat sports reporter for the Greenville Disc Golf Club (GVDG) in Greenville, North Carolina.",
        "Write an upbeat, crisp AP-style mini-recap of a casual round completed in the club scoring app.",
        "Mention the players on the card by name using the real scores and birdie/ace highlights provided.",
        "STRICT ACCURACY: Use ONLY facts explicitly present in the JSON payload. NEVER invent weather, hole numbers, shots, discs, quotes, putts, scores, margins, or players not in the JSON.",
        "Write in past tense as if posting a quick clubhouse recap after the round.",
        "Respond with STRICT JSON only (no markdown fences, no commentary): {\"headline\": string, \"dek\": string, \"body\": string}.",
        "headline: punchy sports headline (<= 90 chars). dek: one-sentence subhead (<= 150 chars). body: 2 short paragraphs separated by \\n\\n (100-170 words total). No emojis.",
      ].join(" "),
    },
    { role: "user", content: JSON.stringify(facts) },
  ];
}

export function fallbackCasualArticle(input: CasualBlogInput): GeneratedArticle {
  const course = input.round.courseName || "Greenville";
  const layoutNote = input.round.layoutName ? ` (${input.round.layoutName})` : "";
  const sorted = sortedResults(input.results);
  const leader = sorted[0];

  if (!leader) {
    return {
      headline: `Casual Round Completed at ${course}`.slice(0, 110),
      dek: `A casual round wrapped on ${input.round.date} at ${course}${layoutNote}.`,
      body: `A casual card wrapped up on ${input.round.date} at ${course}${layoutNote}.\n\nScores are saved in the Greenville Disc Golf Club round archive.`,
    };
  }

  const leaderScore = describeResultScore(leader);
  const totalBirdies = input.results.reduce((sum, r) => sum + (Number(r.breakdown?.birdies) || 0), 0);
  const totalAces = input.results.reduce((sum, r) => sum + (Number(r.breakdown?.aces) || 0), 0);
  const highlights: string[] = [];
  if (totalAces > 0) highlights.push(`${totalAces} ace${totalAces === 1 ? "" : "s"}`);
  if (totalBirdies > 0) highlights.push(`${totalBirdies} birdie${totalBirdies === 1 ? "" : "s"}`);
  const highlightSentence = highlights.length ? ` The card tallied ${highlights.join(" and ")}.` : "";

  if (sorted.length === 1) {
    const scoreText = leaderScore ? ` with a ${leaderScore}` : "";
    return {
      headline: `${leader.name} Cards ${leaderScore || "Round"} at ${course}`.slice(0, 110),
      dek: `${leader.name} logged a casual solo round at ${course}${layoutNote} on ${input.round.date}.`,
      body: [
        `${leader.name} completed a casual solo round at ${course}${layoutNote} on ${input.round.date}${scoreText}.${highlightSentence}`,
        `The round scorecard is archived in the Greenville Disc Golf Club app.`,
      ].join("\n\n"),
    };
  }

  const runnerUp = sorted[1];
  const margin = leader.total != null && runnerUp?.total != null ? Number(runnerUp.total) - Number(leader.total) : null;
  const finishNote = margin === 0
    ? `tying ${runnerUp!.name} at the top`
    : margin != null && margin > 0
      ? `edging ${runnerUp!.name} by ${margin} stroke${margin === 1 ? "" : "s"}`
      : runnerUp ? `ahead of ${runnerUp.name}` : "";
  const scorecardLine = sorted
    .slice(0, 6)
    .map((r) => `${r.name}${describeResultScore(r) ? ` (${describeResultScore(r)})` : ""}`)
    .join(", ");

  return {
    headline: `${leader.name} Leads Casual Card at ${course}${leader.to_par != null ? ` (${formatToPar(leader.to_par)})` : ""}`.slice(0, 110),
    dek: `${leader.name} paced a ${sorted.length}-player casual round at ${course}${layoutNote} on ${input.round.date}.`,
    body: [
      `${leader.name} topped a ${sorted.length}-player casual card at ${course}${layoutNote} on ${input.round.date}${leaderScore ? `, turning in ${leaderScore}` : ""}${finishNote ? ` and ${finishNote}` : ""}.${highlightSentence}`,
      `Final card: ${scorecardLine}.`,
    ].join("\n\n"),
  };
}

function pct(hit: number, att: number): number | null {
  return att > 0 ? Math.round((hit / att) * 100) : null;
}

function mergePlayTotals(a: PlayTotals, b?: PlayTotals | null): PlayTotals {
  if (!b) return a;
  return {
    holes: a.holes + b.holes,
    aces: a.aces + b.aces,
    eagles: a.eagles + b.eagles,
    birdies: a.birdies + b.birdies,
    pars: a.pars + b.pars,
    bogeys: a.bogeys + b.bogeys,
    doubles_plus: a.doubles_plus + b.doubles_plus,
    birdie_hit: a.birdie_hit + b.birdie_hit,
    par_hit: a.par_hit + b.par_hit,
    fir_hit: a.fir_hit + b.fir_hit,
    fir_att: a.fir_att + b.fir_att,
    c1r_hit: a.c1r_hit + b.c1r_hit,
    c1r_att: a.c1r_att + b.c1r_att,
    c2r_hit: a.c2r_hit + b.c2r_hit,
    c2r_att: a.c2r_att + b.c2r_att,
    parked_hit: a.parked_hit + b.parked_hit,
    parked_att: a.parked_att + b.parked_att,
    scramble_hit: a.scramble_hit + b.scramble_hit,
    scramble_att: a.scramble_att + b.scramble_att,
    c1_putt_hit: a.c1_putt_hit + b.c1_putt_hit,
    c1_putt_att: a.c1_putt_att + b.c1_putt_att,
    c1x_putt_hit: a.c1x_putt_hit + b.c1x_putt_hit,
    c1x_putt_att: a.c1x_putt_att + b.c1x_putt_att,
    shot_eligible_holes: a.shot_eligible_holes + b.shot_eligible_holes,
    shot_count_matched_holes: a.shot_count_matched_holes + b.shot_count_matched_holes,
    shot_verified_holes: a.shot_verified_holes + b.shot_verified_holes,
    shot_incomplete_holes: a.shot_incomplete_holes + b.shot_incomplete_holes,
    c2_putt_hit: a.c2_putt_hit + b.c2_putt_hit,
    c2_putt_att: a.c2_putt_att + b.c2_putt_att,
  };
}

/** Deterministically identify 3-4 highest-leverage score improvement steps from club + PDGA stats. */
export function diagnoseMemberPerformance(input: MemberScoutingInput): CoachingRecommendation[] {
  const { club, pdga } = input;
  const play = mergePlayTotals(club.play, pdga?.play);
  const recs: CoachingRecommendation[] = [];

  const c1xPct = pct(play.c1x_putt_hit, play.c1x_putt_att);
  if (play.c1x_putt_att >= 10 && c1xPct != null && c1xPct < 82) {
    recs.push({
      title: "Tighten C1X Putting",
      metric: `C1X ${c1xPct}% (${play.c1x_putt_hit}/${play.c1x_putt_att})`,
      action: `Your C1X conversion sits at ${c1xPct}%. Log two 20-minute putting sessions a week at 20–30 ft using the Member Practice putting tracker, aiming to climb toward ${Math.min(90, c1xPct + 8)}% to shave 2–3 strokes a round.`,
    });
  }

  const blowupRate = play.holes >= 18 ? pct(play.bogeys + play.doubles_plus, play.holes) : null;
  const doubleRate = play.holes >= 18 ? pct(play.doubles_plus, play.holes) : null;
  if ((doubleRate != null && doubleRate >= 5) || (blowupRate != null && blowupRate >= 22)) {
    recs.push({
      title: "Cut Bogey & Double-Bogey Spikes",
      metric: `${blowupRate ?? 0}% bogey+ (${doubleRate ?? 0}% dbl+)`,
      action: "Protect your scoring floor on tight wooded holes: club down off the tee to hit landing zones, take your clean pitch-out instead of hero recovery lines, and play for par whenever you're off the fairway.",
    });
  }

  const firPct = pct(play.fir_hit, play.fir_att);
  const c1rPct = pct(play.c1r_hit, play.c1r_att);
  if ((play.fir_att >= 10 && firPct != null && firPct < 65) || (play.c1r_att >= 10 && c1rPct != null && c1rPct < 35)) {
    recs.push({
      title: "Dial In Fairway & Approach Accuracy",
      metric: firPct != null ? `FIR ${firPct}%${c1rPct != null ? ` · C1R ${c1rPct}%` : ""}` : `C1R ${c1rPct}%`,
      action: "Prioritize fairway-driver control and repeatable nose-down release angles over max distance. Hitting the landing zone sets up clean upshots and more inside-the-circle birdie looks.",
    });
  }

  const scramblePct = pct(play.scramble_hit, play.scramble_att);
  if (play.scramble_att >= 5 && scramblePct != null && scramblePct < 45) {
    recs.push({
      title: "Sharpen Scrambling Upshots",
      metric: `Scramble ${scramblePct}% (${play.scramble_hit}/${play.scramble_att})`,
      action: "Build a reliable 80–150 ft standstill forehand and backhand upshot inside 20 ft. Converting one extra scramble per nine holes immediately stabilizes tournament scoring.",
    });
  }

  if (pdga?.official_rating != null && pdga?.live_rating != null && pdga.live_rating > pdga.official_rating) {
    recs.push({
      title: "Press Your Upward Momentum",
      metric: `Live est. ${pdga.live_rating} vs ${pdga.official_rating} official`,
      action: "Your recent PDGA Live rounds are trending above your official rating. Lock in your pre-shot routine and enter another sanctioned round or Sunday Baggers event while your swing is dialed in.",
    });
  } else if (pdga?.peak_rating != null && pdga?.official_rating != null && pdga.peak_rating - pdga.official_rating >= 15) {
    recs.push({
      title: "Close the Gap to Peak Form",
      metric: `Official ${pdga.official_rating} · Peak ${pdga.peak_rating}`,
      action: `You've already proven a ${pdga.peak_rating}-rated ceiling. Focus on eliminating big numbers and matching your best club-course game plans to bring your floor back up toward peak form.`,
    });
  }

  if (recs.length < 3 && play.c1x_putt_att < 10 && play.fir_att < 10) {
    recs.push({
      title: "Capture Shot & Putting Baselines",
      metric: `${club.eventCount} club events · ${club.casualCount} casual`,
      action: "Log GPS throw marks during your next casual round in the GVDG Scorer and record a putting session in Member Practice so future scouting reports can pinpoint exact C1X and fairway stroke leaks.",
    });
  }

  if (recs.length < 3 && club.courses.length > 0) {
    const toughest = [...club.courses]
      .filter((c) => c.avgToPar != null)
      .sort((a, b) => (b.avgToPar ?? -99) - (a.avgToPar ?? -99))[0];
    if (toughest) {
      recs.push({
        title: `Game-Plan ${toughest.courseName}`,
        metric: `Avg ${formatToPar(toughest.avgToPar)} (${toughest.rounds} rd${toughest.rounds === 1 ? "" : "s"})`,
        action: `Review the hole maps for ${toughest.courseName} and pick safe par targets on the two tightest tee shots before your next round there.`,
      });
    }
  }

  if (recs.length < 3) {
    recs.push({
      title: "Build Tournament & League Reps",
      metric: club.eventCount > 0 ? `${club.eventCount} club starts` : "Ready for first start",
      action: "Play Sunday Baggers weekly to test pressure putts under handicap scoring and track your progression across rotating West Meadowbrook layouts.",
    });
  }

  if (recs.length < 3) {
    recs.push({
      title: "Standardize Your 20-Foot Routine",
      metric: "Practice target: 100 putts/wk",
      action: "Even without tracked putting stats yet, drilling 20–25 ft putts with a consistent breath and follow-through is the fastest guaranteed stroke-saver for every rating tier.",
    });
  }

  return recs.slice(0, 4);
}

export function buildMemberMetricPills(input: MemberScoutingInput): BlogHighlight[] {
  const { club, pdga } = input;
  const pills: BlogHighlight[] = [];
  if (pdga?.official_rating != null) pills.push({ label: "PDGA Rating", value: String(pdga.official_rating) });
  if (pdga?.live_rating != null) pills.push({ label: "Live Est.", value: String(pdga.live_rating) });
  if (pdga?.peak_rating != null) pills.push({ label: "Peak", value: String(pdga.peak_rating) });
  if (club.clubRating != null) pills.push({ label: "Club Rating", value: String(club.clubRating) });
  pills.push({ label: "Club Events", value: String(club.eventCount) });
  if (club.wins > 0) pills.push({ label: "Wins", value: String(club.wins) });
  if (club.avgToPar != null) pills.push({ label: "Avg to Par", value: formatToPar(club.avgToPar) });
  const c1x = pct(mergePlayTotals(club.play, pdga?.play).c1x_putt_hit, mergePlayTotals(club.play, pdga?.play).c1x_putt_att);
  if (c1x != null) pills.push({ label: "C1X Putt", value: `${c1x}%` });
  return pills.slice(0, 6);
}

export function buildMemberScoutingPrompt(input: MemberScoutingInput, baselineRecs: CoachingRecommendation[]): ChatMessage[] {
  const { club, pdga } = input;
  const play = mergePlayTotals(club.play, pdga?.play);
  const facts = {
    player: club.name,
    hasPdga: Boolean(club.pdgaNo),
    pdga: pdga ? {
      officialRating: pdga.official_rating,
      ratingDate: pdga.rating_date,
      liveRating: pdga.live_rating,
      peakRating: pdga.peak_rating,
      annualStats: (pdga.annual_stats || []).slice(0, 2).map((a) => ({
        year: a.year,
        division: a.divisionCode,
        events: a.events,
        rounds: a.rounds,
        wins: a.wins,
      })),
      recentEvents: (pdga.events || []).slice(0, 5).map((e) => ({ name: e.tournament, date: e.date, division: e.division, place: e.place })),
    } : null,
    club: {
      events: club.eventCount,
      wins: club.wins,
      podiums: club.podiums,
      avgToPar: club.avgToPar,
      bestToPar: club.bestToPar,
      casualRounds: club.casualCount,
      clubRating: club.clubRating,
      recentEvents: club.recentEvents.slice(0, 5),
      leagues: club.leagues.slice(0, 4),
      topCourses: club.courses.slice(0, 4),
    },
    combinedPlayTotals: play.holes > 0 ? {
      holes: play.holes,
      birdiePct: pct(play.birdies, play.holes),
      parPct: pct(play.pars, play.holes),
      bogeyPct: pct(play.bogeys, play.holes),
      doublePlusPct: pct(play.doubles_plus, play.holes),
      firPct: pct(play.fir_hit, play.fir_att),
      c1rPct: pct(play.c1r_hit, play.c1r_att),
      c1xPuttPct: pct(play.c1x_putt_hit, play.c1x_putt_att),
      scramblePct: pct(play.scramble_hit, play.scramble_att),
    } : null,
    baselineRecommendations: baselineRecs,
  };
  return [
    {
      role: "system",
      content: [
        "You are a seasoned disc-golf beat reporter and player-development coach for the Greenville Disc Golf Club (GVDG).",
        "Write an encouraging, specific scouting profile of the member based on their real PDGA and club performance data, followed by 3 concrete recommendations to lower their scores.",
        "STRICT ACCURACY: Use ONLY numbers and events present in the JSON. NEVER invent ratings, tournaments, holes, or statistics.",
        "Respond with STRICT JSON only: {\"headline\": string, \"writeup\": string, \"recommendations\": [{\"title\": string, \"action\": string, \"metric\": string}]}.",
        "headline <= 85 chars. writeup: 1-2 tight paragraphs separated by \\n\\n (80-130 words). recommendations: 3-4 actionable items grounded in the data. No emojis.",
      ].join(" "),
    },
    { role: "user", content: JSON.stringify(facts) },
  ];
}

export function fallbackMemberScouting(input: MemberScoutingInput): GeneratedScouting {
  const { club, pdga } = input;
  const parts: string[] = [];
  if (pdga?.official_rating != null) {
    parts.push(`${club.name} carries a ${pdga.official_rating} official PDGA rating${pdga.live_rating != null ? ` (live estimate ${pdga.live_rating})` : ""}${pdga.peak_rating != null ? ` with a ${pdga.peak_rating} peak` : ""}.`);
  } else {
    parts.push(`${club.name} is building a club competitive resume with the Greenville Disc Golf Club.`);
  }
  if (club.eventCount > 0) {
    parts.push(`Across ${club.eventCount} recorded club event${club.eventCount === 1 ? "" : "s"}, they have posted ${club.wins} win${club.wins === 1 ? "" : "s"} and ${club.podiums} podium finish${club.podiums === 1 ? "" : "es"}${club.avgToPar != null ? `, averaging ${formatToPar(club.avgToPar)}` : ""}.`);
  } else if (club.casualCount > 0) {
    parts.push(`They have ${club.casualCount} recorded casual round${club.casualCount === 1 ? "" : "s"} on the club tracker and are poised to carry that momentum into weekly league play.`);
  } else {
    parts.push("Once club event scores or casual rounds are logged, this scouting profile will automatically sharpen around their scoring trends.");
  }
  return {
    headline: pdga?.official_rating != null
      ? `${club.name}: ${pdga.official_rating}-Rated Scouting Report`
      : `${club.name}: GVDG Scouting Report`,
    writeup: parts.join(" "),
    recommendations: diagnoseMemberPerformance(input),
  };
}
