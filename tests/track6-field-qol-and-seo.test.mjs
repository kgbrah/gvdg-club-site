import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { fetchRecentCourseConditions } from "../src/shared/course-conditions-model.js";
import * as preRoundCore from "../src/shared/pre-round-pack-core.js";
import * as scorePreRound from "../src/score-app/pre-round-pack.js";
import { buildEventJsonLd, serializeJsonLd } from "../src/shared/seo-jsonld.js";

const read = (path) => readFileSync(path, "utf8");

test("resolveEventPackTarget resolves scheduled/live events and rejects final/cancelled/incomplete", () => {
  assert.deepEqual(
    preRoundCore.resolveEventPackTarget({
      id: 1,
      status: "scheduled",
      course_id: 12,
      layout_id: 4,
      course_name: "Elm Street Park",
      layout_name: "Longs",
      course_location: "Greenville, NC",
    }),
    {
      courseId: 12,
      layoutId: 4,
      courseName: "Elm Street Park",
      layoutName: "Longs",
      location: "Greenville, NC",
    },
  );

  assert.deepEqual(
    preRoundCore.resolveEventPackTarget({
      id: 2,
      status: "live",
      event_courses: [{ course_id: 9, layout_id: 3, course_name: "West Meadowbrook", layout_name: "Blues" }],
    }),
    {
      courseId: 9,
      layoutId: 3,
      courseName: "West Meadowbrook",
      layoutName: "Blues",
      location: "",
    },
  );

  assert.equal(preRoundCore.resolveEventPackTarget({ id: 3, status: "final", course_id: 12, layout_id: 4 }), null);
  assert.equal(preRoundCore.resolveEventPackTarget({ id: 4, status: "cancelled", course_id: 12, layout_id: 4 }), null);
  assert.equal(preRoundCore.resolveEventPackTarget({ id: 5, status: "scheduled", course_id: 12, layout_id: null }), null);
  assert.equal(preRoundCore.resolveEventPackTarget(null), null);
});

test("score-app pre-round-pack re-exports shared core and member events mount EventPreRoundPack", () => {
  for (const name of [
    "collectLayoutSatelliteUrls",
    "computePreRoundReadiness",
    "readMapPackMeta",
    "removeMapPackMeta",
    "resolveEventPackTarget",
    "warmPreRoundPack",
    "writeMapPackMeta",
  ]) {
    assert.equal(scorePreRound[name], preRoundCore[name], `expected ${name} to be re-exported from pre-round-pack-core.js`);
  }

  const regEvents = read("src/members-app/registration-events.js");
  assert.match(regEvents, /import \{ EventPreRoundPack \} from "\.\/event-pre-round-pack\.js"/);
  assert.match(regEvents, /h\(EventPreRoundPack/);

  const regUtils = read("src/members-app/registration-utils.js");
  assert.match(regUtils, /course_id:\s*row\.course_id \?\? null/);
  assert.match(regUtils, /layout_id:\s*row\.layout_id \?\? null/);
});

test("fetchRecentCourseConditions caches default, filters stale (>48h), and UI wires chips and report panel", async () => {
  const now = Date.parse("2026-12-30T18:00:00Z");
  const seen = [];
  const rows = await fetchRecentCourseConditions("https://auth.gvdgclub.com/", {
    now,
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return {
        ok: true,
        json: async () => ({
          reports: [
            { id: 1, course_id: 10, course_name: "Fresh Course", status: "wet", note: "Muddy 4", created_at: "2026-12-30T12:00:00Z" },
            { id: 2, course_id: 11, course_name: "Old Course", status: "flooded", created_at: "2026-12-27T12:00:00Z" },
          ],
        }),
      };
    },
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://auth.gvdgclub.com/course-conditions");
  assert.equal(seen[0].init.cache, "default");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].courseId, 10);
  assert.equal(rows[0].status, "wet");

  const setup = read("src/score-app/setup-flow.js");
  assert.match(setup, /useRecentCourseConditions/);
  assert.match(setup, /CourseConditionAlert/);
  assert.match(setup, /course-condition-chip/);
  const conditionsModel = read("src/shared/course-conditions-model.js");
  assert.match(conditionsModel, /fetchRecentCourseConditions/);
  assert.match(conditionsModel, /gvdg:course-condition-reported/);

  const tools = read("src/score-app/scorecard-tools-sheet.js");
  assert.match(tools, /import\("\.\/course-condition-dialog\.js"\)/);
  assert.match(tools, /data-round-report-condition/);
  assert.match(tools, /"Report condition"/);

  const controller = read("src/score-app/score-controller.js");
  assert.match(controller, /courseId:\s*Number\(S\.courseId\) \|\| null/);
  assert.match(controller, /courseConditionApi:\s*!WATCH \? phoneActivityApi\(\) : null/);
});

