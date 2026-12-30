import { describe, expect, it } from "vitest";

import worker from "../src/index.js";

const SECRET = "x".repeat(40);
const EXPECTED_SWR = "public, max-age=30, stale-while-revalidate=120";

function kv() {
  return { get: async () => null, put: async () => undefined, delete: async () => undefined };
}

function makeDb({ failTables = false } = {}) {
  function stmt(sql: string) {
    const self = {
      bind() { return self; },
      all: async () => {
        if (failTables) throw new Error("D1_ERROR: Network connection lost.");
        if (/FROM leagues/i.test(sql)) return { results: [{ id: 1, name: "Sunday League" }], success: true };
        if (/FROM events/i.test(sql)) return { results: [{ id: 2, name: "Winter Classic", status: "scheduled" }], success: true };
        if (/FROM fundraisers/i.test(sql)) return { results: [{ id: 3, title: "Course Fund" }], success: true };
        if (/FROM meetings/i.test(sql)) return { results: [{ id: 4, title: "Jan Meeting" }], success: true };
        if (/FROM store_products/i.test(sql)) return { results: [{ id: 5, name: "Buzzz", active: 1, stock_qty: 2, price_cents: 1800 }], success: true };
        if (/course_conditions/i.test(sql)) return { results: [], success: true };
        return { results: [], success: true };
      },
      first: async () => null,
      run: async () => ({ results: [], success: true }),
    };
    return self;
  }
  return { prepare: (sql: string) => stmt(sql) };
}

function makeEnv(opts?: { failTables?: boolean }) {
  return {
    ROSTER: kv(),
    RATELIMIT: kv(),
    DB: makeDb(opts),
    JWT_SECRET: SECRET,
    ALLOWED_ORIGINS: "https://gvdgclub.com",
    LIVE: undefined,
  } as unknown as Parameters<typeof worker.fetch>[1];
}

function get(path: string) {
  return new Request(`https://w${path}`, { headers: { Origin: "https://gvdgclub.com" } });
}

describe("public SWR cache headers", () => {
  it("sets short-lived SWR cache headers on read-only public catalog endpoints", async () => {
    const env = makeEnv();
    for (const path of ["/leagues", "/events", "/fundraisers", "/meetings", "/shop/products", "/course-conditions"]) {
      const res = await worker.fetch(get(path), env);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("Cache-Control"), path).toBe(EXPECTED_SWR);
    }
  });

  it("keeps live, registration, and auth-sensitive endpoints uncached", async () => {
    const env = makeEnv();
    for (const path of ["/course-traffic", "/registration/open", "/courses/1/tee-signs"]) {
      const res = await worker.fetch(get(path), env);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("Cache-Control"), path).toBe("no-store");
    }
  });

  it("returns no-store when D1 readD1OrFallback degrades to an empty array", async () => {
    const env = makeEnv({ failTables: true });
    for (const path of ["/meetings", "/leagues/schedule"]) {
      const res = await worker.fetch(get(path), env);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("Cache-Control"), path).toBe("no-store");
    }
  });
});
