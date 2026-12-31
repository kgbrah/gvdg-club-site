import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { AUDIT_CSV_HEADERS, auditEntriesToCsv, csvSafeCell } from "../src/admin-app/audit-csv.js";
import { formatEventRecap } from "../src/admin-app/event-recap.js";

test("formatEventRecap builds a clean multi-division recap with CTPs, Ace Pot, and results link", () => {
  const recap = formatEventRecap({
    event: {
      id: 88,
      name: "Sunday Baggers - Meadowbrook",
      date: "2026-04-12",
      course_name: "West Meadowbrook Park",
    },
    results: [
      { id: 2, name: "Jordan Reyes", division: "MA1", place: 2, total: 54, to_par: 0 },
      { id: 1, name: "Taylor Morgan", division: "MA1", place: 1, total: 50, to_par: -4 },
      { id: 3, name: "Sam Rivera", division: "MA2", place: 1, total: 56, to_par: 2 },
      { id: 4, name: "Alex Park", division: "MA1", place: 3, total: 55, to_par: 1 },
      { id: 5, name: "Chris Lee", division: "MA1", place: 4, total: 57, to_par: 3 },
    ],
    ctps: [
      { hole: 7, division: "MA1", prize: "Star Destroyer", winner_name: "Taylor Morgan" },
      { hole: 14, division: "All", prize: "$20", winner_name: "" },
    ],
    acePot: { status: "paid_out", total_cents: 18500, winner_name: "Jordan Reyes" },
    siteUrl: "https://gvdgclub.com",
  });

  assert.match(recap, /^Sunday Baggers - Meadowbrook\n/);
  assert.match(recap, /West Meadowbrook Park/);
  assert.match(recap, /MA1:\n  #1 Taylor Morgan - 50 \(-4\)\n  #2 Jordan Reyes - 54 \(E\)\n  #3 Alex Park - 55 \(\+1\)/);
  assert.ok(!recap.includes("Chris Lee"), "caps each division at top 3 by default");
  assert.match(recap, /MA2:\n  #1 Sam Rivera - 56 \(\+2\)/);
  assert.match(recap, /CTPs:\n  Hole 7 \(MA1\): Taylor Morgan \(Star Destroyer\)/);
  assert.ok(!recap.includes("Hole 14"), "skips unawarded CTPs");
  assert.match(recap, /Ace Pot: Paid out \(\$185\) to Jordan Reyes/);
  assert.match(recap, /Full results: https:\/\/gvdgclub\.com\/events\.html#event\/88$/);
});

test("formatEventRecap handles single unnamed division, carried ace pot, and unsafe siteUrl fallback", () => {
  const recap = formatEventRecap({
    event: { id: "99", name: "Glow Round" },
    results: [{ id: 1, name: "Avery Brooks", place: 1, total: 51, to_par: -3 }],
    acePot: { status: "carried", total_cents: 7250 },
    siteUrl: "javascript:alert(1)",
  });
  assert.match(recap, /Top finishers:\n  #1 Avery Brooks - 51 \(-3\)/);
  assert.match(recap, /Ace Pot: \$72\.50 carried to next event/);
  assert.match(recap, /Full results: https:\/\/gvdgclub\.com\/events\.html#event\/99$/);
});

test("auditEntriesToCsv protects against CSV formula injection and quotes RFC 4180 cells", () => {
  assert.equal(csvSafeCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(csvSafeCell("+1+1"), "'+1+1");
  assert.equal(csvSafeCell("-10"), "'-10");
  assert.equal(csvSafeCell("@SUM(A1:A2)"), "'@SUM(A1:A2)");
  assert.equal(csvSafeCell(" =HYPERLINK(\"https://evil\")"), "\"' =HYPERLINK(\"\"https://evil\"\")\"");
  assert.equal(csvSafeCell("Line 1,\n\"quoted\""), "\"Line 1,\n\"\"quoted\"\"\"");

  const csv = auditEntriesToCsv([
    {
      id: 42,
      createdAt: "2026-04-12 14:20:00",
      actorId: "m_admin",
      actorName: "Chief, TD",
      category: "events",
      action: "POST /admin/events",
      targetId: "88",
      summary: "=Created \"Spring Open\"",
    },
  ]);
  const [header, row] = csv.trimEnd().split("\r\n");
  assert.equal(header, AUDIT_CSV_HEADERS.join(","));
  assert.equal(
    row,
    '42,2026-04-12 14:20:00,m_admin,"Chief, TD",events,POST /admin/events,88,"\'=Created ""Spring Open"""',
  );
});

test("Track 4 UI components wire recap copy, homepage conditions strip, and audit date filter + CSV cleanly", () => {
  const scoringPanel = readFileSync("src/admin-app/scoring-panel.js", "utf8");
  assert.match(scoringPanel, /AdminEventResultsTable,\s*\{\s*event:\s*selected,\s*eventId:\s*state\.eventId\s*\}/);

  const resultsEditor = readFileSync("src/admin-app/scoring-results-editor.js", "utf8");
  assert.match(resultsEditor, /formatEventRecap/);
  assert.match(resultsEditor, /data-admin-copy-recap/);
  assert.match(resultsEditor, /Copy recap/);

  const homeCourses = readFileSync("src/home-app/courses-app.js", "utf8");
  assert.match(homeCourses, /homeConditionRows/);
  assert.match(homeCourses, /data-home-conditions-strip/);
  assert.match(homeCourses, /Today's course conditions/);

  const auditPanel = readFileSync("src/admin-app/audit-log-panel.js", "utf8");
  assert.match(auditPanel, /aria-label":\s*"From date"/);
  assert.match(auditPanel, /aria-label":\s*"To date"/);
  assert.match(auditPanel, /auditEntriesToCsv/);
  assert.match(auditPanel, /revokeObjectURL/);
  assert.doesNotMatch(auditPanel, /appendChild|innerHTML/);

  for (const file of [
    "src/admin-app/event-recap.js",
    "src/admin-app/audit-csv.js",
    "src/admin-app/scoring-results-editor.js",
    "src/admin-app/audit-log-panel.js",
    "src/home-app/courses-app.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /[☰✕🔒🌙☀️🏆⚠⏱]/, `no forbidden glyphs in ${file}`);
  }
});
