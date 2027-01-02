import assert from "node:assert/strict";
import test from "node:test";

import {
  caddieTagLabel,
  holeHasCaddieInfo,
  parseBulkHoleDistances,
  sanitizeCaddieNote,
  sanitizeCaddieTags,
} from "../src/shared/caddie-book.js";

test("sanitizeCaddieTags deduplicates valid tags and drops unknown entries", () => {
  assert.deepEqual(sanitizeCaddieTags(["OB", "mando", "ob", "laser", "drop_zone"]), ["ob", "mando", "drop_zone"]);
  assert.deepEqual(sanitizeCaddieTags(null), []);
  assert.equal(caddieTagLabel("drop_zone"), "Drop zone");
});

test("sanitizeCaddieNote cleans control characters and enforces length limit", () => {
  assert.equal(sanitizeCaddieNote("  Road\n\tis OB  "), "Road is OB");
  assert.equal(sanitizeCaddieNote("   "), null);
  assert.equal(sanitizeCaddieNote("a".repeat(350)).length, 280);
  assert.equal(holeHasCaddieInfo({ caddie_tags: ["ob"] }), true);
  assert.equal(holeHasCaddieInfo({ caddie_note: "Play safe left" }), true);
  assert.equal(holeHasCaddieInfo({}), false);
});

test("parseBulkHoleDistances handles labeled lines, Hole prefixes, and plain lists", () => {
  const labeled = parseBulkHoleDistances("1: 297\nHole 2 - 345 ft\nH3=412", 18);
  assert.equal(labeled.matched, 3);
  assert.equal(labeled.updates.get(1), 297);
  assert.equal(labeled.updates.get(2), 345);
  assert.equal(labeled.updates.get(3), 412);

  const plain = parseBulkHoleDistances("250, 310, 405\n198", 18);
  assert.equal(plain.matched, 4);
  assert.equal(plain.updates.get(1), 250);
  assert.equal(plain.updates.get(4), 198);

  const empty = parseBulkHoleDistances("no numbers here", 18);
  assert.equal(empty.matched, 0);
});
