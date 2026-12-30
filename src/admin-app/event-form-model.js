import { clubToday, clubWallClockToIso, isoToClubWallClock } from "../shared/events-model.js";
import { defaultPuttingStations } from "./scoring-model.js";
import {
  calendarDaysBetween,
  nextWeeklyDate,
  renameForDate,
  shiftWallByDays,
} from "./repeat-draft.js";

export const PRIMARY_COURSE_ROW_KEY = "primary";

export function toIso(value) {
  return clubWallClockToIso(value);
}

export function toLocalDateTime(raw) {
  return isoToClubWallClock(raw);
}

function parsedLiveConfig(source) {
  const raw = source.liveScoringConfig ?? source.live_scoring_config ?? null;
  if (raw && typeof raw === "object") return raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
      return {};
    } catch {
      return {};
    }
  }
  return {};
}

function formatFromEvent(source) {
  const live = parsedLiveConfig(source);
  const stored = typeof source.format === "string" ? source.format : "";
  if (!stored && live.scoringStyle == null && source.play_format == null) return { format: "", handicap: false };
  if (stored === "putting" || live.scoringStyle === "putting") return { format: "putting", handicap: false };
  const doubles = source.play_format === "doubles" || stored === "doubles" || live.groupFormat === "doubles";
  const scoring = stored === "stroke" || (stored !== "matchplay" && stored !== "doubles" && live.scoringStyle === "stroke")
    ? "stroke"
    : "matchplay";
  return {
    format: `${doubles ? "doubles" : "singles"}-${scoring}`,
    handicap: scoring === "stroke" && live.handicap === true,
  };
}

export function blankCourseRows() {
  return [{ key: PRIMARY_COURSE_ROW_KEY, courseId: "", layoutId: "" }];
}

export function courseRowsFromEvent(event) {
  const source = event && typeof event === "object" ? event : {};
  const rows = Array.isArray(source.event_courses)
    ? source.event_courses.map((row, index) => {
      const item = row && typeof row === "object" ? row : {};
      return {
        key: index === 0 ? PRIMARY_COURSE_ROW_KEY : `event-course-${index}`,
        courseId: item.course_id == null ? "" : String(item.course_id),
        layoutId: item.layout_id == null ? "" : String(item.layout_id),
      };
    }).filter((row) => row.courseId)
    : [];
  if (!rows.length && source.course_id != null) {
    rows.push({
      key: PRIMARY_COURSE_ROW_KEY,
      courseId: String(source.course_id),
      layoutId: source.layout_id == null ? "" : String(source.layout_id),
    });
  }
  if (!rows.length) return blankCourseRows();
  return rows.map((row, index) => ({ ...row, key: index === 0 ? PRIMARY_COURSE_ROW_KEY : row.key }));
}

function normalizedCourseRows(rows) {
  return (Array.isArray(rows) ? rows : blankCourseRows()).map((row) => ({
    courseId: row?.courseId == null ? "" : String(row.courseId),
    layoutId: row?.layoutId == null ? "" : String(row.layoutId),
  }));
}

export function formFromEvent(event) {
  const source = event && typeof event === "object" ? event : {};
  const primary = courseRowsFromEvent(source)[0];
  const scoring = formatFromEvent(source);
  return {
    checkinDeadline: toLocalDateTime(source.checkin_deadline),
    courseId: primary?.courseId ?? "",
    date: typeof source.date === "string" ? source.date : "",
    format: scoring.format,
    handicap: scoring.handicap,
    leagueId: source.league_id == null ? "" : String(source.league_id),
    layoutName: "",
    name: typeof source.name === "string" ? source.name : "",
    notes: typeof source.notes === "string" ? source.notes : "",
    registrationDeadline: toLocalDateTime(source.registration_deadline),
    startsAt: toLocalDateTime(source.starts_at),
    status: typeof source.status === "string" ? source.status : "scheduled",
    type: typeof source.type === "string" ? source.type : "tournament",
  };
}

