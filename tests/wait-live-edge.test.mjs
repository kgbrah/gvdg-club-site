import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { checkLiveSweep, collectDistChecks, waitForLiveEdge } from "../scripts/wait-live-edge.mjs";

const SHA = "f2b192e1d0c8d7b26b8331a87c0227814d4389aa";
const OLD_SHA = "f6f51bed9636764532c4079b1ee0a405011ab4c2";
const SITE = "https://gvdgclub.com";

function fakeResponse({ status = 200, type = "text/plain", body = "" } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": type }),
    async json() { return JSON.parse(body); },
    async text() { return body; },
  };
}

test("collectDistChecks collects present HTML, CSS, entry JS, and hashed chunk files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gvdg-dist-checks-"));
  try {
    await mkdir(join(dir, "score-app", "chunks"), { recursive: true });
    await mkdir(join(dir, "members-app", "chunks"), { recursive: true });
    await writeFile(join(dir, "index.html"), "");
    await writeFile(join(dir, "score.html"), "");
    await writeFile(join(dir, "score-page.css"), "");
    await writeFile(join(dir, "tokens.css"), "");
    await writeFile(join(dir, "sw.js"), "");
    await writeFile(join(dir, "score-app", "score-app.js"), "");
    await writeFile(join(dir, "score-app", "chunks", "score-controller-B.js"), "");
    await writeFile(join(dir, "score-app", "chunks", "auth-flow-A.js"), "");
    await writeFile(join(dir, "score-app", "chunks", "ignore.txt"), "");
    await writeFile(join(dir, "members-app", "chunks", "messages-panel-Z.js"), "");

    const checks = await collectDistChecks(dir);
    assert.deepEqual(checks.htmlPaths, ["index.html", "score.html"]);
    assert.deepEqual(checks.cssPaths, ["tokens.css", "score-page.css"]);
    assert.deepEqual(checks.jsPaths, [
      "score-app/score-app.js",
      "sw.js",
      "score-app/chunks/auth-flow-A.js",
      "score-app/chunks/score-controller-B.js",
      "members-app/chunks/messages-panel-Z.js",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("checkLiveSweep fails fast when version.json still points to the old commit", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init?.method });
    if (url.includes("/version.json")) {
      return fakeResponse({ type: "application/json", body: JSON.stringify({ commit: OLD_SHA }) });
    }
    throw new Error("should not fetch assets before version.json matches");
  };

  const result = await checkLiveSweep({
    siteUrl: SITE,
    expectedSha: SHA,
    checks: { htmlPaths: ["score.html"], cssPaths: ["score-page.css"], jsPaths: ["score-app/score-app.js"] },
    fetchImpl,
  });
  assert.equal(result.ok, false);
  assert.equal(result.checked, 1);
  assert.equal(calls.length, 1);
  assert.match(result.failures[0], /version\.json: expected/);
});

test("checkLiveSweep fails fast on stale HTML build stamps without probing assets", async () => {
  const calls = [];
  const checks = {
    htmlPaths: ["score.html"],
    cssPaths: ["score-page.css"],
    jsPaths: ["score-app/chunks/score-controller-TEST.js"],
  };
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init?.method });
    if (url.includes("/version.json")) {
      return fakeResponse({ type: "application/json", body: JSON.stringify({ commit: SHA }) });
    }
    if (url.endsWith("/score.html")) {
      assert.equal(init.method, "GET");
      return fakeResponse({ type: "text/html; charset=utf-8", body: `<head><meta name="gvdg-build" content="${OLD_SHA}"></head>` });
    }
    throw new Error("should not probe CSS/JS assets before HTML build stamps match: " + url);
  };

  const result = await checkLiveSweep({ siteUrl: SITE, expectedSha: SHA, checks, fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(result.checked, 2);
  assert.equal(calls.length, 2);
  assert.equal(result.failures.length, 1);
  assert.ok(result.failures[0].includes("score.html") && result.failures[0].includes("missing build stamp"));
});

