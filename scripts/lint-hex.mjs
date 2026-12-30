#!/usr/bin/env node
// Ratcheting hex-color lint. Raw hex belongs in tokens.css (the single source of truth); everywhere
// else it's drift waiting to happen. Hard-failing on the whole existing backlog would block every
// deploy, so instead we RATCHET: each page has a baseline count in hex-baseline.json and the lint fails
// only when a file EXCEEDS its baseline (i.e. NEW hardcoded hex was added). Clean hex out of a file and
// lower its baseline with `--update`; the number only ratchets down.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = join(ROOT, "hex-baseline.json");
const HEX = /#[0-9a-fA-F]{3,8}\b/g;

// Count raw hex inside <style>…</style> of each HTML page and full text of root *.css files
// (tokens.css is the sanctioned home for hex, skip it).
function countHexInHtml(html) {
  let n = 0;
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) n += (m[1].match(HEX) || []).length;
  return n;
}

function countHexInCss(css) {
  return (css.match(HEX) || []).length;
}

const rootEntries = readdirSync(ROOT).sort();
const htmlFiles = rootEntries.filter((f) => f.endsWith(".html"));
const cssFiles = rootEntries.filter((f) => f.endsWith(".css") && f !== "tokens.css");
const counts = Object.fromEntries([
  ...htmlFiles.map((f) => [f, countHexInHtml(readFileSync(join(ROOT, f), "utf8"))]),
  ...cssFiles.map((f) => [f, countHexInCss(readFileSync(join(ROOT, f), "utf8"))]),
]);

if (process.argv.includes("--update")) {
  writeFileSync(BASELINE, JSON.stringify(counts, null, 2) + "\n");
  console.log("hex-lint: baseline updated ->", BASELINE);
  process.exit(0);
}

let baseline = {};
try { baseline = JSON.parse(readFileSync(BASELINE, "utf8")); } catch { /* first run: treat as all-zero */ }

const regressions = [];
for (const [f, n] of Object.entries(counts)) {
  const max = baseline[f] ?? 0;
  if (n > max) {
    const scope = f.endsWith(".css") ? "raw hex" : "raw hex in <style>";
    regressions.push(`  ${f}: ${n} ${scope} (baseline ${max}) — move new colors into tokens.css`);
  }
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);
if (regressions.length) {
  console.error(`hex-lint FAILED — hardcoded hex increased (total debt ${total}):`);
  console.error(regressions.join("\n"));
  process.exit(1);
}
console.log(`hex-lint OK — no new hardcoded hex (existing debt ${total}, ratcheting down).`);
