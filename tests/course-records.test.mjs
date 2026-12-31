import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildCoursePersonalBests } from "../src/members-app/course-records.js";

test("buildCoursePersonalBests normalizes courses, separates layouts, mixes event and casual rounds, and sorts", () => {
  const results = [
    { event_id: 101, course_name: "West Meadowbrook Park", layout_name: "Longs", event_date: "2026-08-01", to_par: -3, total: 55 },
    { event_id: 102, course_name: "  west  meadowbrook park ", layout_name: "longs", event_date: "2026-09-10", to_par: -3, total: 55 },
    { event_id: 103, course_name: "West Meadowbrook Park", layout_name: "Shorts", event_date: "2026-07-04", to_par: -5, total: 49 },
    { event_id: 104, course_name: "Empty Score Course", to_par: null, total: null },
    { event_id: 105, course_name: "   ", to_par: -2, total: 52 },
  ];
  const casual = [
    { round_code: "R-123", course_name: "West Meadowbrook Park", layout_name: "Longs", finalized_at: "2026-10-15T18:00:00Z", to_par: -6, total: 52 },
    { round_code: "R-456", course_name: "ECU Campus", layout_name: "", finalized_at: "2026-11-01", to_par: null, total: 54 },
  ];

  const rows = buildCoursePersonalBests(results, casual);
  assert.equal(rows.length, 3);

  // Sorted by rounds DESC, then bestToPar ASC (nulls last), then courseName ASC.
  assert.equal(rows[0].courseName, "West Meadowbrook Park");
  assert.equal(rows[0].layoutName, "Longs");
  assert.equal(rows[0].rounds, 3);
  assert.equal(rows[0].bestToPar, -6);
  assert.equal(rows[0].bestTotal, 52);
  assert.equal(rows[0].avgToPar, -4);
  assert.equal(rows[0].bestDate, "2026-10-15");
  assert.match(rows[0].bestHref, /round=R123&watch=1/);

  assert.equal(rows[1].courseName, "West Meadowbrook Park");
  assert.equal(rows[1].layoutName, "Shorts");
  assert.equal(rows[1].rounds, 1);
  assert.equal(rows[1].bestToPar, -5);
  assert.match(rows[1].bestHref, /103/);

  assert.equal(rows[2].courseName, "ECU Campus");
  assert.equal(rows[2].rounds, 1);
  assert.equal(rows[2].bestToPar, null);
  assert.equal(rows[2].bestTotal, 54);
  assert.equal(rows[2].avgToPar, null);
});

test("buildCoursePersonalBests picks newest date on identical best score ties and lower total on equal to_par", () => {
  const rows = buildCoursePersonalBests([
    { event_id: 1, course_name: "River Park", event_date: "2026-03-01", to_par: -2, total: 56 },
    { event_id: 2, course_name: "River Park", event_date: "2026-04-01", to_par: -2, total: 56 },
    { event_id: 3, course_name: "River Park", event_date: "2026-02-01", to_par: -2, total: 52 },
  ], []);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].bestTotal, 52);
  assert.equal(rows[0].bestDate, "2026-02-01");
  assert.match(rows[0].bestHref, /3/);

  const dateTie = buildCoursePersonalBests([
    { event_id: 10, course_name: "Lake Park", event_date: "2026-03-01", to_par: -1, total: 53 },
    { event_id: 11, course_name: "Lake Park", event_date: "2026-06-01", to_par: -1, total: 53 },
  ], []);
  assert.equal(dateTie[0].bestDate, "2026-06-01");
  assert.match(dateTie[0].bestHref, /11/);
});

test("season-page wires CoursePersonalBestsCard and Track 4 modules contain no forbidden glyphs or raw DOM sinks", () => {
  const season = readFileSync("src/members-app/season-page.js", "utf8");
  assert.match(season, /CoursePersonalBestsCard/);
  assert.match(season, /stats-courses/);

  for (const file of [
    "src/members-app/course-records.js",
    "src/members-app/season-page.js",
    "src/public-app/tournament-api.js",
    "src/public-app/blog-api.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, file);
  }
});
