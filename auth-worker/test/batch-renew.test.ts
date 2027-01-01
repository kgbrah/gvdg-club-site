import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/env.js";
import { hashPin } from "../src/crypto.js";
import { signSession } from "../src/jwt.js";
import { easternCalendarYear } from "../src/membership-year.js";
import { getMember, putMember } from "../src/roster.js";

const SECRET = "unit-test-secret-at-least-32-bytes-long!!";
const ORIGIN = "https://gvdgclub.com";
const THIS_YEAR = easternCalendarYear();
const NEXT_YEAR = THIS_YEAR + 1;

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
let roster: ReturnType<typeof makeKV>;
let db: Awaited<ReturnType<typeof makeFullDb>>;
let adminToken: string;
let memberToken: string;

beforeEach(async () => {
  roster = makeKV();
  db = await makeFullDb();
  env = {
    ROSTER: roster,
    RATELIMIT: makeKV(),
    DB: db,
    JWT_SECRET: SECRET,
    ALLOWED_ORIGINS: ORIGIN,
    SESSION_TTL_SEC: "900",
  } as unknown as Env;
  const pinHash = await hashPin("4821");
  await putMember(roster as never, { memberId: "m_admin", name: "Admin", pdgaNo: "1", pinHash, mustChangePin: false, isAdmin: true, memberThroughYear: THIS_YEAR });
  await putMember(roster as never, { memberId: "m_lapsed", name: "Lapsed One", pdgaNo: "101", pinHash, mustChangePin: false, memberThroughYear: THIS_YEAR - 1 });
  await putMember(roster as never, { memberId: "m_current", name: "Current One", pdgaNo: "102", pinHash, mustChangePin: false, memberThroughYear: THIS_YEAR });
  await putMember(roster as never, { memberId: "m_ahead", name: "Already Next", pdgaNo: "103", pinHash, mustChangePin: false, memberThroughYear: NEXT_YEAR });
  await putMember(roster as never, { memberId: "m_guest", name: "Guest Player", email: "g@example.com", pinHash, mustChangePin: false, guest: true });
  await putMember(roster as never, { memberId: "m_held", name: "Held Player", pinHash: "", mustChangePin: true, held: true, memberThroughYear: THIS_YEAR - 1 });
  adminToken = await signSession({ sub: "m_admin", mustChangePin: false }, SECRET, 900);
  memberToken = await signSession({ sub: "m_current", mustChangePin: false }, SECRET, 900);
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

describe("POST /admin/members/renew-batch", () => {
  it("gates auth (401/403) and validates empty or oversized batches (400)", async () => {
    expect((await call("/admin/members/renew-batch", "POST", undefined, { memberIds: ["m_lapsed"] })).status).toBe(401);
    expect((await call("/admin/members/renew-batch", "POST", memberToken, { memberIds: ["m_lapsed"] })).status).toBe(403);
    expect((await call("/admin/members/renew-batch", "POST", adminToken, { memberIds: [] })).status).toBe(400);
    expect((await call("/admin/members/renew-batch", "POST", adminToken, {})).status).toBe(400);
    const tooMany = Array.from({ length: 26 }, (_, i) => `m_${i}`);
    const over = await call("/admin/members/renew-batch", "POST", adminToken, { memberIds: tooMany });
    expect(over.status).toBe(400);
    expect(over.data).toEqual({ error: "too_many_members", max: 25 });
  });

  it("renews lapsed and current members by one year, skips invalid/held/guest/already_renewed, and audits", async () => {
    const res = await call("/admin/members/renew-batch", "POST", adminToken, {
      memberIds: ["m_lapsed", "m_lapsed", "m_current", "m_ahead", "m_guest", "m_held", "m_missing"],
    });
    expect(res.status).toBe(200);
    expect(res.data.renewedCount).toBe(2);
    expect(res.data.renewed).toEqual([
      { memberId: "m_lapsed", name: "Lapsed One", memberThroughYear: THIS_YEAR },
      { memberId: "m_current", name: "Current One", memberThroughYear: NEXT_YEAR },
    ]);
    expect(res.data.skipped).toEqual([
      { memberId: "m_ahead", reason: "already_renewed" },
      { memberId: "m_guest", reason: "guest" },
      { memberId: "m_held", reason: "held" },
      { memberId: "m_missing", reason: "not_found" },
    ]);
    expect((await getMember(roster as never, "m_lapsed"))?.memberThroughYear).toBe(THIS_YEAR);
    expect((await getMember(roster as never, "m_current"))?.memberThroughYear).toBe(NEXT_YEAR);

    const audit = db.raw.prepare("SELECT action, category FROM admin_audit_log WHERE category = 'members'").all() as Array<{ action: string; category: string }>;
    expect(audit.some((row) => row.action === "POST /admin/members/renew-batch")).toBe(true);
  });
});

describe("delete cascades clear orphaned member_notices", () => {
  it("removes event-announce and event-checkin notices when an event is deleted", async () => {
    const ev = db.raw.prepare("INSERT INTO events (type, name, status, date) VALUES ('tournament', 'QA Cleanup Event', 'scheduled', '2027-03-01') RETURNING id").get() as { id: number };
    db.raw.prepare("INSERT INTO member_notices (member_id, kind, title, body, href, ref_key) VALUES ('m_current', 'event', 'New event: QA Cleanup Event', 'Body', '/gvdg-members.html#events', ?)").run(`event-announce-${ev.id}`);
    db.raw.prepare("INSERT INTO member_notices (member_id, kind, title, body, href, ref_key) VALUES ('m_current', 'event', 'Check in: QA Cleanup Event', 'Body', '/gvdg-members.html#events', ?)").run(`event-checkin-${ev.id}:12345`);
    db.raw.prepare("INSERT INTO member_notices (member_id, kind, title, body, href, ref_key) VALUES ('m_current', 'event', 'Keep other', 'Body', '/gvdg-members.html#events', 'event-announce-99999')").run();

    const del = await call(`/admin/events/${ev.id}`, "DELETE", adminToken);
    expect(del.status).toBe(200);
    const left = db.raw.prepare("SELECT ref_key FROM member_notices").all() as Array<{ ref_key: string }>;
    expect(left.map((r) => r.ref_key)).toEqual(["event-announce-99999"]);
  });

  it("removes workday notices when a workday is deleted", async () => {
    const wd = db.raw.prepare("INSERT INTO club_workdays (title, location_name, workday_date, created_by) VALUES ('Cleanup Workday', 'Ayden Park', '2027-04-01', 'm_admin') RETURNING id").get() as { id: number };
    db.raw.prepare("INSERT INTO member_notices (member_id, kind, title, body, href, ref_key) VALUES ('m_current', 'workday', 'Workday: Cleanup Workday', 'Body', '/gvdg-members.html#home', ?)").run(`workday-announce-${wd.id}`);
    db.raw.prepare("INSERT INTO member_notices (member_id, kind, title, body, href, ref_key) VALUES ('m_current', 'workday', 'Workday karma', 'Body', '/gvdg-members.html#home', ?)").run(`workday-karma-${wd.id}`);
    db.raw.prepare("INSERT INTO member_notices (member_id, kind, title, body, href, ref_key) VALUES ('m_current', 'workday', 'Keep other', 'Body', '/gvdg-members.html#home', 'workday-announce-88888')").run();

    const del = await call(`/admin/workdays/${wd.id}`, "DELETE", adminToken);
    expect(del.status).toBe(200);
    const left = db.raw.prepare("SELECT ref_key FROM member_notices").all() as Array<{ ref_key: string }>;
    expect(left.map((r) => r.ref_key)).toEqual(["workday-announce-88888"]);
  });
});
