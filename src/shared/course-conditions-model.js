import React from "react";

export const COURSE_CONDITION_STATUSES = ["dry", "playable", "wet", "flooded", "closed"];
export const ALERT_CONDITION_STATUSES = new Set(["wet", "flooded", "closed"]);

export const COURSE_CONDITION_LABELS = {
  dry: "Dry",
  playable: "Playable",
  wet: "Wet",
  flooded: "Flooded",
  closed: "Closed",
};

const STALE_AFTER_MS = 48 * 60 * 60 * 1000;

function parseCreatedAt(value) {
  const raw = String(value || "").trim();
  if (!raw) return NaN;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(raw) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)) {
    return Date.parse(raw.replace(" ", "T") + "Z");
  }
  return Date.parse(raw);
}

export function normalizeCourseName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function conditionAgeMs(createdAt, now = Date.now()) {
  const time = parseCreatedAt(createdAt);
  return Number.isFinite(time) ? now - time : null;
}

export function isStaleCondition(createdAt, now = Date.now()) {
  const age = conditionAgeMs(createdAt, now);
  return age != null && age > STALE_AFTER_MS;
}

export function formatConditionWhen(createdAt, now = Date.now()) {
  const age = conditionAgeMs(createdAt, now);
  if (age == null) return "";
  if (age < 60 * 1000) return "just now";
  const minutes = Math.round(age / 60000);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + "h ago";
  const days = Math.round(hours / 24);
  if (days < 7) return days + "d ago";
  const date = new Date(parseCreatedAt(createdAt));
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
}

