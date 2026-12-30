import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const MAX_ENTRY_BYTES = 450 * 1024;
const ENTRY_BUNDLES = [
  "home-app/home-app.js",
  "public-app/public-app.js",
  "members-app/members-app.js",
  "score-app/score-app.js",
  "admin-app/admin-app.js",
  "tee-sign-preview-app/tee-sign-preview-app.js",
];
const APP_DIRS = [
  "home-app",
  "public-app",
  "members-app",
  "score-app",
  "admin-app",
  "tee-sign-preview-app",
];
const CHUNKED_APPS = ["public-app", "members-app", "score-app", "admin-app"];

function collectSourceMaps(dir) {
  const found = [];
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...collectSourceMaps(full));
    else if (entry.name.endsWith(".js.map")) found.push(full);
  }
  return found;
}

test("all 6 built entry bundles exist and stay under the 450 KiB budget", () => {
  for (const file of ENTRY_BUNDLES) {
    assert.ok(existsSync(file), `expected built entry bundle: ${file}`);
    const size = statSync(file).size;
    assert.ok(
      size < MAX_ENTRY_BYTES,
      `${file} is ${(size / 1024).toFixed(2)} KiB (limit ${(MAX_ENTRY_BYTES / 1024).toFixed(0)} KiB)`,
    );
  }
});

test("no .js.map files ship in built app directories", () => {
  const maps = APP_DIRS.flatMap(collectSourceMaps);
  assert.deepEqual(maps, [], `unexpected sourcemaps in built output: ${maps.join(", ")}`);
});

test("chunked apps emit sw-chunks.js referencing -v2.js hashed chunks", () => {
  for (const app of CHUNKED_APPS) {
    const manifestPath = join(app, "sw-chunks.js");
    assert.ok(existsSync(manifestPath), `missing ${manifestPath}`);
    const source = readFileSync(manifestPath, "utf8");
    const matches = source.match(/\/chunks\/[^"]+-v2\.js"/g) || [];
    assert.ok(matches.length > 0, `${manifestPath} should list at least one -v2.js chunk`);
  }
});

test("events-page-entry lazy chunk stays under 130 KiB", () => {
  const chunksDir = join("public-app", "chunks");
  const entryChunk = readdirSync(chunksDir).find((name) => /^events-page-entry-.*-v2\.js$/.test(name));
  assert.ok(entryChunk, "expected built events-page-entry chunk in public-app/chunks");
  const size = statSync(join(chunksDir, entryChunk)).size;
  assert.ok(size < 130 * 1024, `${entryChunk} is ${(size / 1024).toFixed(2)} KiB (limit 130 KiB)`);
});
