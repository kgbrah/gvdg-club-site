import { access, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HTML_CANDIDATES = ["index.html", "gvdg-members.html", "score.html", "admin.html"];
const CSS_CANDIDATES = [
  "tokens.css",
  "index-page.css",
  "members-base.css",
  "members-sections.css",
  "score-page.css",
  "admin-page.css",
  "events-page.css",
  "pro-shop-page.css",
  "ryder-cup-page.css",
  "blog-page.css",
  "lost-found-page.css",
];
const JS_ENTRY_CANDIDATES = [
  "home-app/home-app.js",
  "public-app/public-app.js",
  "admin-app/admin-app.js",
  "tee-sign-preview-app/tee-sign-preview-app.js",
  "members-app/members-app.js",
  "score-app/score-app.js",
  "sw.js",
];
const CHUNK_APPS = ["score-app", "members-app", "admin-app", "public-app"];

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function collectDistChecks(distDir = ".pages-dist") {
  const root = resolve(distDir);
  const htmlPaths = [];
  for (const rel of HTML_CANDIDATES) {
    if (await exists(join(root, rel))) htmlPaths.push(rel);
  }
  const cssPaths = [];
  for (const rel of CSS_CANDIDATES) {
    if (await exists(join(root, rel))) cssPaths.push(rel);
  }
  const jsPaths = [];
  for (const rel of JS_ENTRY_CANDIDATES) {
    if (await exists(join(root, rel))) jsPaths.push(rel);
  }
  for (const app of CHUNK_APPS) {
    const chunksDir = join(root, app, "chunks");
    let entries = [];
    try {
      entries = await readdir(chunksDir, { withFileTypes: true });
    } catch {
      continue;
    }
    const files = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
      .map((entry) => `${app}/chunks/${entry.name}`)
      .sort();
    jsPaths.push(...files);
  }
  return { htmlPaths, cssPaths, jsPaths };
}

function cleanSiteUrl(siteUrl) {
  return String(siteUrl || "").replace(/\/+$/, "");
}

function buildMetaNeedle(expectedSha) {
  return `<meta name="gvdg-build" content="${expectedSha}">`;
}

function contentTypeOf(res) {
  return String(res?.headers?.get?.("content-type") || "").toLowerCase();
}

export async function checkLiveSweep({
  siteUrl,
  expectedSha,
  checks,
  fetchImpl = fetch,
  timeoutMs = 10_000,
  concurrency = 12,
}) {
  const base = cleanSiteUrl(siteUrl);
  const versionUrl = `${base}/version.json?t=${Date.now()}`;
  try {
    const res = await fetchImpl(versionUrl, {
      method: "GET",
      headers: { "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    let actual = "";
    if (res.ok) {
      const data = await res.json().catch(() => null);
      actual = typeof data?.commit === "string" ? data.commit : "";
    }
    if (!res.ok || actual !== expectedSha) {
      return {
        ok: false,
        checked: 1,
        failures: [`version.json: expected ${expectedSha}, got ${actual || "none"} (HTTP ${res.status})`],
      };
    }
  } catch (error) {
    return {
      ok: false,
      checked: 1,
      failures: [`version.json: ${error instanceof Error ? error.message : String(error)}`],
    };
  }

  const htmlPaths = Array.isArray(checks?.htmlPaths) ? checks.htmlPaths : [];
  const cssPaths = Array.isArray(checks?.cssPaths) ? checks.cssPaths : [];
  const jsPaths = Array.isArray(checks?.jsPaths) ? checks.jsPaths : [];
  const needle = buildMetaNeedle(expectedSha);

  async function runTasks(tasks, handler) {
    const failures = [];
    let cursor = 0;
    const workerCount = Math.max(1, Math.min(concurrency, tasks.length || 1));
    async function worker() {
      while (cursor < tasks.length) {
        const index = cursor;
        cursor += 1;
        await handler(tasks[index], failures);
      }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return failures;
  }

  // Stage 1: verify every HTML shell already carries expectedSha before probing
  // hashed chunk URLs (so we don't hit new chunk URLs while Pages is still rolling over).
  const htmlFailures = await runTasks(htmlPaths, async (path, failures) => {
    const url = `${base}/${path}`;
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        headers: { "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const type = contentTypeOf(res);
      const body = res.ok ? await res.text() : "";
      if (!res.ok) {
        failures.push(`${path}: HTTP ${res.status}`);
      } else if (!type.includes("text/html")) {
        failures.push(`${path}: unexpected content-type "${type || "none"}"`);
      } else if (!body.includes(needle)) {
        failures.push(`${path}: missing build stamp ${expectedSha}`);
      }
    } catch (error) {
      failures.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  if (htmlFailures.length > 0) {
    return {
      ok: false,
      checked: 1 + htmlPaths.length,
      failures: htmlFailures,
    };
  }

  // Stage 2: verify all CSS, entry JS, sw.js, and chunk assets return 200 with expected MIME type.
  const assetTasks = [
    ...cssPaths.map((path) => ({ kind: "css", path })),
    ...jsPaths.map((path) => ({ kind: "js", path })),
  ];
  const assetFailures = await runTasks(assetTasks, async (task, failures) => {
    const url = `${base}/${task.path}`;
    try {
      const res = await fetchImpl(url, {
        method: "HEAD",
        headers: { "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const type = contentTypeOf(res);
      const expectedToken = task.kind === "css" ? "css" : "javascript";
      if (res.status !== 200) {
        failures.push(`${task.path}: HTTP ${res.status}`);
      } else if (!type.includes(expectedToken)) {
        failures.push(`${task.path}: expected ${expectedToken}, got "${type || "none"}"`);
      }
    } catch (error) {
      failures.push(`${task.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  return {
    ok: assetFailures.length === 0,
    checked: 1 + htmlPaths.length + assetTasks.length,
    failures: assetFailures,
  };
}

function defaultSleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export async function waitForLiveEdge({
  siteUrl,
  expectedSha,
  checks,
  requiredConsecutive = 2,
  maxAttempts = 36,
  intervalMs = 5000,
  fetchImpl = fetch,
  timeoutMs = 10_000,
  concurrency = 12,
  sleepImpl = defaultSleep,
  log = console.log,
}) {
  let consecutiveClean = 0;
  let lastResult = { ok: false, checked: 0, failures: ["no attempts run"] };

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    lastResult = await checkLiveSweep({
      siteUrl,
      expectedSha,
      checks,
      fetchImpl,
      timeoutMs,
      concurrency,
    });
    if (lastResult.ok) {
      consecutiveClean += 1;
      log(`Edge sweep ${attempt}/${maxAttempts}: OK (${lastResult.checked} assets, clean ${consecutiveClean}/${requiredConsecutive})`);
      if (consecutiveClean >= requiredConsecutive) {
        log(`Live edge serves ${expectedSha} cleanly across ${lastResult.checked} assets (${requiredConsecutive} consecutive sweeps).`);
        return { ok: true, attempts: attempt, checked: lastResult.checked };
      }
    } else {
      consecutiveClean = 0;
      const preview = lastResult.failures.slice(0, 5).join("; ");
      log(`Edge sweep ${attempt}/${maxAttempts}: ${lastResult.failures.length} pending - ${preview}`);
    }
    if (attempt < maxAttempts) {
      await sleepImpl(intervalMs);
    }
  }

  const summary = lastResult.failures.slice(0, 8).join("; ");
  throw new Error(
    `Timed out after ${maxAttempts} sweeps waiting for ${siteUrl} to serve ${expectedSha} cleanly. Last failures: ${summary}`,
  );
}

function parseArgs(argv) {
  const options = {
    distDir: ".pages-dist",
    expectedSha: process.env.EXPECTED_SHA || "",
    siteUrl: "https://gvdgclub.com",
    requiredConsecutive: 2,
    maxAttempts: 36,
    intervalMs: 5000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--dist" && next) { options.distDir = next; i += 1; }
    else if (arg === "--sha" && next) { options.expectedSha = next; i += 1; }
    else if (arg === "--site" && next) { options.siteUrl = next; i += 1; }
    else if (arg === "--consecutive" && next) { options.requiredConsecutive = Number(next); i += 1; }
    else if (arg === "--attempts" && next) { options.maxAttempts = Number(next); i += 1; }
    else if (arg === "--interval-ms" && next) { options.intervalMs = Number(next); i += 1; }
  }
  return options;
}

async function runCli() {
  const options = parseArgs(process.argv.slice(2));
  if (!/^[a-f0-9]{40}$/.test(options.expectedSha)) {
    throw new Error(`Expected a 40-character lowercase commit SHA, got "${options.expectedSha}"`);
  }
  if (!Number.isInteger(options.requiredConsecutive) || options.requiredConsecutive < 1) {
    throw new Error(`Invalid --consecutive value: ${options.requiredConsecutive}`);
  }
  if (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1) {
    throw new Error(`Invalid --attempts value: ${options.maxAttempts}`);
  }
  if (!Number.isFinite(options.intervalMs) || options.intervalMs < 0) {
    throw new Error(`Invalid --interval-ms value: ${options.intervalMs}`);
  }
  const checks = await collectDistChecks(options.distDir);
  await waitForLiveEdge({
    siteUrl: options.siteUrl,
    expectedSha: options.expectedSha,
    checks,
    requiredConsecutive: options.requiredConsecutive,
    maxAttempts: options.maxAttempts,
    intervalMs: options.intervalMs,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`::error::${message}`);
    process.exitCode = 1;
  });
}
