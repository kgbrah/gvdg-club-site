import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/env.js";
import { D1KV } from "../src/d1kv.js";
import { kvRateLimited } from "../src/kv-rate-limit.js";
import { putMember } from "../src/roster.js";
import { hashPin } from "../src/crypto.js";
import { signSession } from "../src/jwt.js";
import {
  MAX_PASSKEYS_PER_MEMBER,
  addCredential,
  getCredentials,
  updateCredentialCounter,
} from "../src/webauthn.js";
import { parseNwsObservation } from "../src/weather.js";
import { pointsPerThrow, solveSsa } from "../src/rating-engine.js";
import { PDGA_ATTRIBUTION } from "../src/pdga-api.js";

const SECRET = "unit-test-secret-at-least-32-bytes-long!!";
const ORIGIN = "https://gvdgclub.com";

function makeTrackingKV() {
  const m = new Map<string, string>();
  let puts = 0;
  return {
    rows: m,
    puts: () => puts,
    resetPuts: () => { puts = 0; },
    get: async (k: string) => (m.has(k) ? m.get(k)! : null),
    put: async (k: string, v: string) => { puts += 1; m.set(k, v); },
    delete: async (k: string) => { m.delete(k); },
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
  return { raw: sqlite, prepare };
}

async function setupEnv() {
  const db = await makeFullDb();
  const roster = makeTrackingKV();
  await putMember(roster as never, {
    memberId: "m_admin",
    name: "Admin User",
    pdgaNo: "1",
    pinHash: await hashPin("4821"),
    mustChangePin: false,
    isAdmin: true,
  });
  await putMember(roster as never, {
    memberId: "m_p1",
    name: "Alice Player",
    pdgaNo: "1001",
    pinHash: await hashPin("4821"),
    mustChangePin: false,
  });
  roster.resetPuts();
  const env = {
    ROSTER: roster,
    RATELIMIT: new D1KV(db as unknown as D1Database, "ratelimit"),
    RATELIMIT_BACKEND: "d1",
    DB: db,
    JWT_SECRET: SECRET,
    ALLOWED_ORIGINS: ORIGIN,
    SESSION_TTL_SEC: "900",
    RP_ID: "gvdgclub.com",
    RP_NAME: "GVDG Club",
    EXPECTED_ORIGIN: "https://gvdgclub.com,https://www.gvdgclub.com",
  } as unknown as Env;
  const adminToken = await signSession({ sub: "m_admin", mustChangePin: false }, SECRET, 900);
  const p1Token = await signSession({ sub: "m_p1", mustChangePin: false }, SECRET, 900);
  return { env, db, roster, adminToken, p1Token };
}

async function call(env: Env, path: string, init: { method?: string; token?: string; body?: unknown; ip?: string } = {}) {
  const headers: Record<string, string> = { Origin: ORIGIN };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.ip) headers["CF-Connecting-IP"] = init.ip;
  const res = await worker.fetch(
    new Request(`https://w${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    }),
    env,
  );
  const data = (await res.json().catch(() => null)) as any;
  return { status: res.status, data, headers: res.headers };
}

describe("Batch D hardening: D1 preferences, atomic rate limits, passkeys, PDGA, weather & ratings", () => {
  it("persists /me/dashboard-theme and /me/disc-color in D1 member_preferences with zero KV writes and cleans up on member delete", async () => {
    const { env, db, roster, adminToken, p1Token } = await setupEnv();
    const tokens = {
      primary: "#1e5631",
      "primary-strong": "#143d22",
      secondary: "#d97706",
      accent: "#38bdf8",
      green: "#16a34a",
      "bg-primary": "#0f172a",
      "bg-secondary": "#1e293b",
      "bg-tertiary": "#334155",
      "border-color": "#475569",
      "text-primary": "#f8fafc",
      "text-secondary": "#cbd5e1",
      "text-tertiary": "#94a3b8",
      "text-muted": "#64748b",
      "secondary-text": "#e2e8f0",
    };

    const putTheme = await call(env, "/me/dashboard-theme", {
      method: "PUT",
      token: p1Token,
      body: { mode: "dark", extractMode: "normal", tokens },
    });
    expect(putTheme.status).toBe(200);
    const putColor = await call(env, "/me/disc-color", {
      method: "PUT",
      token: p1Token,
      body: { discColor: "teal" },
    });
    expect(putColor.status).toBe(200);
    // Zero Workers KV writes spent on preference updates!
    expect(roster.puts()).toBe(0);

    const gotTheme = await call(env, "/me/dashboard-theme", { token: p1Token });
    expect(gotTheme.data.theme?.tokens?.primary).toBe("#1e5631");
    const gotColor = await call(env, "/me/disc-color", { token: p1Token });
    expect(gotColor.data.discColor).toBe("teal");

    // Removing the member cleans up D1 member_preferences rows.
    const removed = await call(env, "/admin/members/remove", {
      method: "POST",
      token: adminToken,
      body: { memberId: "m_p1" },
    });
    expect(removed.status).toBe(200);
    const remaining = db.raw.prepare("SELECT COUNT(*) AS n FROM member_preferences WHERE member_id = 'm_p1'").get() as { n: number };
    expect(remaining.n).toBe(0);
  });

  it("D1KV.increment enforces exact atomic rate limits and resets after window expiry", async () => {
    const { env, db } = await setupEnv();
    const d1kv = env.RATELIMIT as unknown as D1KV;

    // 3 allowed within limit=3, 4th blocked
    expect(await kvRateLimited(env, "burst:test", 3, 60)).toBe(false);
    expect(await kvRateLimited(env, "burst:test", 3, 60)).toBe(false);
    expect(await kvRateLimited(env, "burst:test", 3, 60)).toBe(false);
    expect(await kvRateLimited(env, "burst:test", 3, 60)).toBe(true);

    // Expire the row and confirm counter atomically resets to 1
    db.raw.prepare("UPDATE kv_store SET expires_at = ? WHERE ns = 'ratelimit' AND key = 'burst:test'").run(Date.now() - 1000);
    expect(await d1kv.increment("burst:test", 60)).toBe(1);
  });

  it("enforces passkey cap, skips unchanged counter KV writes, and supports member & admin passkey revocation", async () => {
    const { env, roster, adminToken, p1Token } = await setupEnv();

    for (let i = 0; i < MAX_PASSKEYS_PER_MEMBER; i++) {
      const added = await addCredential(roster as never, "m_p1", {
        id: `cred_${i}`,
        publicKey: `pk_${i}`,
        counter: 0,
        transports: ["internal"],
      });
      expect(added.ok).toBe(true);
    }
    const overCap = await addCredential(roster as never, "m_p1", {
      id: "cred_overflow",
      publicKey: "pk_overflow",
      counter: 0,
    });
    expect(overCap).toEqual({ ok: false, error: "too_many_passkeys" });

    // Synced passkeys often report counter=0 every sign-in: unchanged counter skips ROSTER.put.
    roster.resetPuts();
    await updateCredentialCounter(roster as never, "m_p1", "cred_0", 0);
    expect(roster.puts()).toBe(0);
    await updateCredentialCounter(roster as never, "m_p1", "cred_0", 5);
    expect(roster.puts()).toBe(1);

    // Member lists and revokes one passkey
    const listed = await call(env, "/me/passkeys", { token: p1Token });
    expect(listed.status).toBe(200);
    expect(listed.data.passkeys).toHaveLength(MAX_PASSKEYS_PER_MEMBER);

    const delOne = await call(env, "/me/passkeys/cred_0", { method: "DELETE", token: p1Token });
    expect(delOne.status).toBe(200);
    expect(await getCredentials(roster as never, "m_p1")).toHaveLength(MAX_PASSKEYS_PER_MEMBER - 1);

    // Admin clears all remaining passkeys for recovery
    const delAll = await call(env, "/admin/members/m_p1/passkeys", { method: "DELETE", token: adminToken });
    expect(delAll.status).toBe(200);
    expect(await getCredentials(roster as never, "m_p1")).toHaveLength(0);
  });

  it("includes PDGA attribution and IP rate limiting on GET /pdga-events", async () => {
    const { env } = await setupEnv();
    const res = await call(env, "/pdga-events?lat=35.6127&lng=-77.3664", { ip: "198.51.100.42" });
    expect(res.status).toBe(200);
    expect(res.data.attribution).toBe(PDGA_ATTRIBUTION);

    // Exhaust the 30/min per-IP limit (1 already used above)
    for (let i = 0; i < 29; i++) {
      const ok = await call(env, "/pdga-events?lat=35.6127&lng=-77.3664", { ip: "198.51.100.42" });
      expect(ok.status).toBe(200);
    }
    const blocked = await call(env, "/pdga-events?lat=35.6127&lng=-77.3664", { ip: "198.51.100.42" });
    expect(blocked.status).toBe(429);
    expect(blocked.data.error).toBe("rate_limited");
  });

  it("converts NWS WMO m_s-1 and kt wind unitCodes accurately and falls back to windChill", () => {
    const msObs = parseNwsObservation({
      properties: {
        timestamp: "2026-12-20T14:00:00+00:00",
        textDescription: "Mostly Cloudy",
        temperature: { value: 2 },
        heatIndex: { value: null },
        windChill: { value: -3 },
        relativeHumidity: { value: 60 },
        windDirection: { value: 315 },
        windSpeed: { value: 10, unitCode: "wmoUnit:m_s-1" },
        windGust: { value: 20, unitCode: "wmoUnit:kt" },
        precipitationLastHour: { value: 0 },
      },
    }, "2026-12-20T14:01:00.000Z");

    expect(msObs).not.toBeNull();
    // 10 m/s = 22.369 mph -> 22.4; 20 kt = 23.016 mph -> 23.0; -3 C = 26.6 F
    expect(msObs!.windSpeedMph).toBeCloseTo(22.4, 1);
    expect(msObs!.windGustMph).toBeCloseTo(23.0, 1);
    expect(msObs!.apparentTemperatureF).toBeCloseTo(26.6, 1);
  });

  it("scales pointsPerThrow and solveSsa correctly for 9-hole layouts", () => {
    const ppt18 = pointsPerThrow(54, 18);
    const ppt9 = pointsPerThrow(27, 9);
    // A 9-hole round with half the SSA has 2x points per throw compared to the equivalent 18-hole layout
    expect(ppt9).toBeCloseTo(ppt18 * 2, 4);

    const solved9 = solveSsa(
      [
        { score: 27, rating: 1000 },
        { score: 30, rating: 940 },
        { score: 33, rating: 880 },
      ],
      9,
    );
    expect(solved9).not.toBeNull();
    expect(solved9!.ssa).toBeCloseTo(27, 0);
    expect(solved9!.ppt).toBeGreaterThan(15);
  });
});
