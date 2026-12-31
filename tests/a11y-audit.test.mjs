import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { evaluateAccessibilityInDom, PUBLIC_LIVE_DESTINATIONS } from "../scripts/qa/a11y-audit.mjs";

test("PUBLIC_LIVE_DESTINATIONS covers all 7 public pages and live-authed-drive wires them", () => {
  assert.equal(PUBLIC_LIVE_DESTINATIONS.length, 7);
  for (const dest of PUBLIC_LIVE_DESTINATIONS) {
    assert.ok(existsSync(dest.file), `expected public page ${dest.file}`);
    assert.ok(Array.isArray(dest.text) && dest.text.length > 0, `expected text checks for ${dest.key}`);
  }
  const drive = readFileSync("scripts/qa/live-authed-drive.mjs", "utf8");
  assert.match(drive, /PUBLIC_LIVE_DESTINATIONS/);
  assert.match(drive, /auditPageAccessibility/);
  assert.match(drive, /async function drivePublic/);
  assert.match(drive, /needsAuth/);
});

test("browser QA suites and heading-hierarchy views wire WCAG AA accessibility checks", () => {
  for (const qaFile of [
    "scripts/qa/site-smoke-browser-qa.mjs",
    "scripts/qa/public-polish-browser-qa.mjs",
    "scripts/qa/member-subpages-browser-qa.mjs",
    "scripts/qa/admin-visual-polish-qa.mjs",
  ]) {
    assert.match(readFileSync(qaFile, "utf8"), /auditPageAccessibility/, `expected ${qaFile} to run auditPageAccessibility`);
  }
  assert.match(readFileSync("src/public-app/events-detail-app.js", "utf8"), /h\("h1",\s*\{\s*className:\s*"detail-title"/);
  assert.match(readFileSync("src/public-app/events-league-detail-app.js", "utf8"), /h\("h1",\s*\{\s*className:\s*"detail-title"/);
  assert.match(readFileSync("src/admin-app/auth-gate.js", "utf8"), /h\("h1",\s*\{\s*className:\s*"gate-title"/);
  assert.equal(typeof evaluateAccessibilityInDom, "function");
});
