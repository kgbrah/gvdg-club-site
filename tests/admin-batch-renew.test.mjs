import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { isMemberRenewable, partitionBatchRenewIds } from "../src/admin-app/members-list.js";

test("isMemberRenewable allows only non-guest, non-held members with a renewalYear and memberId", () => {
  assert.equal(isMemberRenewable({ memberId: "m_1", tier: "member", held: false, renewalYear: 2027 }), true);
  assert.equal(isMemberRenewable({ memberId: "m_a", tier: "admin", held: false, renewalYear: 2027 }), true);
  assert.equal(isMemberRenewable({ memberId: "m_g", tier: "guest", held: false, renewalYear: 2027 }), false);
  assert.equal(isMemberRenewable({ memberId: "m_h", tier: "member", held: true, renewalYear: 2027 }), false);
  assert.equal(isMemberRenewable({ memberId: "m_n", tier: "member", held: false, renewalYear: null }), false);
  assert.equal(isMemberRenewable({ memberId: "", tier: "member", held: false, renewalYear: 2027 }), false);
});

test("partitionBatchRenewIds deduplicates, trims, drops blanks, and chunks at size 25", () => {
  const input = [
    " m_1 ",
    "",
    "m_1",
    ...Array.from({ length: 28 }, (_, i) => `m_${i + 2}`),
  ];
  const chunks = partitionBatchRenewIds(input, 25);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].length, 25);
  assert.equal(chunks[1].length, 4);
  assert.equal(chunks[0][0], "m_1");
  assert.equal(chunks[1][3], "m_29");
  assert.deepEqual(partitionBatchRenewIds([]), []);
});

test("batch renew CSS stays token-only without hardcoded hex colors", () => {
  const css = readFileSync(new URL("../admin-polish.css", import.meta.url), "utf8");
  const idx = css.indexOf("/* Batch renewal controls");
  assert.ok(idx > 0);
  const section = css.slice(idx);
  assert.equal(/#[0-9a-f]{3,8}/i.test(section), false);
});
