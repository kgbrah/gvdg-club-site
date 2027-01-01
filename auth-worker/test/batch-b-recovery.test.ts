import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/env.js";
import { LiveEventDO } from "../src/live.js";
import { putMember } from "../src/roster.js";
import { easternCalendarYear } from "../src/membership-year.js";
import { hashPin } from "../src/crypto.js";
import { signSession } from "../src/jwt.js";
import { computeLeagueStandings } from "../src/scoring.js";

const SECRET = "unit-test-secret-at-least-32-bytes-long!!";
const ORIGIN = "https://gvdgclub.com";

function makeKV() {
  const m = new Map<string, string>();
  return {
    get: async (k: string) => (m.has(k) ? m.get(k)! : null),
    put: async (k: string, v: string) => void m.set(k, v),
    delete: async (k: string) => void m.delete(k),
    list: async ({ prefix = "" }: { prefix?: string } = {}) => ({
      keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

class FakeDOState {
  map = new Map<string, unknown>();
  alarmAt: number | null = null;
  storage = {
    get: async <T = unknown>(key: string) => this.map.get(key) as T | undefined,
    put: async (kOrEntries: string | Record<string, unknown>, val?: unknown) => {
      if (typeof kOrEntries === "string") this.map.set(kOrEntries, val);
      else for (const [k, v] of Object.entries(kOrEntries)) this.map.set(k, v);
    },
    getAlarm: async () => this.alarmAt,
    setAlarm: async (t: number) => { this.alarmAt = t; },
    deleteAlarm: async () => { this.alarmAt = null; },
  };
  acceptWebSocket() {}
  getWebSockets() { return []; }
}

async function makeFullDb() {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const prepare = (sql: string) => {
    let bound: unknown[] = [];
    const stmt = {
      bind(...args: unknown[]) { bound = args; return stmt; },
      async all() { return { results: sqlite.prepare(sql).all(...(bound as never[])), success: true }; },
      async first() { return sqlite.prepare(sql).get(...(bound as never[])) ?? null; },
      async run() {
        const info = sqlite.prepare(sql).run(...(bound as never[]));
        return { results: [], success: true, meta: { changes: info.changes } };
      },
      _exec: () => {
        const trimmed = sql.trim();
        if (/RETURNING/i.test(trimmed)) {
          const rows = sqlite.prepare(sql).all(...(bound as never[]));
          return { results: rows, success: true, meta: { changes: rows.length } };
        }
        const info = sqlite.prepare(sql).run(...(bound as never[]));
        return { results: [], success: true, meta: { changes: info.changes } };
      },
    };
    return stmt;
  };
  return {
    raw: sqlite,
    prepare,
    async batch(stmts: Array<{ _exec?: () => unknown; run: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(s._exec ? s._exec() : await s.run());
      return out;
    },
  };
}

async function setupEnv() {
  const db = await makeFullDb();
  const roster = makeKV();
  const currentYear = easternCalendarYear();
  await putMember(roster as never, { memberId: "m_admin", name: "Admin", pdgaNo: "1", pinHash: await hashPin("4821"), mustChangePin: false, isAdmin: true, memberThroughYear: currentYear });
  await putMember(roster as never, { memberId: "m_p1", name: "Alice", pdgaNo: "1001", pinHash: await hashPin("4821"), mustChangePin: false, memberThroughYear: currentYear });
  await putMember(roster as never, { memberId: "m_p2", name: "Bob", pdgaNo: "1002", pinHash: await hashPin("4821"), mustChangePin: false, memberThroughYear: currentYear });
  const doInstances = new Map<string, LiveEventDO>();
  const LIVE = {
    idFromName: (name: string) => name,
    get: (name: string) => {
      let inst = doInstances.get(name);
      if (!inst) {
        inst = new LiveEventDO(new FakeDOState() as never, { DB: db, JWT_SECRET: SECRET } as never);
        doInstances.set(name, inst);
      }
      return {
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          inst!.fetch(input instanceof Request ? input : new Request(String(input), init)),
      };
    },
  };
  const env = {
    ROSTER: roster,
    RATELIMIT: makeKV(),
    DB: db,
    LIVE,
    JWT_SECRET: SECRET,
    ALLOWED_ORIGINS: ORIGIN,
    SESSION_TTL_SEC: "900",
  } as unknown as Env;
  const adminToken = await signSession({ sub: "m_admin", mustChangePin: false }, SECRET, 900);
  const p1Token = await signSession({ sub: "m_p1", mustChangePin: false }, SECRET, 900);
  const p2Token = await signSession({ sub: "m_p2", mustChangePin: false }, SECRET, 900);
  return { env, db, adminToken, p1Token, p2Token };
}

function req(path: string, method = "GET", token?: string, body?: unknown) {
  const headers: Record<string, string> = { Origin: ORIGIN };
  if (token) headers.authorization = "Bearer " + token;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request("https://w" + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

describe("Batch B field-admin recovery, live scoring, and domain fixes", () => {
  it("supports mid-event add-player, move-card, unlock-card, change-layout, finalize, reopen, and post-final result edit", async () => {
    const { env, db, adminToken, p1Token, p2Token } = await setupEnv();
    const course = (await (await worker.fetch(req("/admin/courses", "POST", adminToken, { name: "Meadow" }), env)).json()) as { course: { id: number } };
    const l1 = (await (await worker.fetch(req("/admin/layouts", "POST", adminToken, { course_id: course.course.id, name: "Short", holes: [{ hole: 1, par: 3 }, { hole: 2, par: 3 }] }), env)).json()) as { layout: { id: number } };
    const l2 = (await (await worker.fetch(req("/admin/layouts", "POST", adminToken, { course_id: course.course.id, name: "Long", holes: [{ hole: 1, par: 4 }, { hole: 2, par: 4 }] }), env)).json()) as { layout: { id: number } };
    const ev = (await (await worker.fetch(req("/admin/events", "POST", adminToken, { name: "Weekly", type: "league_round", course_id: course.course.id, layout_id: l1.layout.id }), env)).json()) as { event: { id: number } };
    await worker.fetch(req(`/admin/events/${ev.event.id}/config`, "PUT", adminToken, { registration_open: true }), env);
    await worker.fetch(req(`/events/${ev.event.id}/register`, "POST", p1Token, {}), env);

    // Start live scoring
    expect((await worker.fetch(req(`/events/${ev.event.id}/live/start`, "POST", adminToken, {}), env)).status).toBe(200);

    // Public registration is now blocked once live scoring is active
    const latePub = await worker.fetch(req(`/events/${ev.event.id}/register`, "POST", p2Token, {}), env);
    expect(latePub.status).toBe(409);

    // Admin adds late player mid-round & moves card
    const added = await worker.fetch(req(`/events/${ev.event.id}/live/add-player`, "POST", adminToken, { memberId: "m_p2", cardId: "c0" }), env);
    expect(added.status).toBe(200);
    expect(((await added.json()) as { players: unknown[] }).players).toHaveLength(2);

    // Both phones score hole 1 & 2 -> multi-phone card requires BOTH active scorers to finish-card!
    for (const h of [1, 2]) {
      await worker.fetch(req(`/events/${ev.event.id}/live/score`, "POST", p1Token, { index: 0, hole: h, strokes: 3 }), env);
      await worker.fetch(req(`/events/${ev.event.id}/live/score`, "POST", p2Token, { index: 0, hole: h, strokes: 3 }), env);
      await worker.fetch(req(`/events/${ev.event.id}/live/score`, "POST", p1Token, { index: 1, hole: h, strokes: 4 }), env);
      await worker.fetch(req(`/events/${ev.event.id}/live/score`, "POST", p2Token, { index: 1, hole: h, strokes: 4 }), env);
    }
    const fin1 = (await (await worker.fetch(req(`/events/${ev.event.id}/live/finish-card`, "POST", p1Token, {}), env)).json()) as { lockedCardIds?: string[] };
    expect(fin1.lockedCardIds || []).toHaveLength(0); // waiting for 2nd active scorer
    const fin2 = (await (await worker.fetch(req(`/events/${ev.event.id}/live/finish-card`, "POST", p2Token, {}), env)).json()) as { lockedCardIds?: string[] };
    expect(fin2.lockedCardIds).toEqual(["c0"]);

    // Admin unlocks card and swaps layout in-place without losing strokes
    const unlocked = (await (await worker.fetch(req(`/events/${ev.event.id}/live/unlock-card`, "POST", adminToken, { cardId: "c0" }), env)).json()) as { lockedCardIds?: string[] };
    expect(unlocked.lockedCardIds || []).toHaveLength(0);

    const swapped = (await (await worker.fetch(req(`/events/${ev.event.id}/live/change-layout`, "POST", adminToken, { layoutId: l2.layout.id }), env)).json()) as { holes: { par: number }[]; players: { scores: Record<number, number> }[] };
    expect(swapped.holes[0]!.par).toBe(4);
    expect(swapped.players[0]!.scores[1]).toBe(3);

    // Move player 1 to another card
    const moved = (await (await worker.fetch(req(`/events/${ev.event.id}/live/move-card`, "POST", adminToken, { index: 1, cardId: "c1" }), env)).json()) as { players: { cardId: string }[] };
    expect(moved.players[1]!.cardId).toBe("c1");

    // Finalize -> Reopen -> Re-finalize -> Post-final result edit
    expect((await worker.fetch(req(`/events/${ev.event.id}/live/finalize`, "POST", adminToken, { force: true }), env)).status).toBe(200);
    const reopened = await worker.fetch(req(`/events/${ev.event.id}/live/reopen`, "POST", adminToken, {}), env);
    expect(reopened.status).toBe(200);
    expect((db.raw.prepare("SELECT status FROM events WHERE id = ?").get(ev.event.id) as { status: string }).status).toBe("live");
    expect((await worker.fetch(req(`/events/${ev.event.id}/live/finalize`, "POST", adminToken, { force: true }), env)).status).toBe(200);

    const resRow = db.raw.prepare("SELECT id, total FROM results WHERE event_id = ? LIMIT 1").get(ev.event.id) as { id: number; total: number };
    const editedRes = await worker.fetch(req(`/admin/events/${ev.event.id}/results/${resRow.id}`, "PATCH", adminToken, { total: resRow.total + 1, to_par: 0 }), env);
    expect(editedRes.status).toBe(200);
    expect(((await editedRes.json()) as { result: { total: number } }).result.total).toBe(resRow.total + 1);
  });

  it("does not award full 2-pt matchplay wins for incomplete 'leading' matches", () => {
    const standings = computeLeagueStandings([
      { member_id: "m_p1", name: "Alice", place: null, to_par: null, match_result: JSON.stringify({ outcome: "leading", holesWon: 2, holesLost: 1, holesTied: 0 }) },
      { member_id: "m_p2", name: "Bob", place: null, to_par: null, match_result: JSON.stringify({ outcome: "won", holesWon: 5, holesLost: 1, holesTied: 0 }) },
    ]);
    const alice = standings.find((s) => s.member_id === "m_p1");
    const bob = standings.find((s) => s.member_id === "m_p2");
    expect(alice?.points).toBe(0);
    expect(bob?.points).toBe(2);
  });

  it("supports wallet reversal, announcement edit+cleanup, and bag-tag sheet import snapshot + revert", async () => {
    const { env, db, adminToken } = await setupEnv();

    // Wallet credit + 1-tap idempotent reverse
    const credit = (await (await worker.fetch(req("/admin/wallets/credit", "POST", adminToken, { member_id: "m_p1", amount_cents: 2500, note: "Prize" }), env)).json()) as { transaction: { id: number }; balance_cents: number };
    expect(credit.balance_cents).toBe(2500);
    // Reject absurd amount over $10,000
    expect((await worker.fetch(req("/admin/wallets/credit", "POST", adminToken, { member_id: "m_p1", amount_cents: 2_000_000 }), env)).status).toBe(400);
    const rev1 = (await (await worker.fetch(req(`/admin/wallets/${credit.transaction.id}/reverse`, "POST", adminToken, { note: "typo" }), env)).json()) as { reversed: boolean; balance_cents: number };
    expect(rev1.reversed).toBe(true);
    expect(rev1.balance_cents).toBe(0);
    const rev2 = (await (await worker.fetch(req(`/admin/wallets/${credit.transaction.id}/reverse`, "POST", adminToken, {}), env)).json()) as { reversed: boolean; balance_cents: number };
    expect(rev2.reversed).toBe(false);
    expect(rev2.balance_cents).toBe(0);

    // Announcement edit + delete cleans up member_notices
    const ann = (await (await worker.fetch(req("/admin/announcements", "POST", adminToken, { title: "Orig", body: "Text" }), env)).json()) as { announcement: { id: number } };
    const edited = (await (await worker.fetch(req(`/admin/announcements/${ann.announcement.id}`, "PATCH", adminToken, { title: "Fixed Title" }), env)).json()) as { announcement: { title: string } };
    expect(edited.announcement.title).toBe("Fixed Title");
    expect((await worker.fetch(req(`/admin/announcements/${ann.announcement.id}`, "DELETE", adminToken), env)).status).toBe(200);
    const leftoverNotices = db.raw.prepare("SELECT COUNT(*) AS n FROM member_notices WHERE ref_key = ?").get(`announcement-${ann.announcement.id}`) as { n: number };
    expect(leftoverNotices.n).toBe(0);

    // Sheet import bag-tag snapshot & 1-click revert
    const series = db.raw.prepare("INSERT INTO bag_tag_series (name, active, created_by) VALUES ('2026 Tags', 1, 'm_admin') RETURNING id").get() as { id: number };
    db.raw.prepare("INSERT INTO bag_tag_holders (series_id, tag_number, member_id, member_name) VALUES (?, 1, 'm_p1', 'Alice')").run(series.id);
    const applied = (await (await worker.fetch(req("/admin/sheet-import/apply", "POST", adminToken, {
      kind: "tags",
      seriesId: series.id,
      rows: [{ line: 2, name: "Bob", pdga: "1002", udisc: "", tier: "member", value: 1, memberId: "m_p2" }],
    }), env)).json()) as { batchId?: string };
    expect(applied.batchId).toBeTruthy();
    expect((db.raw.prepare("SELECT member_id FROM bag_tag_holders WHERE series_id = ? AND tag_number = 1").get(series.id) as { member_id: string }).member_id).toBe("m_p2");

    // Revert restores Alice as #1
    const reverted = await worker.fetch(req(`/admin/sheet-import/revert/${applied.batchId}`, "POST", adminToken, {}), env);
    expect(reverted.status).toBe(200);
    expect((db.raw.prepare("SELECT member_id FROM bag_tag_holders WHERE series_id = ? AND tag_number = 1").get(series.id) as { member_id: string }).member_id).toBe("m_p1");
  });
});
