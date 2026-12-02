import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleClubPublic } from "../src/club-public-routes.js";
import { ConsistentKV, D1KV } from "../src/d1kv.js";
import * as dbEvents from "../src/db-events.js";
import { fetchClubFeeds } from "../src/feeds.js";
import { listNearbyPdgaEvents } from "../src/pdga-events.js";
import type { D1Like } from "../src/db-types.js";
import type { Env } from "../src/env.js";
import type { KVListLike } from "../src/roster.js";

function createSqliteD1(schemaSql: string) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schemaSql);
  let queryCount = 0;
  let maxBindCount = 0;
  const db = {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      let values: unknown[] = [];
      return {
        bind(...bound: unknown[]) {
          values = bound;
          if (bound.length > maxBindCount) maxBindCount = bound.length;
          return this;
        },
        async all<T = Record<string, unknown>>() {
          queryCount += 1;
          return { results: stmt.all(...values) as T[] };
        },
        async first<T = Record<string, unknown>>() {
          queryCount += 1;
          const row = stmt.get(...values) as T | undefined;
          return row ?? null;
        },
        async run() {
          queryCount += 1;
          const info = stmt.run(...values);
          return { results: [], meta: { changes: Number(info.changes ?? 0) } };
        },
      };
    },
  } as unknown as D1Database & D1Like;
  return {
    sqlite,
    db,
    getQueryCount: () => queryCount,
    resetQueryCount: () => { queryCount = 0; },
    getMaxBindCount: () => maxBindCount,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("feeds.ts stale-while-revalidate", () => {
  const KV_SCHEMA = `
    CREATE TABLE kv_store (
      ns TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      expires_at INTEGER,
      PRIMARY KEY (ns, key)
    );
  `;

  it("returns fresh cached feed without calling upstream fetch", async () => {
    const { db } = createSqliteD1(KV_SCHEMA);
    const now = Date.UTC(2026, 6, 1, 12, 0, 0);
    const kv = new D1KV(db, "feedcache");
    const cached = {
      data: { events: [{ name: "Cached Monthly", date: "Jul 5", epoch: now + 86400000 }], clubEvents: [] },
      fetchedAt: now - 10 * 60 * 1000, // 10m ago (< 1h)
    };
    await kv.put("v1", JSON.stringify(cached), { expirationTtl: 86_400 });

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const waitPromises: Promise<unknown>[] = [];
    const result = await fetchClubFeeds({ DB: db } as unknown as Env, now, {
      waitUntil: (p) => { waitPromises.push(p); },
    });

    expect(result.events[0]?.name).toBe("Cached Monthly");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(waitPromises).toHaveLength(0);
  });

  it("serves stale cached feed immediately and refreshes in ctx.waitUntil", async () => {
    const { db } = createSqliteD1(KV_SCHEMA);
    const now = Date.UTC(2026, 6, 1, 12, 0, 0);
    const kv = new D1KV(db, "feedcache");
    const stale = {
      data: { events: [{ name: "Stale Monthly", date: "Jul 5", epoch: now + 86400000 }], clubEvents: [] },
      fetchedAt: now - 2 * 60 * 60 * 1000, // 2h ago (> 1h fresh window, < 24h keep TTL)
    };
    await kv.put("v1", JSON.stringify(stale), { expirationTtl: 86_400 });

    const freshTournamentCsv = [
      "Date,Name,Location,Tier,URL",
      '"Jul 12, 2026",Fresh Monthly,"Greenville, NC",C-tier,https://example.com/fresh',
    ].join("\n");
    const freshEventsCsv = "date,title,description,url,active\n7/15,Board Meeting,Local Oak,https://example.com/m,TRUE\n";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("gid=0")) return new Response(freshTournamentCsv, { status: 200 });
      return new Response(freshEventsCsv, { status: 200 });
    });

    const waitPromises: Promise<unknown>[] = [];
    const immediate = await fetchClubFeeds({ DB: db } as unknown as Env, now, {
      waitUntil: (p) => { waitPromises.push(p); },
    });

    expect(immediate.events[0]?.name).toBe("Stale Monthly");
    expect(waitPromises).toHaveLength(1);

    await Promise.all(waitPromises);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const updatedRaw = await kv.get("v1");
    expect(updatedRaw).toBeTruthy();
    const updated = JSON.parse(updatedRaw!) as { data: { events: { name: string }[]; clubEvents: { name: string }[] }; fetchedAt: number };
    expect(updated.data.events[0]?.name).toBe("Fresh Monthly");
    expect(updated.data.clubEvents[0]?.name).toBe("Board Meeting");
    expect(updated.fetchedAt).toBe(now);
  });
});

