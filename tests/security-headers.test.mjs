import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("_headers enforces strict CSP, COOP, and pins every inline script hash", () => {
  const headers = readFileSync("_headers", "utf8");
  assert.match(headers, /X-Frame-Options:\s*DENY/);
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headers, /Referrer-Policy:\s*strict-origin-when-cross-origin/);
  assert.match(headers, /Cross-Origin-Opener-Policy:\s*same-origin-allow-popups/);
  assert.doesNotMatch(headers, /Content-Security-Policy-Report-Only:/);

  const csp = headers.match(/Content-Security-Policy:\s*([^\n]+)/)?.[1] || "";
  assert.ok(csp.includes("default-src 'self'"), "CSP defines default-src");
  assert.ok(csp.includes("script-src 'self'"), "CSP defines script-src");
  assert.ok(csp.includes("frame-ancestors 'none'"), "CSP defines frame-ancestors");
  assert.ok(csp.includes("object-src 'none'"), "CSP defines object-src");
  assert.ok(csp.includes("base-uri 'self'"), "CSP defines base-uri");
  assert.ok(csp.includes("https://static.cloudflareinsights.com"), "CSP allows Cloudflare Insights beacon script");
  assert.ok(csp.includes("https://cloudflareinsights.com"), "CSP allows Cloudflare Insights connect");
  assert.match(csp, /media-src[^;]*https:\/\/auth\.gvdgclub\.com/, "CSP media-src allows Worker media playback");

  assert.ok(existsSync("404.html"), "root 404.html must exist to disable Cloudflare Pages SPA 200 HTML fallback");
  for (const app of ["members-app", "public-app", "score-app", "admin-app"]) {
    const chunkBlock = new RegExp(`/${app}/chunks/\\*\\s*\\n\\s*! Cache-Control\\s*\\n\\s*Cache-Control:\\s*public,\\s*max-age=31536000,\\s*s-maxage=300,\\s*immutable`);
    assert.match(headers, chunkBlock, `${app}/chunks/* must cap shared CDN edge cache with s-maxage=300`);
  }

  const htmlFiles = readdirSync(".").filter((f) => f.endsWith(".html")).sort();
  for (const file of htmlFiles) {
    const html = readFileSync(file, "utf8");
    for (const match of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const attrs = match[1].trim();
      const body = match[2];
      if (attrs === 'type="application/ld+json"') {
        const parsed = JSON.parse(body);
        assert.equal(parsed["@context"], "https://schema.org", `${file} JSON-LD must declare https://schema.org @context`);
        assert.equal(typeof parsed["@type"], "string", `${file} JSON-LD must declare a string @type`);
        continue;
      }
      const hash = "sha256-" + createHash("sha256").update(body, "utf8").digest("base64");
      assert.ok(csp.includes(`'${hash}'`), `${file} inline script hash '${hash}' must be listed in _headers CSP`);
    }
  }
});

test("GitHub Actions workflows use Node 24 compatible major action versions", () => {
  const files = readdirSync(".github/workflows").filter((f) => f.endsWith(".yml")).sort();
  assert.ok(files.length > 0);
  for (const file of files) {
    const text = readFileSync(`.github/workflows/${file}`, "utf8");
    assert.doesNotMatch(text, /actions\/checkout@v[1-4]\b/, `${file} still uses legacy actions/checkout`);
    assert.doesNotMatch(text, /actions\/setup-node@v[1-4]\b/, `${file} still uses legacy actions/setup-node`);
    assert.doesNotMatch(text, /actions\/upload-artifact@v[1-4]\b/, `${file} still uses legacy actions/upload-artifact`);
    assert.doesNotMatch(text, /actions\/setup-java@v[1-4]\b/, `${file} still uses legacy actions/setup-java`);
    assert.doesNotMatch(text, /cloudflare\/wrangler-action@v[1-3]\b/, `${file} still uses legacy wrangler-action`);
  }
});

test("live-authed-drive monitors enforced CSP headers and securitypolicyviolation events", () => {
  const drive = readFileSync("scripts/qa/live-authed-drive.mjs", "utf8");
  assert.match(drive, /securitypolicyviolation/);
  assert.match(drive, /__gvdgCspViolations/);
  assert.match(drive, /content-security-policy/);
  assert.match(drive, /content-security-policy-report-only/);
});

test("CI shards member/admin QA and waits for edge propagation with diagnostics", () => {
  const deploy = readFileSync(".github/workflows/deploy-staging.yml", "utf8");
  const deployIdx = deploy.indexOf("pages deploy .pages-dist");
  const waitIdx = deploy.indexOf("Wait for live edge propagation");
  const e2eIdx = deploy.indexOf("qa:staging-live-scoring");
  assert.ok(deployIdx > 0 && waitIdx > deployIdx && e2eIdx > waitIdx, "edge wait must sit between pages deploy and post-deploy E2E");
  assert.match(deploy, /node scripts\/wait-live-edge\.mjs --dist \.pages-dist --sha "\$EXPECTED_SHA" --site https:\/\/gvdgclub\.com/);
  assert.match(deploy, /EXPECTED_SHA:\s*\$\{\{\s*github\.sha\s*\}\}/);

  const edgeWait = readFileSync("scripts/wait-live-edge.mjs", "utf8");
  assert.match(edgeWait, /version\.json\?t=/);
  assert.match(edgeWait, /gvdg-build/);
  assert.match(edgeWait, /"css"/);
  assert.match(edgeWait, /"javascript"/);
  assert.match(edgeWait, /chunks/);

  const liveE2e = readFileSync("scripts/qa/staging-live-scoring-e2e.mjs", "utf8");
  assert.match(liveE2e, /page\.on\("requestfailed"/);
  assert.match(liveE2e, /page\.on\("response"/);
  assert.match(liveE2e, /Body text \(first 1000 chars\):/);

  const verify = readFileSync(".github/workflows/verify-platform.yml", "utf8");
  assert.match(verify, /^\s{2}qa-members:/m);
  assert.match(verify, /^\s{2}qa-admin-pwa:/m);
  assert.doesNotMatch(verify, /^\s{2}qa-members-admin-pwa:/m);
  const scripts = [...verify.matchAll(/node scripts\/qa\/([\w.-]+\.mjs)/g)].map((m) => m[1]);
  assert.equal(scripts.length, 29, `expected 29 QA scripts (28 Chromium + iphone WebKit) in verify-platform.yml, got ${scripts.length}`);
  assert.equal(new Set(scripts).size, 29, "verify-platform.yml should not duplicate QA scripts");

  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(pkg.scripts.doctor, /--blocking error\b/);
});
