import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/env.js";
import { hashPin } from "../src/crypto.js";
import { signSession } from "../src/jwt.js";
import { easternCalendarYear } from "../src/membership-year.js";
import { putMember } from "../src/roster.js";

const SECRET = "unit-test-secret-at-least-32-bytes-long!!";
const ORIGIN = "https://gvdgclub.com";
const THIS_YEAR = easternCalendarYear();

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

async function makeDb() {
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
    };
    return stmt;
  };
  return {
    raw: sqlite,
    prepare,
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

let env: Env;
let db: Awaited<ReturnType<typeof makeDb>>;
let adminToken: string;
let memberToken: string;

beforeEach(async () => {
  const roster = makeKV();
  db = await makeDb();
  env = {
    ROSTER: roster,
    RATELIMIT: makeKV(),
    DB: db,
    JWT_SECRET: SECRET,
    ALLOWED_ORIGINS: ORIGIN,
    SESSION_TTL_SEC: "900",
  } as unknown as Env;
  const pinHash = await hashPin("4821");
  await putMember(roster as never, { memberId: "m_admin", name: "TD Admin", pdgaNo: "1", pinHash, mustChangePin: false, isAdmin: true, memberThroughYear: THIS_YEAR });
  await putMember(roster as never, { memberId: "m_1", name: "Alice", pdgaNo: "101", pinHash, mustChangePin: false, memberThroughYear: THIS_YEAR });
  await putMember(roster as never, { memberId: "m_2", name: "Bob", pdgaNo: "102", pinHash, mustChangePin: false, memberThroughYear: THIS_YEAR });
  adminToken = await signSession({ sub: "m_admin", mustChangePin: false }, SECRET, 900);
  memberToken = await signSession({ sub: "m_1", mustChangePin: false }, SECRET, 900);
});

async function call(path: string, method = "POST", token?: string, body?: unknown) {
  const headers: Record<string, string> = { Origin: ORIGIN };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await worker.fetch(new Request(`https://w${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }), env);
  return { status: res.status, data: (await res.json()) as Record<string, any> };
}

describe("POST /admin/events/:id/nudge-checkin", () => {
  it("gates auth (401/403), missing events (404), and inactive events (409)", async () => {
    expect((await call("/admin/events/999/nudge-checkin", "POST", undefined, {})).status).toBe(401);
    expect((await call("/admin/events/999/nudge-checkin", "POST", memberToken, {})).status).toBe(403);
    expect((await call("/admin/events/999/nudge-checkin", "POST", adminToken, {})).status).toBe(404);

    const finalEv = db.raw.prepare("INSERT INTO events (type, name, status, date) VALUES ('tournament', 'Done Open', 'final', '2026-12-01') RETURNING id").get() as { id: number };
    expect((await call(`/admin/events/${finalEv.id}/nudge-checkin`, "POST", adminToken, {})).status).toBe(409);

    const cancelledEv = db.raw.prepare("INSERT INTO events (type, name, status, date) VALUES ('tournament', 'Cancelled Open', 'cancelled', '2027-02-01') RETURNING id").get() as { id: number };
    expect((await call(`/admin/events/${cancelledEv.id}/nudge-checkin`, "POST", adminToken, {})).status).toBe(409);
  });

  it("does not burn cooldown when nobody needs a reminder", async () => {
    const ev = db.raw.prepare("INSERT INTO events (type, name, status, date) VALUES ('tournament', 'Ready Open', 'scheduled', '2027-02-01') RETURNING id").get() as { id: number };
    db.raw.prepare("INSERT INTO registrations (event_id, member_id, name, checked_in, waitlisted) VALUES (?, 'm_1', 'Alice', 1, 0)").run(ev.id);
    const first = await call(`/admin/events/${ev.id}/nudge-checkin`, "POST", adminToken, {});
    expect(first.status).toBe(200);
    expect(first.data).toEqual({ nudged: 0, skippedGuests: 0 });

    db.raw.prepare("INSERT INTO registrations (event_id, member_id, name, checked_in, waitlisted) VALUES (?, 'm_2', 'Bob', 0, 0)").run(ev.id);
    const second = await call(`/admin/events/${ev.id}/nudge-checkin`, "POST", adminToken, {});
    expect(second.status).toBe(200);
    expect(second.data).toEqual({ nudged: 1, skippedGuests: 0 });
  });

  it("nudges only unchecked-in non-waitlisted members, skips guests, persists notices, and enforces 30m cooldown", async () => {
    const ev = db.raw.prepare("INSERT INTO events (type, name, status, date) VALUES ('tournament', 'Hangover Test', 'live', '2027-01-01') RETURNING id").get() as { id: number };
    db.raw.prepare("INSERT INTO registrations (event_id, member_id, name, checked_in, waitlisted) VALUES (?, 'm_1', 'Alice', 0, 0)").run(ev.id);
    db.raw.prepare("INSERT INTO registrations (event_id, member_id, name, checked_in, waitlisted) VALUES (?, 'm_2', 'Bob', 1, 0)").run(ev.id);
    db.raw.prepare("INSERT INTO registrations (event_id, member_id, name, checked_in, waitlisted) VALUES (?, 'm_wait', 'Waitlist', 0, 1)").run(ev.id);
    db.raw.prepare("INSERT INTO registrations (event_id, member_id, name, checked_in, waitlisted) VALUES (?, 'g_guest1', 'Guest One', 0, 0)").run(ev.id);

    const res = await call(`/admin/events/${ev.id}/nudge-checkin`, "POST", adminToken, { message: "Meeting at tee 1 in 10 minutes!" });
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ nudged: 1, skippedGuests: 1 });

    const notices = db.raw.prepare("SELECT member_id, kind, title, body, href FROM member_notices").all() as Array<Record<string, string>>;
    expect(notices).toEqual([{
      member_id: "m_1",
      kind: "event",
      title: "Check in: Hangover Test",
      body: "Meeting at tee 1 in 10 minutes!",
      href: `/gvdg-members.html#events?event=${ev.id}`,
    }]);

    const cooldown = await call(`/admin/events/${ev.id}/nudge-checkin`, "POST", adminToken, {});
    expect(cooldown.status).toBe(429);
    expect(cooldown.data).toEqual({ error: "nudge_cooldown", retryAfterSeconds: 1800 });
  });
});
