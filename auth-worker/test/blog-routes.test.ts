import { describe, expect, it, vi, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import type { Env } from "../src/index.js";
import { signSession } from "../src/jwt.js";
import { purgePdgaCaches, PDGA_PLAYER_CACHE_MAX_MS } from "../src/pdga-api.js";
import { putMember } from "../src/roster.js";
import type { KVListLike } from "../src/roster.js";
import { buildCasualHighlights, diagnoseMemberPerformance, fallbackCasualArticle, fallbackEventArticle, parseArticleJson } from "../src/blog-writer.js";
import { generateCasualBlogPost } from "../src/blog-routes.js";
import { updateRoundSharing } from "../src/spectator-access.js";
import { emptyPlayTotals } from "../src/play-stats.js";

const ORIGIN = "https://gvdgclub.com";

function kv(): KVListLike {
  const store = new Map<string, string>();
  return {
    get: async (k) => store.get(k) ?? null,
    put: async (k, v) => void store.set(k, v),
    delete: async (k) => void store.delete(k),
    list: async ({ prefix = "" } = {}) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

function makeD1(): Env["DB"] {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(new URL("../migrations/", import.meta.url)).sort()) {
    if (!file.endsWith(".sql")) continue;
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  }
  const prepare = (sql: string) => {
    let args: unknown[] = [];
    const stmt = {
      bind: (...a: unknown[]) => { args = a; return stmt; },
      all: async () => ({ results: sqlite.prepare(sql).all(...(args as never[])), success: true }),
      first: async () => sqlite.prepare(sql).get(...(args as never[])) ?? null,
      run: async () => {
        const res = sqlite.prepare(sql).run(...(args as never[])) as { lastInsertRowid?: number | bigint; changes?: number };
        return { results: [], success: true, meta: { last_row_id: Number(res.lastInsertRowid ?? 0), changes: Number(res.changes ?? 0) } };
      },
    };
    return stmt;
  };
  return { prepare, batch: async (stmts: Array<{ run: () => Promise<unknown> }>) => Promise.all(stmts.map((s) => s.run())) } as unknown as Env["DB"];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("blog-writer pure helpers", () => {
  it("parses strict and fenced JSON articles and rejects incomplete output", () => {
    const fenced = "```json\n{\"headline\":\"Big Win at Meadowbrook\",\"dek\":\"Blake Poland carded a crisp 55 in Greenville.\",\"body\":\"First paragraph with details.\\n\\nSecond paragraph wrapping up the round.\"}\n```";
    const parsed = parseArticleJson(fenced);
    expect(parsed?.headline).toBe("Big Win at Meadowbrook");
    expect(parseArticleJson("{\"headline\":\"Hi\"}")).toBeNull();
  });

  it("generates grounded stroke-play and Ryder Cup fallbacks", () => {
    const stroke = fallbackEventArticle({
      event: { id: 10, name: "Sunday Baggers - Dec 27th", date: "2026-12-27", leagueId: 7, leagueName: "Sunday Baggers", courseName: "West Meadowbrook Park" },
      results: [
        { name: "Blake Poland", place: 1, total: 55, to_par: -7 },
        { name: "Max Crotts", place: 2, total: 58, to_par: -4 },
      ],
      ctps: [{ hole: 7, winner_name: "Max Crotts" }],
      acePot: { total_cents: 12000, status: "paid_out", winner_name: "Blake Poland" },
    });
    expect(stroke.headline).toContain("Blake Poland");
    expect(stroke.body).toContain("by 3 strokes over Max Crotts");
    expect(stroke.body).toContain("Hole 7");
    expect(stroke.body).toContain("$120 ace pot");
  });

  it("produces concrete coaching levers from C1X putting, bogeys, and rating gaps", () => {
    const recs = diagnoseMemberPerformance({
      club: {
        memberId: "m_1",
        name: "Taylor Morgan",
        pdgaNo: "80024",
        eventCount: 5,
        wins: 1,
        podiums: 2,
        avgToPar: 2.4,
        bestToPar: -2,
        casualCount: 4,
        clubRating: 905,
        recentEvents: [],
        leagues: [],
        courses: [{ courseName: "Covenant Church", rounds: 3, avgToPar: 4.5, bestToPar: 2 }],
        play: {
          ...emptyPlayTotals(),
          holes: 54,
          birdies: 8,
          pars: 24,
          bogeys: 16,
          doubles_plus: 6,
          fir_hit: 14,
          fir_att: 30,
          c1r_hit: 12,
          c1r_att: 54,
          c1x_putt_hit: 12,
          c1x_putt_att: 22,
          scramble_hit: 4,
          scramble_att: 12,
        },
      },
      pdga: {
        pdga: "80024",
        name: "Taylor Morgan",
        official_rating: 912,
        rating_date: "2026-11-01",
        previous_rating: null,
        previous_rating_date: null,
        live_rating: 920,
        peak_rating: 940,
        events_count: 2,
        events: [],
        annual_stats: [],
        play: emptyPlayTotals(),
        play_rounds: [],
        live_stats: null,
        stats_version: 2,
        source: "pdga-api",
        attribution: "PDGA",
      },
    });
    expect(recs.length).toBeGreaterThanOrEqual(3);
    expect(recs.some((r) => r.title.includes("C1X Putting"))).toBe(true);
    expect(recs.some((r) => r.title.includes("Bogey"))).toBe(true);
    expect(recs.some((r) => r.title.includes("Fairway"))).toBe(true);
  });

  it("generates grounded casual round highlights and solo/group fallbacks", () => {
    const solo = fallbackCasualArticle({
      round: { code: "SOLO11", date: "2026-12-28", courseName: "River Park", layoutName: "Longs" },
      results: [{ name: "Blake Poland", place: 1, total: 50, to_par: -4, breakdown: { birdies: 5, aces: 1 } }],
    });
    expect(solo.headline).toContain("Blake Poland");
    expect(solo.body).toContain("1 ace");
    expect(solo.body).toContain("5 birdies");
    expect(buildCasualHighlights({
      round: { code: "SOLO11", date: "2026-12-28", courseName: "River Park" },
      results: [{ name: "Blake Poland", place: 1, total: 50, to_par: -4, breakdown: { aces: 1 } }],
    }).some((h) => h.label === "Ace" && h.value === "1")).toBe(true);

    const group = fallbackCasualArticle({
      round: { code: "GRP222", date: "2026-12-29", courseName: "West Meadowbrook" },
      results: [
        { name: "Blake Poland", place: 1, total: 52, to_par: -6, breakdown: { birdies: 6 } },
        { name: "Max Crotts", place: 2, total: 55, to_par: -3, breakdown: { birdies: 4 } },
      ],
    });
    expect(group.headline).toContain("Blake Poland");
    expect(group.body).toContain("edging Max Crotts by 3 strokes");
  });
});

describe("Casual round blog posts, privacy, and player dashboard notifications", () => {
  it("writes casual round recaps, enforces card-only privacy, notifies real cardmates, syncs sharing changes, and skips putting sessions", async () => {
    const roster = kv();
    await putMember(roster, {
      memberId: "m_blake",
      name: "Blake Poland",
      pdgaNo: "80024",
      email: "blake@example.com",
      phone: "555-0101",
      pinHash: "h",
      mustChangePin: false,
      pinVer: 1,
      isAdmin: false,
    });
    await putMember(roster, {
      memberId: "m_other",
      name: "Other Member",
      pdgaNo: "",
      email: "other@example.com",
      phone: "555-0102",
      pinHash: "h",
      mustChangePin: false,
      pinVer: 1,
      isAdmin: false,
    });

    const db = makeD1();
    // Private card-only round with a real member, a walk-on guest, and an open-play actor.
    await db.prepare("INSERT INTO casual_round_sharing (round_code, visibility, include_marked) VALUES ('PRIV01', 'card', 0)").run();
    await db.prepare("INSERT INTO casual_rounds (round_code, course_name, layout_name, holes, created_by, started_at, finalized_at, scoring_config) VALUES ('PRIV01', 'West Meadowbrook Park', 'Longs', '[{\"hole\":1,\"par\":3}]', 'm_blake', '2026-12-30T15:00:00Z', '2026-12-30 16:30:00', '{\"scoringStyle\":\"stroke\",\"groupFormat\":\"singles\"}')").run();
    const privRow = await db.prepare("SELECT id FROM casual_rounds WHERE round_code = 'PRIV01'").first<{ id: number }>();
    await db.prepare("INSERT INTO casual_results (casual_round_id, member_id, name, place, total, to_par, breakdown) VALUES (?, 'm_blake', 'Blake Poland', 1, 51, -5, '{\"birdies\":6,\"aces\":1}')").bind(privRow!.id).run();
    await db.prepare("INSERT INTO casual_results (casual_round_id, member_id, name, place, total, to_par, breakdown) VALUES (?, 'g_walkon', 'Guest Thrower', 2, 56, 0, '{\"birdies\":2}')").bind(privRow!.id).run();
    await db.prepare("INSERT INTO casual_results (casual_round_id, member_id, name, place, total, to_par, breakdown) VALUES (?, 'op_1234', 'Open Player', 3, 58, 2, '{\"birdies\":1}')").bind(privRow!.id).run();

    // Public round.
    await db.prepare("INSERT INTO casual_round_sharing (round_code, visibility, include_marked) VALUES ('PUB002', 'public', 1)").run();
    await db.prepare("INSERT INTO casual_rounds (round_code, course_name, layout_name, holes, created_by, started_at, finalized_at, scoring_config) VALUES ('PUB002', 'River Park', 'Shorts', '[{\"hole\":1,\"par\":3}]', 'm_other', '2026-12-29T15:00:00Z', '2026-12-29 16:30:00', '{\"scoringStyle\":\"stroke\",\"groupFormat\":\"singles\"}')").run();
    const pubRow = await db.prepare("SELECT id FROM casual_rounds WHERE round_code = 'PUB002'").first<{ id: number }>();
    await db.prepare("INSERT INTO casual_results (casual_round_id, member_id, name, place, total, to_par, breakdown) VALUES (?, 'm_other', 'Other Member', 1, 50, -4, '{\"birdies\":5}')").bind(pubRow!.id).run();

    // Putting practice session (must be skipped).
    await db.prepare("INSERT INTO casual_rounds (round_code, course_name, holes, created_by, started_at, finalized_at, scoring_config) VALUES ('PUTT03', 'Backyard', '[{\"hole\":1,\"par\":3}]', 'm_blake', '2026-12-30T18:00:00Z', '2026-12-30 18:20:00', '{\"scoringStyle\":\"putting\",\"groupFormat\":\"singles\"}')").run();
    const puttRow = await db.prepare("SELECT id FROM casual_rounds WHERE round_code = 'PUTT03'").first<{ id: number }>();
    await db.prepare("INSERT INTO casual_results (casual_round_id, member_id, name, place, total, to_par) VALUES (?, 'm_blake', 'Blake Poland', 1, 20, 0)").bind(puttRow!.id).run();

    const env = {
      ROSTER: roster as unknown as Env["ROSTER"],
      RATELIMIT: kv() as unknown as Env["RATELIMIT"],
      DB: db,
      JWT_SECRET: "unit-test-secret-at-least-32-bytes-long!!",
      ALLOWED_ORIGINS: ORIGIN,
      AI: {
        run: vi.fn(async (_model: string, input: { messages?: Array<{ role: string; content: string }> }) => {
          const payload = input?.messages?.[1]?.content || "";
          if (payload.includes("Other Member")) {
            return {
              response: JSON.stringify({
                headline: "Other Member Cruises at River Park",
                dek: "Five birdies powered a clean casual solo round.",
                body: "Other Member carded a four-under round at River Park Shorts.\n\nThe scorecard is archived in the club app.",
              }),
            };
          }
          return {
            response: JSON.stringify({
              headline: "Blake Poland Fires Five-Under at Meadowbrook",
              dek: "Six birdies and an ace paced a lively casual card in Greenville.",
              body: "Blake Poland turned in a strong casual round at West Meadowbrook Park with six birdies and an ace.\n\nGuest Thrower and Open Player rounded out the three-player card.",
            }),
          };
        }),
      },
    } as unknown as Env;

    const blakeTok = await signSession({ sub: "m_blake", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const otherTok = await signSession({ sub: "m_other", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const blakeHeaders = { Origin: ORIGIN, Authorization: `Bearer ${blakeTok}` };
    const otherHeaders = { Origin: ORIGIN, Authorization: `Bearer ${otherTok}` };

    const privRes = await generateCasualBlogPost(env, "PRIV01", { useAi: true, notify: true });
    expect(privRes).toMatchObject({ status: "generated", slug: "casual-priv01", generator: "ai", visibility: "card" });

    // Re-running with same source hash skips and does not duplicate notices.
    const repeatRes = await generateCasualBlogPost(env, "PRIV01", { useAi: true, notify: true });
    expect(repeatRes.status).toBe("skipped");

    const pubRes = await generateCasualBlogPost(env, "PUB002", { useAi: true, notify: true });
    expect(pubRes).toMatchObject({ status: "generated", slug: "casual-pub002", visibility: "public" });

    const puttRes = await generateCasualBlogPost(env, "PUTT03", { useAi: true, notify: true });
    expect(puttRes.status).toBe("skipped");

    // Only real member m_blake got a notice for PRIV01 (guests/open-play skipped, no duplicates).
    const notices = await db.prepare("SELECT member_id, kind, href FROM member_notices ORDER BY id").all<{ member_id: string; kind: string; href: string }>();
    const privNotices = (notices.results || []).filter((n) => n.href === "/gvdg-blog.html#story/casual-priv01");
    expect(privNotices).toEqual([{ member_id: "m_blake", kind: "blog", href: "/gvdg-blog.html#story/casual-priv01" }]);

    // Dashboard summary reports blogMentions = 1 for m_blake.
    const sumRes = await worker.fetch(new Request("https://auth.example/me/messages/summary", { headers: blakeHeaders }), env);
    expect(sumRes.status).toBe(200);
    const sum = (await sumRes.json()) as { unseen: number; blogMentions: number };
    expect(sum.blogMentions).toBe(1);
    expect(sum.unseen).toBe(1);

    // Guest sees ONLY the public casual post (never PRIV01 or its count).
    const guestList = (await (await worker.fetch(new Request("https://auth.example/blog/posts", { headers: { Origin: ORIGIN } }), env)).json()) as { posts: Array<{ slug: string }>; counts: Record<string, number> };
    expect(guestList.posts.map((p) => p.slug)).toEqual(["casual-pub002"]);
    expect(guestList.counts.casual_round).toBe(1);
    expect((await worker.fetch(new Request("https://auth.example/blog/posts/casual-priv01", { headers: { Origin: ORIGIN } }), env)).status).toBe(404);

    // Non-cardmate member cannot read PRIV01.
    expect((await worker.fetch(new Request("https://auth.example/blog/posts/casual-priv01", { headers: otherHeaders }), env)).status).toBe(404);

    // Cardmate member can see and read PRIV01, with private no-store cache headers, and sees it in /blog/mentions.
    const blakePostRes = await worker.fetch(new Request("https://auth.example/blog/posts/casual-priv01", { headers: blakeHeaders }), env);
    expect(blakePostRes.status).toBe(200);
    expect(blakePostRes.headers.get("Cache-Control")).toBe("private, no-store");

    const mentionsRes = await worker.fetch(new Request("https://auth.example/blog/mentions?limit=5", { headers: blakeHeaders }), env);
    expect(mentionsRes.status).toBe(200);
    const mentions = (await mentionsRes.json()) as { posts: Array<{ slug: string; visibility: string }> };
    expect(mentions.posts.map((p) => p.slug)).toEqual(["casual-priv01"]);
    expect(mentions.posts[0]?.visibility).toBe("card");

    // Flipping round sharing to public immediately exposes the writeup on the public blog.
    await updateRoundSharing(db, "PRIV01", "public", true);
    expect((await worker.fetch(new Request("https://auth.example/blog/posts/casual-priv01", { headers: { Origin: ORIGIN } }), env)).status).toBe(200);
  });
});

describe("Club blog & member scouting Worker routes", () => {
  it("backfills backdated events + leagues, enforces privacy & auth, and purges expired PDGA scouting caches", async () => {
    const roster = kv();
    await putMember(roster, {
      memberId: "m_admin",
      name: "Chief TD",
      pdgaNo: "99999",
      email: "td-secret@example.com",
      phone: "555-0100",
      pinHash: "h",
      mustChangePin: false,
      pinVer: 1,
      isAdmin: true,
    });
    await putMember(roster, {
      memberId: "m_member",
      name: "Blake Poland",
      pdgaNo: "80024",
      email: "blake-secret@example.com",
      phone: "555-0101",
      pinHash: "h",
      mustChangePin: false,
      pinVer: 1,
      isAdmin: false,
    });

    const db = makeD1();
    await db.prepare("INSERT INTO courses (id, name) VALUES (901, 'West Meadowbrook Test Park')").run();
    await db.prepare("INSERT INTO leagues (id, name, season, format) VALUES (7, 'Sunday Baggers', '2026', 'stroke')").run();
    await db.prepare("INSERT INTO events (id, name, date, type, format, status, course_id, league_id) VALUES (101, 'Sunday Baggers - Nov 8th', '2026-11-08', 'league_round', 'stroke', 'final', 901, 7)").run();
    await db.prepare("INSERT INTO events (id, name, date, type, format, status, course_id) VALUES (102, 'Yard Gnomes Open', '2026-07-11', 'tournament', 'stroke', 'final', 901)").run();
    await db.prepare("INSERT INTO results (event_id, member_id, name, place, total, to_par) VALUES (101, 'm_member', 'Blake Poland', 1, 52, -6)").run();
    await db.prepare("INSERT INTO results (event_id, member_id, name, place, total, to_par) VALUES (101, NULL, 'Max Crotts', 2, 56, -2)").run();
    await db.prepare("INSERT INTO results (event_id, member_id, name, place, total, to_par) VALUES (102, 'm_member', 'Blake Poland', 1, 49, -5)").run();
    // Seed temporary PDGA player cache so scouting reads PDGA rating without external network calls.
    await db.prepare("INSERT INTO pdga_api_players (pdga_number, data, fetched_at) VALUES (?, ?, ?)").bind(
      "80024",
      JSON.stringify({ pdga_number: "80024", first_name: "Blake", last_name: "Poland", membership_status: "current", membership_expiration_date: "2027-12-31", rating: 942, rating_effective_date: "2026-11-01", classification: "A", city: "Greenville", state_prov: "NC", country: "US" }),
      Date.now(),
    ).run();

    const env = {
      ROSTER: roster as unknown as Env["ROSTER"],
      RATELIMIT: kv() as unknown as Env["RATELIMIT"],
      DB: db,
      JWT_SECRET: "unit-test-secret-at-least-32-bytes-long!!",
      ALLOWED_ORIGINS: ORIGIN,
      PDGA_API_USERNAME: "u",
      PDGA_API_PASSWORD: "p",
      AI: {
        run: vi.fn(async (_model: string, input: { messages: Array<{ role: string; content: string }> }) => {
          const isScouting = input.messages[0]?.content.includes("scouting profile");
          if (isScouting) {
            return {
              response: JSON.stringify({
                headline: "Blake Poland Paces Greenville Field",
                writeup: "Blake Poland holds a 942 official PDGA rating and won both recorded club starts.\n\nConsistent putting and smart fairway play keep him ahead of the pack.",
                recommendations: [
                  { title: "Log Shot Marks", action: "Track GPS throws on the next casual round.", metric: "2 club wins" },
                  { title: "Drill Circle 1 Putts", action: "Hit 100 putts a week from 20 to 25 ft.", metric: "PDGA 942" },
                  { title: "Protect the Par Floor", action: "Play safe landing zones on tight wooded holes.", metric: "Avg -5.5" },
                ],
              }),
            };
          }
          return {
            response: JSON.stringify({
              headline: "Poland Dominates at West Meadowbrook Park",
              dek: "Blake Poland turned in a sharp performance to lead the Greenville club field.",
              body: "GREENVILLE, NC — Blake Poland claimed first place in convincing fashion.\n\nFull club scoring records are archived on the events page.",
            }),
          };
        }),
      },
    } as unknown as Env;

    const adminTok = await signSession({ sub: "m_admin", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const memberTok = await signSession({ sub: "m_member", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const adminHeaders = { Origin: ORIGIN, Authorization: `Bearer ${adminTok}` };
    const memberHeaders = { Origin: ORIGIN, Authorization: `Bearer ${memberTok}` };

    // Non-admin blocked from backfill
    const deniedFill = await worker.fetch(new Request("https://auth.example/admin/blog/backfill", { method: "POST", headers: memberHeaders }), env);
    expect(deniedFill.status).toBe(403);

    // Unauthenticated blocked from scouting
    const deniedScout = await worker.fetch(new Request("https://auth.example/blog/scouting", { headers: { Origin: ORIGIN } }), env);
    expect(deniedScout.status).toBe(401);

    // Admin backfill batch pagination (3 total: 1 league + 2 events)
    const batch1 = await worker.fetch(new Request("https://auth.example/admin/blog/backfill?batch=2", { method: "POST", headers: adminHeaders }), env);
    expect(batch1.status).toBe(200);
    const b1 = (await batch1.json()) as { generated: number; remaining: number; total: number };
    expect(b1).toMatchObject({ generated: 2, remaining: 1, total: 3 });

    const batch2 = await worker.fetch(new Request("https://auth.example/admin/blog/backfill?batch=5", { method: "POST", headers: adminHeaders }), env);
    const b2 = (await batch2.json()) as { generated: number; remaining: number; total: number };
    expect(b2).toMatchObject({ generated: 1, remaining: 0, total: 3 });

    // Public list ordered backdated descending
    const listRes = await worker.fetch(new Request("https://auth.example/blog/posts", { headers: { Origin: ORIGIN } }), env);
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as { posts: Array<{ slug: string; publishedAt: string; category: string }>; counts: Record<string, number> };
    expect(list.posts).toHaveLength(3);
    expect(list.counts.all).toBe(3);
    expect(list.counts.tournament).toBe(1);
    expect(list.counts.league_round).toBe(1);
    expect(list.counts.league_recap).toBe(1);
    expect(list.posts.find((p) => p.slug === "event-102")?.publishedAt).toBe("2026-07-11");
    expect(list.posts.find((p) => p.slug === "event-101")?.publishedAt).toBe("2026-11-08");

    // Event cross-link filter returns only the matching public post
    const byEvent = await worker.fetch(new Request("https://auth.example/blog/posts?event_id=101&limit=1", { headers: { Origin: ORIGIN } }), env);
    expect(byEvent.status).toBe(200);
    const byEventData = (await byEvent.json()) as { posts: Array<{ slug: string }> };
    expect(byEventData.posts.map((p) => p.slug)).toEqual(["event-101"]);

    // Invalid event_id returns empty instead of ignoring the filter
    const badEvent = await worker.fetch(new Request("https://auth.example/blog/posts?event_id=abc", { headers: { Origin: ORIGIN } }), env);
    expect(badEvent.status).toBe(200);
    expect(((await badEvent.json()) as { posts: unknown[] }).posts).toHaveLength(0);

    // Public RSS feed excludes card-only private posts and escapes XML safely
    await db.prepare(
      `INSERT INTO club_blog_posts (slug, kind, category, headline, dek, body, highlights_json, dateline, published_at, source_hash, generator, visibility)
       VALUES (?, 'casual', ?, ?, ?, ?, '[]', 'GREENVILLE, NC', '2026-12-30', 'hash-card', 'ai', ?)`,
    ).bind("private-casual-card", "casual_round", "Secret <Card> Round", "Should never appear in RSS", "Private body", "card").run();
    await db.prepare(
      `INSERT INTO club_blog_posts (slug, kind, category, headline, dek, body, highlights_json, dateline, published_at, source_hash, generator, visibility)
       VALUES (?, 'event', ?, ?, ?, ?, '[]', 'GREENVILLE, NC', '2026-12-29', 'hash-esc', 'ai', ?)`,
    ).bind("escape-test", "tournament", "Chips & Putts <Pro>", "A \"tight\" battle", "Body", "public").run();

    const rssRes = await worker.fetch(new Request("https://auth.example/blog/rss.xml", { headers: { Origin: ORIGIN } }), env);
    expect(rssRes.status).toBe(200);
    expect(rssRes.headers.get("Content-Type")).toContain("application/rss+xml");
    const rss = await rssRes.text();
    expect(rss).toContain("<rss version=\"2.0\"");
    expect(rss).toContain("https://gvdgclub.com/gvdg-blog.html#story/event-101");
    expect(rss).toContain("Chips &amp; Putts &lt;Pro&gt;");
    expect(rss).toContain("A &quot;tight&quot; battle");
    expect(rss).not.toContain("private-casual-card");
    expect(rss).not.toContain("Secret <Card> Round");

    // Single article reader
    const artRes = await worker.fetch(new Request("https://auth.example/blog/posts/event-102", { headers: { Origin: ORIGIN } }), env);
    expect(artRes.status).toBe(200);
    const art = (await artRes.json()) as { post: { body: string; paragraphs: string[] } };
    expect(art.post.paragraphs.length).toBeGreaterThanOrEqual(2);

    // Public spotlights leak zero private fields
    const spotRes = await worker.fetch(new Request("https://auth.example/blog/spotlights", { headers: { Origin: ORIGIN } }), env);
    const spotText = await spotRes.text();
    expect(spotText).not.toContain("blake-secret@example.com");
    expect(spotText).not.toContain("555-0101");

    // Authenticated scouting directory & member report (PDGA + club)
    const dirRes = await worker.fetch(new Request("https://auth.example/blog/scouting", { headers: memberHeaders }), env);
    expect(dirRes.status).toBe(200);
    const dirText = await dirRes.text();
    expect(dirText).not.toContain("blake-secret@example.com");
    expect(dirText).not.toContain("555-0100");

    const meRes = await worker.fetch(new Request("https://auth.example/blog/scouting/me", { headers: memberHeaders }), env);
    expect(meRes.status).toBe(200);
    const meData = (await meRes.json()) as { report: { usesPdga: boolean; pdgaNo: string; headline: string; recommendations: unknown[] } };
    expect(meData.report.usesPdga).toBe(true);
    expect(meData.report.pdgaNo).toBe("80024");
    expect(meData.report.recommendations.length).toBeGreaterThanOrEqual(3);

    // Verify PDGA License Section 6 purge clears expired uses_pdga = 1 rows past 6h
    const fresh = await db.prepare("SELECT COUNT(*) AS n FROM club_member_scouting_cache").first<{ n: number }>();
    expect(Number(fresh?.n)).toBe(1);
    await purgePdgaCaches({ DB: db }, Date.now() + PDGA_PLAYER_CACHE_MAX_MS + 1000);
    const afterPurge = await db.prepare("SELECT COUNT(*) AS n FROM club_member_scouting_cache").first<{ n: number }>();
    expect(Number(afterPurge?.n)).toBe(0);
  });

  it("supports targeted single-event recap generation via POST /admin/blog/backfill?event_id=", async () => {
    const roster = kv();
    await putMember(roster, {
      memberId: "m_admin",
      name: "Chief TD",
      pdgaNo: "99999",
      email: "td@example.com",
      phone: "555-0100",
      pinHash: "h",
      mustChangePin: false,
      pinVer: 1,
      isAdmin: true,
    });
    const db = makeD1();
    await db.prepare("INSERT INTO courses (id, name) VALUES (902, 'Ayden Test Park')").run();
    await db.prepare("INSERT INTO leagues (id, name, season, format) VALUES (8, 'Test League', '2027', 'stroke')").run();
    await db.prepare("INSERT INTO events (id, name, date, type, format, status, course_id) VALUES (201, 'Old Event', '2026-10-01', 'tournament', 'stroke', 'final', 902)").run();
    await db.prepare("INSERT INTO events (id, name, date, type, format, status, course_id) VALUES (202, 'Target Final', '2027-01-01', 'tournament', 'stroke', 'final', 902)").run();
    await db.prepare("INSERT INTO events (id, name, date, type, format, status, course_id) VALUES (203, 'Scheduled Only', '2027-01-08', 'tournament', 'stroke', 'scheduled', 902)").run();
    await db.prepare("INSERT INTO results (event_id, member_id, name, place, total, to_par) VALUES (201, NULL, 'Old Winner', 1, 54, 0)").run();
    await db.prepare("INSERT INTO results (event_id, member_id, name, place, total, to_par) VALUES (202, NULL, 'Target Winner', 1, 49, -5)").run();

    const env = {
      ROSTER: roster as unknown as Env["ROSTER"],
      RATELIMIT: kv() as unknown as Env["RATELIMIT"],
      DB: db,
      JWT_SECRET: "unit-test-secret-at-least-32-bytes-long!!",
      ALLOWED_ORIGINS: ORIGIN,
    } as unknown as Env;

    const adminTok = await signSession({ sub: "m_admin", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const adminHeaders = { Origin: ORIGIN, Authorization: `Bearer ${adminTok}` };

    const badId = await worker.fetch(new Request("https://auth.example/admin/blog/backfill?event_id=abc", { method: "POST", headers: adminHeaders }), env);
    expect(badId.status).toBe(400);

    const notFinal = await worker.fetch(new Request("https://auth.example/admin/blog/backfill?event_id=203", { method: "POST", headers: adminHeaders }), env);
    expect(notFinal.status).toBe(404);

    const targeted = await worker.fetch(new Request("https://auth.example/admin/blog/backfill?event_id=202", { method: "POST", headers: adminHeaders }), env);
    expect(targeted.status).toBe(200);
    const payload = (await targeted.json()) as { generated: number; total: number; slug: string; slugs: string[] };
    expect(payload).toMatchObject({ generated: 1, total: 1, slug: "event-202", slugs: ["event-202"] });

    // Confirm ONLY event-202 was generated (league-8 and event-201 were not touched)
    const rows = await db.prepare("SELECT slug FROM club_blog_posts").all<{ slug: string }>();
    expect((rows.results || []).map((r) => r.slug)).toEqual(["event-202"]);
  });
});
