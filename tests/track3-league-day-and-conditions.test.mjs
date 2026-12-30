import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  ALERT_CONDITION_STATUSES,
  fetchAllCourseConditions,
  isAlertCondition,
  matchEventCourseCondition,
  resetRecentCourseConditionsCache,
} from "../src/shared/course-conditions-model.js";
import { normalizeAdminEvent } from "../src/admin-app/admin-events-model.js";
import { isEventDayReady } from "../src/members-app/registration-utils.js";

const read = (path) => readFileSync(path, "utf8");

test("isAlertCondition and matchEventCourseCondition alert only on fresh wet/flooded/closed reports", () => {
  resetRecentCourseConditionsCache();
  const now = Date.parse("2026-12-30T18:00:00Z");
  assert.deepEqual([...ALERT_CONDITION_STATUSES].sort(), ["closed", "flooded", "wet"]);

  const freshWet = { id: 1, course_id: 10, course_name: "Elm Street Park", status: "wet", note: "Muddy 4", created_at: "2026-12-30T14:00:00Z" };
  const freshFlooded = { id: 2, course_id: 11, course_name: "West Meadowbrook", status: "flooded", note: "Creek high", created_at: "2026-12-30T15:00:00Z" };
  const freshClosed = { id: 3, course_id: 12, course_name: "Covenant Church", status: "closed", note: "Downed tree", created_at: "2026-12-30T16:00:00Z" };
  const freshDry = { id: 4, course_id: 13, course_name: "Dry Pines", status: "dry", created_at: "2026-12-30T17:00:00Z" };
  const freshPlayable = { id: 5, course_id: 14, course_name: "Playable Park", status: "playable", created_at: "2026-12-30T17:00:00Z" };
  const staleWet = { id: 6, course_id: 15, course_name: "Stale Park", status: "wet", created_at: "2026-12-27T12:00:00Z" };

  assert.equal(isAlertCondition(freshWet, now), true);
  assert.equal(isAlertCondition(freshFlooded, now), true);
  assert.equal(isAlertCondition(freshClosed, now), true);
  assert.equal(isAlertCondition(freshDry, now), false);
  assert.equal(isAlertCondition(freshPlayable, now), false);
  assert.equal(isAlertCondition(staleWet, now), false);

  const reports = [freshWet, freshFlooded, freshClosed, freshDry, freshPlayable, staleWet];
  assert.equal(matchEventCourseCondition({ courseId: 10, courseName: "Other" }, reports, null, now)?.status, "wet");
  assert.equal(matchEventCourseCondition({ courseName: "West Meadowbrook" }, reports, null, now)?.status, "flooded");
  assert.equal(matchEventCourseCondition({ event_courses: [{ course_id: 12, course_name: "Covenant" }] }, reports, null, now)?.status, "closed");
  assert.equal(matchEventCourseCondition({ course_id: 13 }, reports, null, now), null);
  assert.equal(matchEventCourseCondition({ course_id: 14 }, reports, null, now), null);
  assert.equal(matchEventCourseCondition({ course_id: 15 }, reports, null, now), null);
});

test("isEventDayReady handles live, today Eastern, within 24h, distant, final, and cancelled", () => {
  const now = Date.parse("2026-12-30T17:00:00Z"); // Dec 30 12:00 PM EST
  assert.equal(isEventDayReady({ status: "live", date: "2026-12-30" }, now), true);
  assert.equal(isEventDayReady({ status: "scheduled", date: "2026-12-30" }, now), true);
  assert.equal(isEventDayReady({ status: "scheduled", starts_at: "2026-12-31T14:00:00Z" }, now), true);
  assert.equal(isEventDayReady({ status: "scheduled", starts_at: "2027-01-03T14:00:00Z" }, now), false);
  assert.equal(isEventDayReady({ status: "scheduled", date: "2027-01-03" }, now), false);
  assert.equal(isEventDayReady({ status: "final", date: "2026-12-30" }, now), false);
  assert.equal(isEventDayReady({ status: "cancelled", date: "2026-12-30" }, now), false);
  assert.equal(isEventDayReady(null, now), false);
});