const CLUB_TIME_ZONE = "America/New_York";
let dayKeyFormat = null;
let timeFormat = null;
let dateFormat = null;
let datedYearFormat = null;
/** The Eastern calendar day of a time, as "YYYY-MM-DD". */
function easternDay(time) {
  dayKeyFormat ??= new Intl.DateTimeFormat("en-CA", { timeZone: CLUB_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
  return dayKeyFormat.format(new Date(time));
}

/**
 * When a report was posted, as a date and time (Eastern): "Today, 3:41 PM", "Yesterday, 9:05 AM", "Sep 18, 7:13 PM",
 * or "Sep 18, 2025, 7:13 PM" from another year (owner: "Course conditions need a date and time stamp. This report is
 * from weeks ago").
 */
export function formatConditionStamp(createdAt, now = Date.now()) {
  const time = parseCreatedAt(createdAt);
  if (!Number.isFinite(time)) return "";
  timeFormat ??= new Intl.DateTimeFormat("en-US", { timeZone: CLUB_TIME_ZONE, hour: "numeric", minute: "2-digit" });
  const clock = timeFormat.format(new Date(time));
  const day = easternDay(time);
  if (day === easternDay(now)) return "Today, " + clock;
  if (day === easternDay(now - 24 * 60 * 60 * 1000)) return "Yesterday, " + clock;
  const sameYear = day.slice(0, 4) === easternDay(now).slice(0, 4);
  dateFormat ??= new Intl.DateTimeFormat("en-US", { timeZone: CLUB_TIME_ZONE, month: "short", day: "numeric" });
  datedYearFormat ??= new Intl.DateTimeFormat("en-US", { timeZone: CLUB_TIME_ZONE, month: "short", day: "numeric", year: "numeric" });
  return (sameYear ? dateFormat : datedYearFormat).format(new Date(time)) + ", " + clock;
}

export function normalizeCondition(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object") return null;
  const status = String(raw.status || "").trim().toLowerCase();
  if (!COURSE_CONDITION_STATUSES.includes(status)) return null;
  const courseId = Number(raw.course_id ?? raw.courseId);
  return {
    courseId: Number.isInteger(courseId) ? courseId : null,
    courseName: typeof raw.course_name === "string" ? raw.course_name : typeof raw.courseName === "string" ? raw.courseName : "",
    createdAt: raw.created_at ?? raw.createdAt ?? "",
    id: raw.id == null ? "" : String(raw.id),
    label: COURSE_CONDITION_LABELS[status],
    memberName: typeof raw.member_name === "string" ? raw.member_name : typeof raw.memberName === "string" ? raw.memberName : "Member",
    karmaKey: typeof raw.karmaKey === "string" ? raw.karmaKey : "",
    note: typeof raw.note === "string" ? raw.note : "",
    status,
    when: formatConditionWhen(raw.created_at ?? raw.createdAt, now),
    stamp: formatConditionStamp(raw.created_at ?? raw.createdAt, now),
    stale: isStaleCondition(raw.created_at ?? raw.createdAt, now),
  };
}

function namesForCourse(course) {
  return [course?.course, course?.name, course?.course_name, course?.courseName]
    .map(normalizeCourseName)
    .filter(Boolean);
}

export function matchCourseCondition(course, reports) {
  const names = namesForCourse(course);
  const courseId = Number(course?.id ?? course?.courseId);
  let best = null;
  for (const report of Array.isArray(reports) ? reports : []) {
    const row = report && report.status ? report : normalizeCondition(report);
    if (!row) continue;
    const sameId = Number.isInteger(courseId) && courseId > 0 && row.courseId === courseId;
    const reportName = normalizeCourseName(row.courseName);
    const sameName = Boolean(reportName) && names.some((name) => name === reportName || name.includes(reportName) || reportName.includes(name));
    if (!sameId && !sameName) continue;
    if (!best || String(row.createdAt) > String(best.createdAt) || Number(row.id) > Number(best.id)) best = row;
  }
  return best;
}

export function latestConditionsByCourse(reports, now = Date.now()) {
  // Not .map(normalizeCondition): map passes each report's index as `now`, which made every report "just now".
  const list = (Array.isArray(reports) ? reports : []).map((report) => normalizeCondition(report, now)).filter(Boolean);
  const byKey = new Map();
  for (const report of list) {
    const key = report.courseId != null ? "id:" + report.courseId : "name:" + normalizeCourseName(report.courseName);
    const current = byKey.get(key);
    if (!current || Number(report.id) > Number(current.id)) byKey.set(key, report);
  }
  return [...byKey.values()].sort((a, b) => String(a.courseName).localeCompare(String(b.courseName)));
}

const HOME_CONDITION_RANK = { closed: 0, flooded: 1, wet: 2, playable: 3, dry: 4 };

export function homeConditionRows(reports, now = Date.now(), limit = 4) {
  return latestConditionsByCourse(reports, now)
    .filter((row) => !isStaleCondition(row.createdAt, now))
    .sort((a, b) => (HOME_CONDITION_RANK[a.status] ?? 9) - (HOME_CONDITION_RANK[b.status] ?? 9) || String(a.courseName).localeCompare(String(b.courseName)))
    .slice(0, Math.max(0, Number(limit) || 0));
}

export async function fetchAllCourseConditions(apiBase, { signal, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const base = String(apiBase || "").replace(/\/+$/, "");
  if (!base || typeof fetchImpl !== "function") return [];
  const response = await fetchImpl(base + "/course-conditions", {
    cache: "default",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response || !response.ok) return [];
  const data = await response.json().catch(() => null);
  return latestConditionsByCourse(data?.reports, now);
}

export async function fetchRecentCourseConditions(apiBase, { signal, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const rows = await fetchAllCourseConditions(apiBase, { signal, fetchImpl, now });
  return rows.filter((row) => !row.stale);
}

export function isAlertCondition(report, now = Date.now()) {
  const row = report && typeof report === "object" && report.status ? normalizeCondition(report, now) : null;
  if (!row) return false;
  if (row.stale || isStaleCondition(row.createdAt, now)) return false;
  return ALERT_CONDITION_STATUSES.has(row.status);
}

export function matchEventCourseCondition(event, reports, course = null, now = Date.now()) {
  if (!event || !Array.isArray(reports) || !reports.length) return null;
  const normalized = reports
    .map((report) => (report && report.courseId !== undefined && report.createdAt !== undefined ? report : normalizeCondition(report, now)))
    .filter(Boolean);
  if (!normalized.length) return null;
  const firstCourse = Array.isArray(event.event_courses) && event.event_courses[0] ? event.event_courses[0] : null;
  const candidates = [
    course,
    {
      id: event.courseId ?? event.course_id ?? firstCourse?.course_id ?? firstCourse?.courseId ?? null,
      courseName: event.courseName || event.course_name || firstCourse?.course_name || firstCourse?.courseName || "",
    },
    firstCourse ? {
      id: firstCourse.course_id ?? firstCourse.courseId ?? null,
      courseName: firstCourse.course_name || firstCourse.courseName || "",
    } : null,
  ].filter(Boolean);
  for (const candidate of candidates) {
    const matched = matchCourseCondition(candidate, normalized);
    if (matched && isAlertCondition(matched, now)) return matched;
  }
  return null;
}

const EMPTY_CONDITIONS = [];
const DISABLED_SNAPSHOT = { status: "idle", reports: EMPTY_CONDITIONS };
const CONDITIONS_TTL_MS = 60 * 1000;
const conditionsStore = new Map();
let reportListenerInstalled = false;

function conditionsEntry(base) {
  let entry = conditionsStore.get(base);
  if (!entry) {
    entry = {
      all: EMPTY_CONDITIONS,
      fresh: EMPTY_CONDITIONS,
      status: "idle",
      allSnap: { status: "idle", reports: EMPTY_CONDITIONS },
      freshSnap: { status: "idle", reports: EMPTY_CONDITIONS },
      fetchedAt: 0,
      inflight: null,
      listeners: new Set(),
    };
    conditionsStore.set(base, entry);
  }
  return entry;
}

function updateSnapshots(entry) {
  entry.allSnap = { status: entry.status, reports: entry.all };
  entry.freshSnap = { status: entry.status, reports: entry.fresh };
  entry.listeners.forEach((listener) => listener());
}

function loadConditionsEntry(base, { force = false } = {}) {
  if (!base || typeof globalThis.fetch !== "function") return;
  const entry = conditionsEntry(base);
  const now = Date.now();
  if (entry.inflight) return;
  if (!force && entry.fetchedAt > 0 && now - entry.fetchedAt < CONDITIONS_TTL_MS) return;
  if (!entry.fetchedAt && entry.status !== "loading") {
    entry.status = "loading";
    updateSnapshots(entry);
  }
  entry.inflight = fetchAllCourseConditions(base, { now })
    .then((rows) => {
      const all = Array.isArray(rows) ? rows : EMPTY_CONDITIONS;
      entry.all = all;
      entry.fresh = all.filter((row) => !row.stale);
      entry.status = "ready";
      entry.fetchedAt = Date.now();
      updateSnapshots(entry);
    })
    .catch(() => {
      entry.status = "ready";
      entry.fetchedAt = Date.now();
      updateSnapshots(entry);
    })
    .finally(() => {
      entry.inflight = null;
    });
}

function ensureReportListener() {
  if (reportListenerInstalled || typeof window === "undefined") return;
  reportListenerInstalled = true;
  window.addEventListener("gvdg:course-condition-reported", () => {
    for (const base of conditionsStore.keys()) loadConditionsEntry(base, { force: true });
  });
}

export function resetRecentCourseConditionsCache() {
  conditionsStore.clear();
}

export function useCourseConditionsState(apiBase, { enabled = true, includeStale = false } = {}) {
  const base = enabled ? String(apiBase || "").replace(/\/+$/, "") : "";
  const subscribe = React.useCallback((listener) => {
    if (!base) return () => {};
    ensureReportListener();
    const entry = conditionsEntry(base);
    entry.listeners.add(listener);
    loadConditionsEntry(base);
    return () => {
      entry.listeners.delete(listener);
    };
  }, [base]);
  const getSnapshot = React.useCallback(() => {
    if (!base) return DISABLED_SNAPSHOT;
    const entry = conditionsEntry(base);
    return includeStale ? entry.allSnap : entry.freshSnap;
  }, [base, includeStale]);
  return React.useSyncExternalStore(subscribe, getSnapshot, () => DISABLED_SNAPSHOT);
}

export function useRecentCourseConditions(apiBase, { enabled = true } = {}) {
  return useCourseConditionsState(apiBase, { enabled, includeStale: false }).reports;
}
