import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { counterHandoff, counterHandoffs } from "../src/admin-app/desk-model.js";

test("counterHandoffs prioritizes ready orders, caps list length, and preserves counterHandoff", () => {
  const orders = [
    { id: 1, member_name: "Alice", status: "submitted", items: [{ name: "Zone", quantity: 1 }] },
    { id: 2, member_name: "Bob", status: "ready", items: [{ name: "Buzzz", quantity: 1 }] },
    { id: 3, member_name: "Cara", status: "processing", items: [{ name: "P2", quantity: 2 }] },
    { id: 4, member_name: "Dan", status: "ready", items: [{ name: "Rival", quantity: 1 }] },
    { id: 5, member_name: "Eve", status: "completed", items: [{ name: "Aviar", quantity: 1 }] },
  ];
  const top = counterHandoffs(orders, 3);
  assert.deepEqual(top.map((o) => o.id), [2, 4, 1]);
  assert.equal(counterHandoff(orders)?.id, 2);
  assert.deepEqual(counterHandoffs(orders, 0), []);
});

test("today triage and desk modules obey safety, token, and glyph invariants", () => {
  for (const file of [
    "src/admin-app/desk-model.js",
    "src/admin-app/today-dashboard.js",
    "src/admin-app/today-inbox-triage.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, `${file} invariant failed`);
  }
  const css = readFileSync("admin-polish.css", "utf8");
  assert.doesNotMatch(css.slice(css.indexOf(".admin-desk-head")), /#[0-9a-fA-F]{3,8}\b/, "today triage CSS must use tokens only");
});
