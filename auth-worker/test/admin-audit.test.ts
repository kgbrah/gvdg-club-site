import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import type { Env } from "../src/index.js";
import type { KVLike } from "../src/ratelimit.js";
import { signSession } from "../src/jwt.js";
import { putMember } from "../src/roster.js";

const ORIGIN = "https://gvdgclub.com";

function kv(): KVLike {
  const store = new Map<string, string>();
  return {
    get: async (k) => store.get(k) ?? null,
    put: async (k, v) => void store.set(k, v),
    delete: async (k) => void store.delete(k),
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

describe("Admin audit trail (GET /admin/audit + automatic mutation logging)", () => {
  it("records admin mutations automatically and supports category + search filters", async () => {
    const roster = kv();
    await putMember(roster, {
      memberId: "m_admin",
      name: "Chief TD",
      pdgaNo: "99999",
      email: "td@example.com",
      pinHash: "h",
      mustChangePin: false,
      pinVer: 1,
      isAdmin: true,
    });
    await putMember(roster, {
      memberId: "m_member",
      name: "Pat Player",
      pdgaNo: "11111",
      email: "pat@example.com",
      pinHash: "h",
      mustChangePin: false,
      pinVer: 1,
      isAdmin: false,
    });

    const env = {
      ROSTER: roster as unknown as Env["ROSTER"],
      RATELIMIT: kv() as unknown as Env["RATELIMIT"],
      DB: makeD1(),
      JWT_SECRET: "unit-test-secret-at-least-32-bytes-long!!",
      ALLOWED_ORIGINS: ORIGIN,
    } as unknown as Env;

    const adminTok = await signSession({ sub: "m_admin", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const memberTok = await signSession({ sub: "m_member", mustChangePin: false, pinVer: 1 }, env.JWT_SECRET, 3600);
    const headers = { Origin: ORIGIN, Authorization: `Bearer ${adminTok}`, "Content-Type": "application/json" };

    // Non-admin denied
    const denied = await worker.fetch(new Request("https://auth.example/admin/audit", {
      headers: { Origin: ORIGIN, Authorization: `Bearer ${memberTok}` },
    }), env);
    expect(denied.status).toBe(403);

    // Perform an admin mutation (clear passkeys) + create an announcement
    const r1 = await worker.fetch(new Request("https://auth.example/admin/members/m_member/passkeys", {
      method: "DELETE",
      headers,
    }), env);
    expect(r1.status).toBe(200);

    const r2 = await worker.fetch(new Request("https://auth.example/admin/courses", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Audit Park" }),
    }), env);
    expect(r2.status).toBe(201);

    const allRes = await worker.fetch(new Request("https://auth.example/admin/audit", { headers }), env);
    expect(allRes.status).toBe(200);
    const all = (await allRes.json()) as { entries: Array<{ actorName: string; category: string; action: string; summary: string }>; categories: string[] };
    expect(all.entries).toHaveLength(2);
    expect(all.entries[0]!.actorName).toBe("Chief TD");
    expect(all.entries[0]!.category).toBe("courses");
    expect(all.entries[1]!.category).toBe("members");
    expect(all.entries[1]!.action).toBe("DELETE /admin/members/m_member/passkeys");
    expect(all.categories).toEqual(["courses", "members"]);

    const catRes = await worker.fetch(new Request("https://auth.example/admin/audit?category=members", { headers }), env);
    const byCat = (await catRes.json()) as { entries: Array<{ category: string }> };
    expect(byCat.entries).toHaveLength(1);
    expect(byCat.entries[0]!.category).toBe("members");

    const qRes = await worker.fetch(new Request("https://auth.example/admin/audit?q=passkeys", { headers }), env);
    const byQ = (await qRes.json()) as { entries: Array<{ action: string }> };
    expect(byQ.entries).toHaveLength(1);
    expect(byQ.entries[0]!.action).toContain("passkeys");

    // Date-range filtering (from / to YYYY-MM-DD) and higher export limit
    await env.DB.prepare(
      "UPDATE admin_audit_log SET created_at = '2026-01-10 12:00:00' WHERE category = 'members'",
    ).run();
    await env.DB.prepare(
      "UPDATE admin_audit_log SET created_at = '2026-03-15 18:30:00' WHERE category = 'courses'",
    ).run();

    const fromRes = await worker.fetch(new Request("https://auth.example/admin/audit?from=2026-02-01&limit=500", { headers }), env);
    const byFrom = (await fromRes.json()) as { entries: Array<{ category: string }> };
    expect(byFrom.entries).toHaveLength(1);
    expect(byFrom.entries[0]!.category).toBe("courses");

    const toRes = await worker.fetch(new Request("https://auth.example/admin/audit?to=2026-02-01", { headers }), env);
    const byTo = (await toRes.json()) as { entries: Array<{ category: string }> };
    expect(byTo.entries).toHaveLength(1);
    expect(byTo.entries[0]!.category).toBe("members");

    const emptyRangeRes = await worker.fetch(new Request("https://auth.example/admin/audit?from=2026-04-01&to=2026-04-30", { headers }), env);
    const byEmptyRange = (await emptyRangeRes.json()) as { entries: Array<{ category: string }> };
    expect(byEmptyRange.entries).toHaveLength(0);

    // Invalid date inputs are safely ignored rather than failing the query.
    const invalidDateRes = await worker.fetch(new Request("https://auth.example/admin/audit?from=not-a-date&to=bad", { headers }), env);
    expect(invalidDateRes.status).toBe(200);
    const byInvalid = (await invalidDateRes.json()) as { entries: Array<{ category: string }> };
    expect(byInvalid.entries).toHaveLength(2);
  });
});