test("checkLiveSweep catches Cloudflare Pages text/html fallbacks after HTML stamps match", async () => {
  const checks = {
    htmlPaths: ["score.html"],
    cssPaths: ["score-page.css"],
    jsPaths: ["score-app/chunks/score-controller-TEST.js"],
  };
  const fetchImpl = async (url, init) => {
    if (url.includes("/version.json")) {
      return fakeResponse({ type: "application/json", body: JSON.stringify({ commit: SHA }) });
    }
    if (url.endsWith("/score.html")) {
      assert.equal(init.method, "GET");
      return fakeResponse({ type: "text/html; charset=utf-8", body: `<head><meta name="gvdg-build" content="${SHA}"></head>` });
    }
    if (url.endsWith("/score-page.css")) {
      assert.equal(init.method, "HEAD");
      return fakeResponse({ type: "text/html; charset=utf-8" });
    }
    if (url.endsWith("/score-app/chunks/score-controller-TEST.js")) {
      assert.equal(init.method, "HEAD");
      return fakeResponse({ type: "text/html; charset=utf-8" });
    }
    throw new Error("unexpected url " + url);
  };

  const result = await checkLiveSweep({ siteUrl: SITE, expectedSha: SHA, checks, fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(result.checked, 4);
  assert.equal(result.failures.length, 2);
  assert.ok(result.failures.some((line) => line.includes("score-page.css") && line.includes("expected css")));
  assert.ok(result.failures.some((line) => line.includes("score-controller-TEST.js") && line.includes("expected javascript")));
});

test("waitForLiveEdge resets consecutive count on an intermittent stale PoP and requires 2 clean sweeps", async () => {
  const checks = { htmlPaths: ["score.html"], cssPaths: ["score-page.css"], jsPaths: [] };
  const sweepResults = [true, false, true, true];
  let currentSweep = -1;
  const fetchImpl = async (url) => {
    if (url.includes("/version.json")) {
      currentSweep += 1;
      return fakeResponse({ type: "application/json", body: JSON.stringify({ commit: SHA }) });
    }
    const clean = sweepResults[currentSweep];
    if (url.endsWith("/score.html")) {
      return fakeResponse({ type: "text/html; charset=utf-8", body: `<head><meta name="gvdg-build" content="${SHA}"></head>` });
    }
    return fakeResponse({ type: clean ? "text/css; charset=utf-8" : "text/html; charset=utf-8" });
  };

  const logs = [];
  const sleeps = [];
  const result = await waitForLiveEdge({
    siteUrl: SITE,
    expectedSha: SHA,
    checks,
    requiredConsecutive: 2,
    maxAttempts: 6,
    intervalMs: 25,
    fetchImpl,
    sleepImpl: async (ms) => { sleeps.push(ms); },
    log: (line) => logs.push(line),
  });
  assert.deepEqual(result, { ok: true, attempts: 4, checked: 3 });
  assert.deepEqual(sleeps, [25, 25, 25]);
  assert.match(logs[0], /clean 1\/2/);
  assert.match(logs[1], /1 pending/);
  assert.match(logs[2], /clean 1\/2/);
  assert.match(logs[3], /clean 2\/2/);
});

test("waitForLiveEdge throws after exhausting maxAttempts", async () => {
  const fetchImpl = async () => fakeResponse({ type: "application/json", body: JSON.stringify({ commit: OLD_SHA }) });
  await assert.rejects(
    () => waitForLiveEdge({
      siteUrl: SITE,
      expectedSha: SHA,
      checks: { htmlPaths: [], cssPaths: [], jsPaths: [] },
      maxAttempts: 2,
      intervalMs: 0,
      fetchImpl,
      sleepImpl: async () => {},
      log: () => {},
    }),
    /Timed out after 2 sweeps/,
  );
});