export function eventPayload(form, courseRows, quickLayout, editingEvent = null) {
  const venueRows = normalizedCourseRows(courseRows);
  const selectedRows = venueRows.filter((row) => row.courseId || row.layoutId);
  if (selectedRows.some((row) => !row.courseId && row.layoutId)) {
    return { body: {}, message: "Pick a course before choosing a layout", valid: false };
  }
  const primaryRow = selectedRows[0] ?? { courseId: form.courseId ? String(form.courseId) : "", layoutId: "" };
  if (!venueRows[0]?.courseId && selectedRows.length > 0) {
    return { body: {}, message: "Primary course required before adding more courses", valid: false };
  }
  const chosen = String(form.format || "");
  const putting = chosen === "putting";
  const doubles = !putting && chosen.startsWith("doubles");
  const scoring = putting ? "putting" : chosen.endsWith("stroke") ? "stroke" : chosen.endsWith("matchplay") ? "matchplay" : null;
  const body = {
    checkin_deadline: toIso(form.checkinDeadline),
    course_id: primaryRow.courseId ? Number(primaryRow.courseId) : null,
    date: form.date || null,
    format: scoring === "putting" ? "putting" : scoring,
    league_id: form.leagueId ? Number(form.leagueId) : null,
    name: form.name.trim(),
    notes: form.notes.trim() || null,
    registration_deadline: toIso(form.registrationDeadline),
    starts_at: toIso(form.startsAt),
    status: form.status,
    type: form.type,
  };
  if (scoring) {
    body.play_format = doubles ? "doubles" : "singles";
    let existingLive = null;
    if (editingEvent) {
      const rawLive = editingEvent.liveScoringConfig || editingEvent.live_scoring_config;
      if (rawLive && typeof rawLive === "object") existingLive = rawLive;
      else if (typeof rawLive === "string" && rawLive.trim()) {
        try { existingLive = JSON.parse(rawLive); } catch { existingLive = null; }
      }
    }
    const existingPutting = existingLive && existingLive.putting && typeof existingLive.putting === "object"
      ? existingLive.putting
      : null;
    body.liveScoringConfig = {
      ...(existingLive && typeof existingLive === "object" ? existingLive : {}),
      groupFormat: body.play_format,
      scoringStyle: scoring,
      handicap: scoring === "stroke" && form.handicap === true,
      ...(scoring === "putting"
        ? { putting: existingPutting || { stations: defaultPuttingStations() } }
        : {}),
    };
    if (scoring !== "putting" && "putting" in body.liveScoringConfig) {
      delete body.liveScoringConfig.putting;
    }
  }
  if (!body.name) return { body, message: "Name required", valid: false };
  const eventCourses = venueRows
    .filter((row) => row.courseId)
    .map((row, index) => ({
      course_id: Number(row.courseId),
      layout_id: row.layoutId && row.layoutId !== "__new__" ? Number(row.layoutId) : null,
      sort_order: index,
    }));
  body.event_courses = eventCourses;
  if (primaryRow.layoutId && primaryRow.layoutId !== "__new__") body.layout_id = Number(primaryRow.layoutId);
  if (primaryRow.layoutId === "__new__") {
    if (!body.course_id) return { body, message: "Pick a course before creating a layout", valid: false };
    const holeCount = Number.parseInt(quickLayout.holeCount, 10);
    const defaultPar = Number.parseInt(quickLayout.defaultPar, 10);
    if (!(holeCount >= 1 && holeCount <= 36) || !(defaultPar >= 1 && defaultPar <= 15)) {
      return { body, message: "Layout holes must be 1-36 and par 1-15", valid: false };
    }
    body.layout = { default_par: defaultPar, hole_count: holeCount, name: quickLayout.name.trim() || "Main" };
  }
  return { body, labelText: body.name, valid: true };
}

export function repeatSavePayload(source, today = clubToday(new Date())) {
  const base = formFromEvent(source);
  const anchor = base.date || String(base.startsAt || "").slice(0, 10);
  const nextDate = nextWeeklyDate(anchor, today) || anchor;
  const days = calendarDaysBetween(anchor, nextDate);
  return eventPayload({
    ...base,
    // "Sunday Baggers Nov 15th" becomes "Sunday Baggers Nov 22nd".
    name: renameForDate(base.name, anchor, nextDate),
    checkinDeadline: shiftWallByDays(base.checkinDeadline, days),
    date: nextDate,
    registrationDeadline: shiftWallByDays(base.registrationDeadline, days),
    startsAt: shiftWallByDays(base.startsAt, days),
    status: "scheduled",
  }, courseRowsFromEvent(source), { defaultPar: "3", holeCount: "18", name: "" });
}
