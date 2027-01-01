import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { searchAdminEntities } from "../src/admin-app/admin-omnibox.js";

test("searchAdminEntities finds members, events, and orders without leaking private contact fields", () => {
  const sample = {
    isAdmin: true,
    members: [
      { memberId: "m_jordan", name: "Jordan Reyes", pdgaNo: "234567", email: "jordan@secret.example", phone: "555-1212", tier: "member" },
      { memberId: "m_casey", name: "Casey Lin", pdgaNo: "987654", email: "casey@secret.example", tier: "admin" },
    ],
    events: [
      { id: 42, name: "River Park Open", date: "2027-02-14", status: "scheduled" },
      { id: 40, name: "Winter Putting Finale", date: "2026-12-20", status: "final" },
      { id: 43, name: "Jordan Charity Doubles", date: "2027-03-01", status: "live" },
    ],
    orders: [
      { id: 6, member_name: "Jordan Reyes", status: "ready" },
    ],
  };

  assert.deepEqual(searchAdminEntities("jordan", { ...sample, isAdmin: false }), []);
  assert.deepEqual(searchAdminEntities("", sample), []);

  const jordan = searchAdminEntities("jordan", sample);
  assert.equal(jordan[0].kind, "member");
  assert.equal(jordan[0].targetTab, "members");
  assert.equal(jordan[0].subtitle, "PDGA #234567 · Member");
  assert.doesNotMatch(JSON.stringify(jordan), /secret\.example|555-1212/);
  assert.ok(jordan.some((row) => row.kind === "event" && row.targetTab === "scoring" && row.eventId === "43"));
  assert.ok(jordan.some((row) => row.kind === "order" && row.orderId === "6"));

  const wallet = searchAdminEntities("jordan wallet", sample);
  assert.equal(wallet[0].kind, "member");
  assert.equal(wallet[0].targetTab, "wallets");

  const finished = searchAdminEntities("putting finale", sample);
  assert.equal(finished[0].targetTab, "results");
});

test("omnibox modules obey safety, token, and glyph invariants", () => {
  for (const file of [
    "src/shared/tool-finder.js",
    "src/admin-app/admin-omnibox.js",
    "src/admin-app/navigation.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, `${file} invariant failed`);
  }
  const css = readFileSync("admin-polish.css", "utf8");
  assert.doesNotMatch(css.slice(css.indexOf(".app-tool-kbd")), /#[0-9a-fA-F]{3,8}\b/, "omnibox CSS must use tokens only");
});