describe("pdga-events.ts soft-fresh SWR within 1h TTL", () => {
  const KV_SCHEMA = `
    CREATE TABLE kv_store (
      ns TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      expires_at INTEGER,
      PRIMARY KEY (ns, key)
    );
  `;

  it("returns fresh cached PDGA events (<30m) without triggering background refresh", async () => {
    const { db } = createSqliteD1(KV_SCHEMA);
    const now = Date.UTC(2026, 6, 1, 12, 0, 0);
    const kv = new D1KV(db, "pdgaevents");
    await kv.put(
      "v5:35.6:-77.4",
      JSON.stringify({
        events: [{ name: "NC Open", date: "2026-07-10", url: "https://www.pdga.com/tour/event/1", tier: "C", course: "Meadowbrook", place: "Greenville, NC", lat: 35.6, lng: -77.4, miles: 1 }],
        fetchedAt: now - 10 * 60 * 1000,
      }),
      { expirationTtl: 3600 },
    );

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const waitPromises: Promise<unknown>[] = [];
    const events = await listNearbyPdgaEvents(
      { DB: db } as unknown as Env,
      { lat: 35.6127, lng: -77.3664 },
      now,
      { waitUntil: (p) => { waitPromises.push(p); } },
    );

    expect(events).toHaveLength(1);
    expect(events[0]?.name).toBe("NC Open");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(waitPromises).toHaveLength(0);
  });

  it("serves soft-stale PDGA events (>30m, <1h) immediately and queues ctx.waitUntil refresh", async () => {
    const { db } = createSqliteD1(KV_SCHEMA);
    const now = Date.UTC(2026, 6, 1, 12, 0, 0);
    const kv = new D1KV(db, "pdgaevents");
    await kv.put(
      "v5:35.6:-77.4",
      JSON.stringify({
        events: [{ name: "Soft Stale Open", date: "2026-07-10", url: "https://www.pdga.com/tour/event/2", tier: "C", course: "Meadowbrook", place: "Greenville, NC", lat: 35.6, lng: -77.4, miles: 1 }],
        fetchedAt: now - 40 * 60 * 1000, // > 30 min soft-fresh threshold, < 60 min TTL
      }),
      { expirationTtl: 3600 },
    );

    const waitPromises: Promise<unknown>[] = [];
    const events = await listNearbyPdgaEvents(
      { DB: db } as unknown as Env,
      { lat: 35.6127, lng: -77.3664 },
      now,
      { waitUntil: (p) => { waitPromises.push(p); } },
    );

    expect(events).toHaveLength(1);
    expect(events[0]?.name).toBe("Soft Stale Open");
    expect(waitPromises).toHaveLength(1);
    await Promise.allSettled(waitPromises);
  });
});

describe("ConsistentKV per-request value cache", () => {
  const KV_SCHEMA = `
    CREATE TABLE kv_store (
      ns TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      expires_at INTEGER,
      PRIMARY KEY (ns, key)
    );
  `;

  it("deduplicates repeated kv.get calls in a request and updates cache on put/delete", async () => {
    const { db } = createSqliteD1(KV_SCHEMA);
    const store = new Map<string, string>([["m_alice", JSON.stringify({ name: "Alice" })]]);
    let kvGetCalls = 0;
    const underlying: KVListLike = {
      async get(key: string) {
        kvGetCalls += 1;
        return store.get(key) ?? null;
      },
      async put(key: string, value: string) {
        store.set(key, value);
      },
      async delete(key: string) {
        store.delete(key);
      },
      async list() {
        return { keys: [...store.keys()].map((name) => ({ name })), list_complete: true };
      },
    };

    const kv = new ConsistentKV(underlying, db, "roster_recent");
    expect(await kv.get("m_alice")).toBe(JSON.stringify({ name: "Alice" }));
    expect(await kv.get("m_alice")).toBe(JSON.stringify({ name: "Alice" }));
    expect(await kv.get("m_alice")).toBe(JSON.stringify({ name: "Alice" }));
    expect(kvGetCalls).toBe(1);

    await kv.put("m_alice", JSON.stringify({ name: "Alice Updated" }));
    expect(await kv.get("m_alice")).toBe(JSON.stringify({ name: "Alice Updated" }));
    expect(kvGetCalls).toBe(1);

    await kv.delete("m_alice");
    expect(await kv.get("m_alice")).toBeNull();
    expect(kvGetCalls).toBe(1);
  });
});

