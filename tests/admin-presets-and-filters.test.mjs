import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildCloneDraft,
  buildPresetDraft,
  sanitizeClonedConfig,
} from "../src/admin-app/event-presets.js";
import { filterMembersList } from "../src/admin-app/members-list.js";

test("buildPresetDraft configures Sunday Baggers, PDGA Tournament, and Putting League", () => {
  const leagues = [
    { id: "7", label: "Sunday Baggers (2026)" },
    { id: "9", label: "Winter Putting (2027)" },
  ];
  const baggers = buildPresetDraft("sunday_baggers", "2027-01-01", leagues);
  assert.equal(baggers.openPdga, false);
  assert.equal(baggers.patch.type, "league_round");
  assert.equal(baggers.patch.format, "doubles-stroke");
  assert.equal(baggers.patch.leagueId, "7");

  const tourney = buildPresetDraft("pdga_tournament", "2027-01-01", leagues);
  assert.equal(tourney.openPdga, true);
  assert.equal(tourney.patch.type, "tournament");
  assert.equal(tourney.patch.format, "singles-stroke");

  const putting = buildPresetDraft("putting_league", "2027-01-01", leagues);
  assert.equal(putting.openPdga, false);
  assert.equal(putting.patch.format, "putting");
  assert.equal(putting.patch.leagueId, "9");
});

test("buildCloneDraft shifts dates forward and sanitizeClonedConfig forces registration_open false", () => {
  const draft = buildCloneDraft({
    id: 101,
    name: "Sunday Baggers 2026-12-27",
    type: "league_round",
    format: "doubles-stroke",
    date: "2026-12-27",
    course_id: 2,
    league_id: 7,
    notes: "Bring a partner.",
    status: "final",
  }, "2027-01-01");
  assert.equal(draft.sourceEventId, "101");
  assert.equal(draft.form.status, "scheduled");
  assert.ok(draft.form.date >= "2027-01-01");
  assert.equal(draft.form.notes, "Bring a partner.");

  const cfg = sanitizeClonedConfig({
    entry_fee_cents: 2500,
    ctp_fee_cents: 500,
    ace_fee_cents: 500,
    play_format: "singles",
    divisions: '["MPO","MA3"]',
    division_entry_fees: '{"MPO":3500}',
    division_caps: '{"MPO":18}',
    registration_open: 1,
  });
  assert.equal(cfg.registration_open, false);
  assert.equal(cfg.entry_fee_cents, 2500);
  assert.deepEqual(cfg.divisions, ["MPO", "MA3"]);
  assert.deepEqual(cfg.division_entry_fees, { MPO: 3500 });
  assert.deepEqual(cfg.division_caps, { MPO: 18 });
});

test("filterMembersList filters cleanly by pill and search query", () => {
  const members = [
    { name: "Alice", tier: "admin", isAdmin: true, lapsed: false, held: false, mustChangePin: false },
    { name: "Bob", tier: "member", isAdmin: false, lapsed: true, held: false, mustChangePin: false },
    { name: "Cara", tier: "member", isAdmin: false, lapsed: false, held: true, mustChangePin: false },
    { name: "Dan", tier: "member", isAdmin: false, lapsed: false, held: false, mustChangePin: true },
    { name: "Eve", tier: "guest", isAdmin: false, lapsed: false, held: false, mustChangePin: false },
  ];
  assert.equal(filterMembersList(members, { filter: "all" }).length, 5);
  assert.deepEqual(filterMembersList(members, { filter: "lapsed" }).map((m) => m.name), ["Bob"]);
  assert.deepEqual(filterMembersList(members, { filter: "held" }).map((m) => m.name), ["Cara"]);
  assert.deepEqual(filterMembersList(members, { filter: "no-pin" }).map((m) => m.name), ["Dan"]);
  assert.deepEqual(filterMembersList(members, { filter: "guest" }).map((m) => m.name), ["Eve"]);
  assert.deepEqual(filterMembersList(members, { filter: "admin" }).map((m) => m.name), ["Alice"]);
  assert.deepEqual(filterMembersList(members, { filter: "member", query: "da" }).map((m) => m.name), ["Dan"]);
});

test("preset and filter modules obey safety, token, and glyph invariants", () => {
  for (const file of [
    "src/admin-app/event-presets.js",
    "src/admin-app/event-form.js",
    "src/admin-app/members-list.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, `${file} invariant failed`);
  }
  const css = readFileSync("admin-polish.css", "utf8");
  assert.doesNotMatch(css.slice(css.indexOf(".admin-preset-strip")), /#[0-9a-fA-F]{3,8}\b/, "preset/filter CSS must use tokens only");
});