test("course condition alerts and UpNextCard league-day controls are wired without forbidden glyphs or raw hex", () => {
  const alertComp = read("src/shared/course-condition-alert.js");
  assert.match(alertComp, /Droplets/);
  assert.match(alertComp, /AlertTriangle/);
  assert.match(alertComp, /data-course-condition-alert/);
  assert.doesNotMatch(alertComp, /#[0-9a-fA-F]{3,6}|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱/);

  const hubData = read("src/public-app/events-hub-data.js");
  assert.match(hubData, /courseId,/);

  const hubApp = read("src/public-app/events-hub-app.js");
  assert.match(hubApp, /useRecentCourseConditions/);
  assert.match(hubApp, /CourseConditionAlert/);

  const detailApp = read("src/public-app/events-detail-app.js");
  assert.match(detailApp, /useRecentCourseConditions/);
  assert.match(detailApp, /CourseConditionAlert/);
  assert.doesNotMatch(detailApp, /appendChild|innerHTML/);

  const regEvents = read("src/members-app/registration-events.js");
  assert.match(regEvents, /useRecentCourseConditions/);
  assert.match(regEvents, /CourseConditionAlert/);

  const overview = read("src/members-app/overview-dashboard.js");
  assert.match(overview, /lazyPanel\(\(\) => import\("\.\/event-pre-round-pack\.js"\), "EventPreRoundPack"\)/);
  assert.match(overview, /useRecentCourseConditions/);
  assert.match(overview, /CourseConditionAlert/);
  assert.match(overview, /isEventDayReady/);
  assert.match(overview, /data-home-checkin/);
  assert.match(overview, /"Checked in"/);
  assert.match(overview, /"Event day"/);
});

test("fetchAllCourseConditions retains stale reports, normalizeAdminEvent keeps courseId, and shared store is wired everywhere", async () => {
  const now = Date.parse("2026-12-30T18:00:00Z");
  const rows = await fetchAllCourseConditions("https://auth.gvdgclub.com/", {
    now,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        reports: [
          { id: 1, course_id: 10, course_name: "Fresh", status: "wet", created_at: "2026-12-30T14:00:00Z" },
          { id: 2, course_id: 11, course_name: "Old", status: "flooded", created_at: "2026-12-27T10:00:00Z" },
        ],
      }),
    }),
  });
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.courseId === 10)?.stale, false);
  assert.equal(rows.find((row) => row.courseId === 11)?.stale, true);

  const normalized = normalizeAdminEvent({
    id: 7,
    name: "Doubles",
    course_id: 10,
    course_name: "Elm Street",
    event_courses: [{ course_id: 10, course_name: "Elm Street" }],
  });
  assert.equal(normalized.courseId, 10);
  assert.equal(normalized.event_courses?.length, 1);

  const model = read("src/shared/course-conditions-model.js");
  assert.match(model, /export function useCourseConditionsState/);
  assert.match(model, /export async function fetchAllCourseConditions/);
  assert.match(model, /includeStale \? entry\.allSnap : entry\.freshSnap/);

  const today = read("src/admin-app/today-dashboard.js");
  assert.match(today, /useRecentCourseConditions/);
  assert.match(today, /CourseConditionAlert/);
  assert.match(today, /matchEventCourseCondition/);

  const setup = read("src/score-app/setup-flow.js");
  assert.equal((setup.match(/CourseConditionAlert/g) || []).length >= 3, true);
  assert.equal((setup.match(/useRecentCourseConditions/g) || []).length >= 3, true);
  assert.doesNotMatch(setup, /function useCourseConditions\(/);

  const panel = read("src/members-app/course-conditions-panel.js");
  assert.match(panel, /new CustomEvent\("gvdg:course-condition-reported"/);

  const homeJobs = read("src/members-app/home-jobs.js");
  assert.match(homeJobs, /useCourseConditionsState/);
  assert.doesNotMatch(homeJobs, /requestJson\("\/course-conditions"/);

  const coursesApp = read("src/home-app/courses-app.js");
  assert.match(coursesApp, /useCourseConditionsState\(resolveApiBase\(\), \{ includeStale: true \}\)/);
  assert.doesNotMatch(coursesApp, /\/course-conditions"/);
});