describe("batched /leagues/current and /leagues/active endpoints", () => {
  const LEAGUE_SCHEMA = `
    CREATE TABLE leagues (
      id INTEGER PRIMARY KEY,
      name TEXT,
      season TEXT,
      format TEXT,
      status TEXT,
      points_system TEXT,
      udisc_url TEXT
    );
    CREATE TABLE courses (
      id INTEGER PRIMARY KEY,
      name TEXT,
      location TEXT,
      udisc_url TEXT,
      udisc_course_id TEXT
    );
    CREATE TABLE course_layouts (
      id INTEGER PRIMARY KEY,
      course_id INTEGER,
      name TEXT,
      total_par INTEGER
    );
    CREATE TABLE events (
      id INTEGER PRIMARY KEY,
      name TEXT,
      date TEXT,
      starts_at TEXT,
      status TEXT,
      type TEXT,
      format TEXT,
      league_id INTEGER,
      course_id INTEGER,
      layout_id INTEGER,
      external_url TEXT,
      created_at TEXT
    );
    CREATE TABLE event_courses (
      id INTEGER PRIMARY KEY,
      event_id INTEGER,
      course_id INTEGER,
      layout_id INTEGER,
      label TEXT,
      sort_order INTEGER
    );
    CREATE TABLE results (
      id INTEGER PRIMARY KEY,
      event_id INTEGER,
      member_id TEXT,
      name TEXT,
      place INTEGER,
      to_par INTEGER,
      match_result TEXT,
      scoring_group TEXT,
      breakdown TEXT
    );
  `;

  it("GET /leagues/current batches standings and events for current leagues without N+1", async () => {
    const { sqlite, db, getQueryCount, resetQueryCount } = createSqliteD1(LEAGUE_SCHEMA);
    sqlite.exec(`
      INSERT INTO courses (id, name) VALUES (1, 'Meadowbrook');
      INSERT INTO leagues (id, name, season, format, status) VALUES
        (1, 'Sunday Baggers', '2026', 'singles', 'active'),
        (2, 'Summer Doubles', '2026', 'doubles', 'active'),
        (3, '2021 Throwback', '2021', 'singles', 'completed');
      INSERT INTO events (id, name, date, status, type, league_id, course_id) VALUES
        (10, 'Baggers W1', date('now', '-5 days'), 'final', 'league_round', 1, 1),
        (11, 'Baggers W2', date('now', '+2 days'), 'scheduled', 'league_round', 1, 1),
        (20, 'Dubs W1', date('now', '-10 days'), 'final', 'league_round', 2, 1),
        (30, 'Old W1', '2021-06-01', 'final', 'league_round', 3, 1);
      INSERT INTO results (id, event_id, member_id, name, place, to_par) VALUES
        (1, 10, 'm1', 'Alice', 1, -4),
        (2, 10, 'm2', 'Bob', 2, -1),
        (3, 20, 'm1', 'Alice', 1, -6),
        (4, 30, 'm3', 'Old Player', 1, 0);
    `);

    resetQueryCount();
    const res = await handleClubPublic(
      new Request("https://auth.gvdgclub.com/leagues/current"),
      { DB: db } as unknown as Env,
      null,
      "/leagues/current",
      "GET",
      ["leagues", "current"],
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as {
      leagues: { league: { id: number; name: string }; standings: { name: string }[]; events: { id: number }[] }[];
    };

    // Only the 2 recent leagues are returned (2021 excluded), in constant queries (3 queries: leagues + results + events).
    expect(body.leagues.map((entry) => entry.league.id).sort()).toEqual([1, 2]);
    const baggers = body.leagues.find((entry) => entry.league.id === 1)!;
    expect(baggers.events.map((e) => e.id)).toEqual([11, 10]);
    expect(baggers.standings.map((s) => s.name)).toContain("Alice");
    expect(getQueryCount()).toBeLessThanOrEqual(4);
  });

  it("GET /leagues/active uses batched result lookup instead of N+1 per league", async () => {
    const { sqlite, db, getQueryCount, resetQueryCount } = createSqliteD1(LEAGUE_SCHEMA);
    sqlite.exec(`
      INSERT INTO courses (id, name) VALUES (1, 'Meadowbrook');
      INSERT INTO leagues (id, name, season, format, status) VALUES
        (1, 'L1', '2026', 'singles', 'active'),
        (2, 'L2', '2026', 'singles', 'active'),
        (3, 'L3', '2026', 'singles', 'active'),
        (4, 'L4', '2026', 'singles', 'active'),
        (5, 'L5', '2026', 'singles', 'active');
      INSERT INTO events (id, name, date, status, type, league_id, course_id) VALUES
        (10, 'E1', date('now', '-2 days'), 'final', 'league_round', 1, 1),
        (20, 'E2', date('now', '-2 days'), 'final', 'league_round', 2, 1),
        (30, 'E3', date('now', '-2 days'), 'final', 'league_round', 3, 1),
        (40, 'E4', date('now', '-2 days'), 'final', 'league_round', 4, 1),
        (50, 'E5', date('now', '-2 days'), 'final', 'league_round', 5, 1);
      INSERT INTO results (id, event_id, member_id, name, place, to_par) VALUES
        (1, 10, 'm1', 'Alice', 1, -3),
        (2, 20, 'm2', 'Bob', 1, -2),
        (3, 30, 'm3', 'Cara', 1, -1),
        (4, 40, 'm4', 'Dan', 1, 0),
        (5, 50, 'm5', 'Eve', 1, -4);
    `);

    resetQueryCount();
    const res = await handleClubPublic(
      new Request("https://auth.gvdgclub.com/leagues/active"),
      { DB: db } as unknown as Env,
      null,
      "/leagues/active",
      "GET",
      ["leagues", "active"],
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as { leagues: { league: { id: number }; standings: { name: string }[] }[] };
    expect(body.leagues).toHaveLength(5);
    expect(body.leagues.every((entry) => entry.standings.length === 1)).toBe(true);
    // 5 leagues would have taken 7+ queries with N+1; batched takes <=4 (listActiveLeagues + leagueResultRowsForLeagues + listLiveEvents + optional event_courses).
    expect(getQueryCount()).toBeLessThanOrEqual(4);
  });
});

describe("db-events.ts eventCoursesByEventId chunking", () => {
  const EVENT_SCHEMA = `
    CREATE TABLE courses (
      id INTEGER PRIMARY KEY,
      name TEXT,
      location TEXT,
      udisc_url TEXT,
      udisc_course_id TEXT
    );
    CREATE TABLE course_layouts (
      id INTEGER PRIMARY KEY,
      course_id INTEGER,
      name TEXT,
      total_par INTEGER
    );
    CREATE TABLE events (
      id INTEGER PRIMARY KEY,
      name TEXT,
      date TEXT,
      starts_at TEXT,
      status TEXT,
      type TEXT,
      league_id INTEGER,
      course_id INTEGER,
      layout_id INTEGER,
      notes TEXT,
      external_url TEXT,
      created_at TEXT
    );
    CREATE TABLE event_courses (
      id INTEGER PRIMARY KEY,
      event_id INTEGER,
      course_id INTEGER,
      layout_id INTEGER,
      label TEXT,
      sort_order INTEGER
    );
    CREATE TABLE event_config (
      event_id INTEGER PRIMARY KEY,
      play_format TEXT,
      live_scoring_config TEXT,
      pdga_event_id INTEGER
    );
    CREATE TABLE event_players (
      id INTEGER PRIMARY KEY,
      event_id INTEGER,
      member_id TEXT,
      name TEXT
    );
  `;

  it("chunks event_courses IN (...) lookups to <=80 bind params for large event lists", async () => {
    const { sqlite, db, getMaxBindCount } = createSqliteD1(EVENT_SCHEMA);
    sqlite.exec("INSERT INTO courses (id, name) VALUES (1, 'Meadowbrook');");
    const insertEvent = sqlite.prepare("INSERT INTO events (id, name, date, status, type, course_id) VALUES (?, ?, '2026-06-01', 'final', 'league_round', 1)");
    const insertEc = sqlite.prepare("INSERT INTO event_courses (id, event_id, course_id, sort_order) VALUES (?, ?, 1, 0)");
    for (let i = 1; i <= 170; i += 1) {
      insertEvent.run(i, `Event ${i}`);
      insertEc.run(i, i);
    }

    const events = await dbEvents.listEvents(db, { limit: 200 });
    expect(events).toHaveLength(170);
    expect(getMaxBindCount()).toBeLessThanOrEqual(80);
    expect((events[0] as { event_courses?: unknown[] }).event_courses).toHaveLength(1);
    expect((events[169] as { event_courses?: unknown[] }).event_courses).toHaveLength(1);
  });
});
