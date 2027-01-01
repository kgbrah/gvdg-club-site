import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import type { Env } from "../src/index.js";
import { signSession } from "../src/jwt.js";
import { capForDivision, parseDivisionCaps } from "../src/payments.js";
import { publicField, registerTournamentPlayer } from "../src/db-tournament.js";
import { putMember } from "../src/roster.js";
import { easternCalendarYear } from "../src/membership-year.js";
import type { KVListLike } from "../src/roster.js";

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

describe("per-division player caps", () => {
  it("parses caps safely and resolves exact/case-insensitive matches", () => {
    expect(parseDivisionCaps({ MPO: 12, bad: 0, neg: -1, float: 2.5, __proto__: 3 })).toEqual({ MPO: 12 });
    expect(capForDivision({ division_caps: '{"MPO":12}' }, "mpo")).toBe(12);
    expect(capForDivision({ division_caps: '{"MPO":12}' }, "MA2")).toBeNull();
  });

  it("validates division_caps, exposes them on GET /events/:id, and enforces 409 division_full on club registration", async () => {
    const roster = kv();
    const currentYear = easternCalendarYear();
    await putMember(roster, {
      memberId: "m_admin", name: "TD Admin", pdgaNo: "", email: "td@example.com", phone: "555-0100",
      pinHash: "h", mustChangePin: false, pinVer: 1, isAdmin: true, memberThroughYear: currentYear,
    });
    await putMember(roster, {
      memberId: "m_p1", name: "Alice", pdgaNo: "", email: "p1@example.com", phone: "555-0101",
      pinHash: "h", mustChangePin: false, pinVer: 1, isAdmin: false, memberThroughYear: currentYear,
    });
    await putMember(roster, {
      memberId: "m_p2", name: "Bob", pdgaNo: "", email: "p2@example.com", phone: "555-0102",
      pinHash: "h", mustChangePin: false, pinVer: 1, isAdmin: false, memberThroughYear: currentYear,
    });
    const db = makeD1();
    await db.prepare(
      "INSERT INTO events (id, type, name, status, format, date) VALUES (601, 'tournament', 'Cap Test Open', 'scheduled', 'stroke', '2099-05-01')",
    ).run();

    const env = {
      ROSTER: roster as unknown as Env["ROSTER"],
      RATELIMIT: kv() as unknown as Env["RATELIMIT"],
      DB: db,
      JWT_SECRET: "unit-test-secret-at-least-32-bytes-long!!",
      ALLOWED_ORIGINS: ORIGIN,
    } as unknown as Env;

    const adminTok = await signSession({ sub: "m_admin", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const p1Tok = await signSession({ sub: "m_p1", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const p2Tok = await signSession({ sub: "m_p2", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const adminH = { Origin: ORIGIN, Authorization: `Bearer ${adminTok}`, "Content-Type": "application/json" };
    const p1H = { Origin: ORIGIN, Authorization: `Bearer ${p1Tok}`, "Content-Type": "application/json" };
    const p2H = { Origin: ORIGIN, Authorization: `Bearer ${p2Tok}`, "Content-Type": "application/json" };

    const bad = await worker.fetch(new Request("https://auth.example/admin/events/601/config", {
      method: "PUT",
      headers: adminH,
      body: JSON.stringify({
        registration_open: true,
        divisions: ["MPO", "MA3"],
        division_caps: { MPO: 0 },
      }),
    }), env);
    expect(bad.status).toBe(400);

    const ok = await worker.fetch(new Request("https://auth.example/admin/events/601/config", {
      method: "PUT",
      headers: adminH,
      body: JSON.stringify({
        registration_open: true,
        entry_fee_cents: 2500,
        divisions: ["MPO", "MA3"],
        division_caps: { MPO: 1, MA3: 10 },
        play_format: "singles",
      }),
    }), env);
    expect(ok.status).toBe(200);

    const pub = (await (await worker.fetch(new Request("https://auth.example/events/601", { headers: { Origin: ORIGIN } }), env)).json()) as {
      event: { division_caps: Record<string, number> };
    };
    expect(pub.event.division_caps).toEqual({ MPO: 1, MA3: 10 });

    const r1 = await worker.fetch(new Request("https://auth.example/events/601/register", {
      method: "POST",
      headers: p1H,
      body: JSON.stringify({ division: "MPO" }),
    }), env);
    expect(r1.status).toBe(201);

    // Alice can still edit her own MPO registration.
    const edit = await worker.fetch(new Request("https://auth.example/events/601/register", {
      method: "POST",
      headers: p1H,
      body: JSON.stringify({ division: "MPO", addons: { ctp: true } }),
    }), env);
    expect(edit.status).toBe(201);

    // Bob is blocked from MPO (cap 1 reached) with 409 division_full, but can register in MA3.
    const full = await worker.fetch(new Request("https://auth.example/events/601/register", {
      method: "POST",
      headers: p2H,
      body: JSON.stringify({ division: "MPO" }),
    }), env);
    expect(full.status).toBe(409);
    expect(((await full.json()) as { error: string }).error).toBe("division_full");

    const r2 = await worker.fetch(new Request("https://auth.example/events/601/register", {
      method: "POST",
      headers: p2H,
      body: JSON.stringify({ division: "MA3" }),
    }), env);
    expect(r2.status).toBe(201);
  });

  it("waitlists PDGA tournament signups when a division cap is hit even if overall cap has space", async () => {
    const db = makeD1();
    await db.prepare(
      "INSERT INTO events (id, type, name, status, format, date) VALUES (602, 'tournament', 'PDGA Cap Open', 'scheduled', 'stroke', '2099-05-02')",
    ).run();

    const first = await registerTournamentPlayer(db, {
      event_id: 602, member_id: "m_p1", name: "Alice", division: "MPO", team: null, addons: null,
      email: null, pdga_number: "1001", pdga_status: "current", pdga_rating: 950,
    }, 10, new Date(), 1);
    expect(Number(first?.waitlisted)).toBe(0);
    await db.prepare("UPDATE registrations SET paid_entry = 1, paid_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), Number(first?.id)).run();

    const second = await registerTournamentPlayer(db, {
      event_id: 602, member_id: "m_p2", name: "Bob", division: "MPO", team: null, addons: null,
      email: null, pdga_number: "1002", pdga_status: "current", pdga_rating: 940,
    }, 10, new Date(), 1);
    expect(Number(second?.waitlisted)).toBe(1);

    const openDiv = await registerTournamentPlayer(db, {
      event_id: 602, member_id: "m_p3", name: "Carol", division: "MA3", team: null, addons: null,
      email: null, pdga_number: "1003", pdga_status: "current", pdga_rating: 860,
    }, 10, new Date(), 5);
    expect(Number(openDiv?.waitlisted)).toBe(0);

    const field = await publicField(db, 602);
    expect(field.divisionCounts.MPO).toBe(1);
    expect(field.waitlist.length).toBe(1);
  });
});
