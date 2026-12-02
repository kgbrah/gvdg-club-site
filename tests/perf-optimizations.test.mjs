import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import test from "node:test";

import { DOUBLES_LEAGUE_DATA } from "../src/members-app/doubles-league-data.js";
import { clusterPlayerNames } from "../src/shared/player-identity.js";
import { fetchPublicJson, invalidatePublicApiCache } from "../src/public-app/public-api.js";
import { adminRequest, invalidateAdminApiCache } from "../src/admin-app/admin-api.js";
import { invalidateMemberApiCache, requestJson } from "../src/members-app/api.js";

test("clusterPlayerNames runs fast on full doubles league dataset and clusters variants accurately", () => {
  const names = (DOUBLES_LEAGUE_DATA.leaderboard || []).map((row) => row.n);
  assert.ok(names.length >= 250, `expected >= 250 players in DOUBLES_LEAGUE_DATA, got ${names.length}`);

  // Warmup once, then measure.
  const first = clusterPlayerNames(names);
  const t0 = performance.now();
  const map = clusterPlayerNames(names);
  const elapsedMs = performance.now() - t0;

  assert.equal(map.size, first.size);
  assert.ok(map.size >= names.length, "every unique player name should map to a cluster");
  // Previously ~418ms on desktop due to O(N^2) NFKD normalization per pair; optimized should be <50ms.
  assert.ok(elapsedMs < 100, `clusterPlayerNames took ${elapsedMs.toFixed(1)}ms (expected <100ms)`);

  // Verify spelling/initial/alias clustering semantics still hold.
  const sample = clusterPlayerNames(["John Smith", "John S.", "John S", "Michael Doe", "Mike Doe", "Bob Jones"]);
  assert.equal(sample.get("John Smith"), sample.get("John S."));
  assert.equal(sample.get("John Smith"), sample.get("John S"));
  assert.equal(sample.get("Michael Doe"), sample.get("Mike Doe"));
  assert.notEqual(sample.get("John Smith"), sample.get("Bob Jones"));
});

test("fetchPublicJson deduplicates in-flight GETs, caches responses, and invalidates cleanly", async () => {
  invalidatePublicApiCache();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    return new Response(JSON.stringify({ ok: true, calls, url }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    // Concurrent calls share 1 fetch
    const [a, b] = await Promise.all([
      fetchPublicJson("https://example.test", "/events?limit=10"),
      fetchPublicJson("https://example.test", "/events?limit=10"),
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(a, b);

    // Repeat call within TTL hits cache
    const c = await fetchPublicJson("https://example.test", "/events?limit=10");
    assert.equal(calls, 1);
    assert.equal(c.calls, 1);

    // Live endpoints bypass cache
    await fetchPublicJson("https://example.test", "/events/42/live");
    await fetchPublicJson("https://example.test", "/events/42/live");
    assert.equal(calls, 3);

    // Explicit invalidation forces refetch
    invalidatePublicApiCache("/events");
    const d = await fetchPublicJson("https://example.test", "/events?limit=10");
    assert.equal(calls, 4);
    assert.equal(d.calls, 4);
  } finally {
    invalidatePublicApiCache();
    globalThis.fetch = originalFetch;
  }
});

test("adminRequest caches GETs and invalidates automatically after writes", async () => {
  invalidateAdminApiCache();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    calls += 1;
    return new Response(JSON.stringify({ calls, method: init?.method || "GET" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const r1 = await adminRequest("/admin/workdays", { token: "tok-a" });
    const d1 = await r1.json();
    // Allow async clone().text() cache write microtask to settle
    await new Promise((resolve) => setTimeout(resolve, 10));
    const r2 = await adminRequest("/admin/workdays", { token: "tok-a" });
    const d2 = await r2.json();
    assert.equal(calls, 1);
    assert.equal(d1.calls, 1);
    assert.equal(d2.calls, 1);

    // Write mutation invalidates cached GETs
    await adminRequest("/admin/workdays", { method: "POST", body: { title: "Cleanup" }, token: "tok-a" });
    assert.equal(calls, 2);

    const r3 = await adminRequest("/admin/workdays", { token: "tok-a" });
    const d3 = await r3.json();
    assert.equal(calls, 3);
    assert.equal(d3.calls, 3);
  } finally {
    invalidateAdminApiCache();
    globalThis.fetch = originalFetch;
  }
});

test("members requestJson caches eligible GETs per token and invalidates on write", async () => {
  invalidateMemberApiCache();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    calls += 1;
    return new Response(JSON.stringify({ calls, auth: init?.headers?.Authorization || "" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const d1 = await requestJson("/leagues/current", { token: "member-1" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const d2 = await requestJson("/leagues/current", { token: "member-1" });
    assert.equal(calls, 1);
    assert.equal(d1.calls, 1);
    assert.equal(d2.calls, 1);

    // Different token does not reuse previous user's cache entry
    const d3 = await requestJson("/leagues/current", { token: "member-2" });
    assert.equal(calls, 2);
    assert.equal(d3.calls, 2);

    // Non-GET write invalidates mutable member cache entries
    await requestJson("/workdays/1/signup", { method: "POST", body: {}, token: "member-2" });
    assert.equal(calls, 3);
    const d4 = await requestJson("/leagues/current", { token: "member-2" });
    assert.equal(calls, 4);
    assert.equal(d4.calls, 4);
  } finally {
    invalidateMemberApiCache();
    globalThis.fetch = originalFetch;
  }
});
