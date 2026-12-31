import { describe, expect, it, vi, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import type { Env } from "../src/index.js";
import { signSession } from "../src/jwt.js";
import { purgePdgaCaches, PDGA_PLAYER_CACHE_MAX_MS } from "../src/pdga-api.js";
import { putMember } from "../src/roster.js";
import type { KVListLike } from "../src/roster.js";
import { diagnoseMemberPerformance, fallbackEventArticle, parseArticleJson } from "../src/blog-writer.js";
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
});
