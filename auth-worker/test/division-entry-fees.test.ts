import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import type { Env } from "../src/index.js";
import { signSession } from "../src/jwt.js";
import { computeOwed, entryFeeForDivision, parseDivisionEntryFees } from "../src/payments.js";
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

describe("scaled entry fees by division", () => {
  it("parses overrides cleanly, supports $0 junior fees, and falls back to entry_fee_cents", () => {
    const cfg = {
      entry_fee_cents: 4000,
      ctp_fee_cents: 500,
      ace_fee_cents: 500,
      division_entry_fees: JSON.stringify({ MPO: 6000, MA3: 3500, MJ18: 0, bad: -1 }),
    };
    expect(parseDivisionEntryFees(cfg.division_entry_fees)).toEqual({ MPO: 6000, MA3: 3500, MJ18: 0 });
    expect(entryFeeForDivision(cfg, "MPO")).toBe(6000);
    expect(entryFeeForDivision(cfg, "MA2")).toBe(4000);
    expect(entryFeeForDivision(cfg, "MJ18")).toBe(0);
    expect(computeOwed(cfg, { ctp: true }, "MPO")).toBe(6500);
    expect(computeOwed(cfg, {}, "MJ18")).toBe(0);
  });

  it("saves division_entry_fees via admin config, validates inputs, exposes public event fees, charges wallet per division, and blocks paid upgrades", async () => {
    const roster = kv();
    const currentYear = easternCalendarYear();
    await putMember(roster, {
      memberId: "m_admin", name: "TD Admin", pdgaNo: "", email: "td@example.com", phone: "555-0100",
      pinHash: "h", mustChangePin: false, pinVer: 1, isAdmin: true, memberThroughYear: currentYear,
    });
    await putMember(roster, {
      memberId: "m_player", name: "Player One", pdgaNo: "", email: "p1@example.com", phone: "555-0101",
      pinHash: "h", mustChangePin: false, pinVer: 1, isAdmin: false, memberThroughYear: currentYear,
    });
    const db = makeD1();
    await db.prepare("INSERT INTO events (id, name, date, type, format, status) VALUES (501, 'Scaled Open', '2027-02-14', 'tournament', 'stroke', 'scheduled')").run();
    await db.prepare("INSERT INTO wallet_transactions (member_id, amount_cents, transaction_type, source, note, idempotency_key) VALUES ('m_player', 10000, 'credit', 'manual', 'seed', 'seed-p1')").run();

    const env = {
      ROSTER: roster as unknown as Env["ROSTER"],
      RATELIMIT: kv() as unknown as Env["RATELIMIT"],
      DB: db,
      JWT_SECRET: "unit-test-secret-at-least-32-bytes-long!!",
      ALLOWED_ORIGINS: ORIGIN,
    } as unknown as Env;

    const adminTok = await signSession({ sub: "m_admin", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const playerTok = await signSession({ sub: "m_player", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const adminH = { Origin: ORIGIN, Authorization: `Bearer ${adminTok}`, "Content-Type": "application/json" };
    const playerH = { Origin: ORIGIN, Authorization: `Bearer ${playerTok}`, "Content-Type": "application/json" };

    // Negative division fee rejected.
    const bad = await worker.fetch(new Request("https://auth.example/admin/events/501/config", {
      method: "PUT",
      headers: adminH,
      body: JSON.stringify({ registration_open: true, entry_fee_cents: 4000, divisions: ["MPO", "MA3"], division_entry_fees: { MPO: -100 } }),
    }), env);
    expect(bad.status).toBe(400);

    // Valid scaled division fees saved.
    const ok = await worker.fetch(new Request("https://auth.example/admin/events/501/config", {
      method: "PUT",
      headers: adminH,
      body: JSON.stringify({
        registration_open: true,
        entry_fee_cents: 4000,
        ctp_fee_cents: 500,
        divisions: ["MPO", "MA2", "MA3", "MJ18"],
        division_entry_fees: { MPO: 6000, MA3: 3000, MJ18: 0 },
        play_format: "singles",
      }),
    }), env);
    expect(ok.status).toBe(200);

    // Public event endpoint exposes parsed division_entry_fees.
    const pub = (await (await worker.fetch(new Request("https://auth.example/events/501", { headers: { Origin: ORIGIN } }), env)).json()) as { event: { division_entry_fees: Record<string, number> } };
    expect(pub.event.division_entry_fees).toEqual({ MPO: 6000, MA3: 3000, MJ18: 0 });

    // Player registers in MA3 ($30) + CTP ($5) = $35 and pays with wallet.
    const reg = await worker.fetch(new Request("https://auth.example/events/501/register", {
      method: "POST",
      headers: playerH,
      body: JSON.stringify({ division: "MA3", addons: { ctp: true } }),
    }), env);
    expect(reg.status).toBe(201);

    const pay = await worker.fetch(new Request("https://auth.example/events/501/pay/wallet", {
      method: "POST",
      headers: playerH,
    }), env);
    expect(pay.status).toBe(201);
    const payData = (await pay.json()) as { balance_cents: number; registration: { amount_paid_cents: number } };
    expect(payData.registration.amount_paid_cents).toBe(3500);
    expect(payData.balance_cents).toBe(6500);

    // Attempting to upgrade from paid MA3 ($35) to MPO ($65) is blocked with 409.
    const upgrade = await worker.fetch(new Request("https://auth.example/events/501/register", {
      method: "POST",
      headers: playerH,
      body: JSON.stringify({ division: "MPO", addons: { ctp: true } }),
    }), env);
    expect(upgrade.status).toBe(409);

    // Switching to lower/equal fee division (MJ18 = $0 + $5 CTP) is permitted.
    const downgrade = await worker.fetch(new Request("https://auth.example/events/501/register", {
      method: "POST",
      headers: playerH,
      body: JSON.stringify({ division: "MJ18", addons: { ctp: true } }),
    }), env);
    expect(downgrade.status).toBe(201);
  });
});