test("buildEventJsonLd and serializeJsonLd generate safe Schema.org SportsEvent JSON-LD", () => {
  assert.equal(buildEventJsonLd(null), null);
  assert.equal(buildEventJsonLd({ id: 1 }), null);

  const payload = buildEventJsonLd(
    {
      id: "ev 42",
      name: "Winter </script> Classic",
      status: "scheduled",
      starts_at: "2027-01-15T14:00:00Z",
      notes: "Two rounds shotgun start.",
    },
    { name: "Elm Street Park", location: "Greenville, NC" },
  );
  assert.equal(payload["@context"], "https://schema.org");
  assert.equal(payload["@type"], "SportsEvent");
  assert.equal(payload.eventStatus, "https://schema.org/EventScheduled");
  assert.equal(payload.url, "https://gvdgclub.com/events.html#event/ev%2042");
  assert.equal(payload.location.name, "Elm Street Park");
  assert.equal(payload.location.address, "Greenville, NC");
  assert.equal(payload.description, "Two rounds shotgun start.");

  const serialized = serializeJsonLd(payload);
  assert.ok(!serialized.includes("</script>"));
  assert.equal(JSON.parse(serialized).name, "Winter </script> Classic");

  const cancelled = buildEventJsonLd({ id: 9, name: "Rainout", status: "cancelled" });
  assert.equal(cancelled.eventStatus, "https://schema.org/EventCancelled");
});

test("index.html, events.html, and pro-shop.html ship complete OG/Twitter cards and valid JSON-LD", () => {
  const pages = [
    ["index.html", "SportsClub"],
    ["events.html", "CollectionPage"],
    ["pro-shop.html", "SportingGoodsStore"],
  ];
  for (const [file, expectedType] of pages) {
    const html = read(file);
    assert.match(html, /<meta name="description" content="[^"]+"/);
    assert.match(html, /<link rel="canonical" href="https:\/\/gvdgclub\.com\/[^"]*"/);
    assert.match(html, /<meta property="og:title" content="[^"]+"/);
    assert.match(html, /<meta property="og:description" content="[^"]+"/);
    assert.match(html, /<meta property="og:url" content="https:\/\/gvdgclub\.com\/[^"]*"/);
    assert.match(html, /<meta property="og:type" content="website"/);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image"/);
    assert.match(html, /<meta name="twitter:title" content="[^"]+"/);
    assert.match(html, /<meta name="twitter:description" content="[^"]+"/);
    const ogImg = html.match(/<meta property="og:image" content="https:\/\/gvdgclub\.com\/([^"]+)"/)?.[1];
    assert.ok(ogImg, `${file} missing og:image`);
    assert.ok(existsSync(ogImg), `${file} og:image ${ogImg} does not exist`);

    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, `${file} missing application/ld+json block`);
    const parsed = JSON.parse(ldMatch[1]);
    assert.equal(parsed["@context"], "https://schema.org");
    assert.equal(parsed["@type"], expectedType);
  }
});

test("new Track 6 modules contain no forbidden unicode glyphs", () => {
  const forbidden = /[☰✕🔒🌙☀️🏆⚠⏱—]/;
  for (const path of [
    "src/shared/pre-round-pack-core.js",
    "src/members-app/event-pre-round-pack.js",
    "src/score-app/course-condition-dialog.js",
    "src/shared/seo-jsonld.js",
  ]) {
    assert.doesNotMatch(read(path), forbidden, `${path} contains a forbidden glyph`);
  }
});
