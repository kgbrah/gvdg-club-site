import React from "react";

import { clubToday } from "../shared/events-model.js";
import { applyEventVoice, VoiceFill } from "./voice-fill.js";
import {
  blankCourseRows,
  courseRowsFromEvent,
  eventPayload,
  formFromEvent,
  PRIMARY_COURSE_ROW_KEY,
  repeatSavePayload,
} from "./event-form-model.js";
import { buildCloneDraft, buildPresetDraft, EVENT_PRESETS, sanitizeClonedConfig } from "./event-presets.js";
import { adminRequest } from "./admin-api.js";
import { publishAdminMessageState } from "./admin-shell-state.js";
import { PdgaCredit, PdgaLink, pdgaEventHref } from "../shared/pdga-credit.js";
import {
  addCalendarDays,
  calendarDaysBetween,
  findDateConflicts,
  minusWallMinutes,
  nextWeeklyDate,
  pickRepeatEvent,
  renameForDate,
  repeatLabel,
  shiftWallByDays,
} from "./repeat-draft.js";

export { repeatSavePayload };

const h = React.createElement;

const EMPTY_FORM = {
  checkinDeadline: "",
  courseId: "",
  date: "",
  format: "",
  handicap: false,
  leagueId: "",
  layoutName: "",
  name: "",
  notes: "",
  registrationDeadline: "",
  startsAt: "",
  status: "scheduled",
  type: "tournament",
};

const EMPTY_COURSES_STATE = { courses: [] };
const EMPTY_LEAGUES_STATE = { leagues: [] };
const EMPTY_LAYOUTS_STATE = { courseId: "", layouts: [], status: "idle" };

function dispatchRequest(name, detail = {}) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function normalizeCourse(course) {
  const source = course && typeof course === "object" ? course : {};
  const id = source.id == null ? "" : String(source.id);
  const name = typeof source.name === "string" && source.name ? source.name : "Untitled course";
  const location = typeof source.location === "string" && source.location ? ` - ${source.location}` : "";
  return { id, label: `${name}${location}` };
}

function normalizeLeague(league) {
  const source = league && typeof league === "object" ? league : {};
  const id = source.id == null ? "" : String(source.id);
  const name = typeof source.name === "string" && source.name ? source.name : "Untitled league";
  const season = typeof source.season === "string" && source.season ? ` (${source.season})` : "";
  return { id, label: `${name}${season}` };
}

function coursesFromState(state) {
  return Array.isArray(state.courses) ? state.courses.map(normalizeCourse) : [];
}

function leaguesFromState(state) {
  return Array.isArray(state.leagues) ? state.leagues.map(normalizeLeague) : [];
}

function normalizeLayoutsState(state) {
  const source = state && typeof state === "object" ? state : EMPTY_LAYOUTS_STATE;
  return {
    courseId: source.courseId == null ? "" : String(source.courseId),
    layouts: Array.isArray(source.layouts) ? source.layouts : [],
    status: typeof source.status === "string" ? source.status : "idle",
  };
}

function wallClockLabel(value) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (!match) return "";
  const hour = Number(match[2]);
  const shown = hour % 12 || 12;
  const suffix = hour < 12 ? "AM" : "PM";
  const day = new Date(`${match[1]}T12:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${day}, ${shown}:${match[3]} ${suffix}`;
}

function formField({ children, id, label }) {
  return h("div", { key: id }, [
    h("label", { htmlFor: id, key: "label" }, label),
    children,
  ]);
}

function option(value, label) {
  return h("option", { key: value || "blank", value }, label);
}

function layoutOption(layout) {
  return option(String(layout.id), `${layout.name}${layout.total_par != null ? ` (par ${layout.total_par})` : ""}`);
}

const NO_PDGA = { on: false, number: "", initial: null, info: null, message: "" };

/** PDGA's "YYYY-MM-DD" date, or "" (anything else). */
export function pdgaDay(value) {
  const day = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
}

/**
 * "PDGA-sanctioned event": the PDGA event this club event is (players register on this site, with its PDGA rules).
 * Entering the number first fills the event's name and date from PDGA (owner: "enter the PDGA number first, and the
 * event's name and dates come in from PDGA"); typed ones are kept unless "Use PDGA's name and date" is chosen.
 */
function PdgaEventFields({ pdga, setPdga, form, onUse }) {
  async function lookUp() {
    const number = String(pdga.number).trim();
    if (!number) return;
    try {
      const response = await adminRequest(`/admin/pdga-events/${encodeURIComponent(number)}`);
      const data = await response.json().catch(() => ({}));
      setPdga((current) => ({ ...current, info: response.ok ? data.event : null,
        message: response.ok ? "" : data.error === "pdga_event_not_found" ? "PDGA has no event with that number." : "PDGA couldn't be reached; the number is saved anyway." }));
      if (response.ok && data.event) onUse(data.event, false);
    } catch {
      setPdga((current) => ({ ...current, message: "PDGA couldn't be reached; the number is saved anyway." }));
    }
  }
  return h("div", { className: "al-section admin-event-pdga", "data-admin-event-pdga": pdga.on ? "on" : "off", style: { margin: 0 } }, [
    h("label", { key: "on", style: { display: "flex", gap: "0.5rem", alignItems: "center" } }, [
      h("input", { key: "box", type: "checkbox", checked: pdga.on, style: { width: "auto", flex: "0 0 auto" }, onChange: (event) => setPdga((current) => ({ ...current, on: event.target.checked })) }),
      " PDGA-sanctioned event (players register on this site, not Disc Golf Scene)",
    ]),
    pdga.on ? h("label", { key: "number" }, ["PDGA event number", h("input", { key: "input", id: "aePdgaEvent", inputMode: "numeric", value: pdga.number, placeholder: "e.g. 104547",
      onChange: (event) => setPdga((current) => ({ ...current, number: event.target.value.replace(/\D/g, ""), info: null, message: "" })), onBlur: lookUp })]) : null,
    pdga.on && pdga.info ? h("p", { className: "al-note", key: "info" }, [
      h(PdgaLink, { href: pdgaEventHref(pdga.info.id), key: "link" }, pdga.info.name),
      ` · ${pdga.info.tier || "?"}-tier · ${pdga.info.startDate || ""}${pdga.info.endDate && pdga.info.endDate !== pdga.info.startDate ? ` to ${pdga.info.endDate}` : ""}`,
    ]) : null,
    pdga.on && pdga.info && (form.name !== pdga.info.name || (pdgaDay(pdga.info.startDate) && form.date !== pdgaDay(pdga.info.startDate)))
      ? h("button", { className: "admin-btn secondary", type: "button", key: "use", onClick: () => onUse(pdga.info, true) }, "Use PDGA's name and date") : null,
    pdga.on && pdga.info && pdgaDay(pdga.info.endDate) && pdgaDay(pdga.info.endDate) !== pdgaDay(pdga.info.startDate)
      ? h("p", { className: "al-note", key: "rounds" }, "More than one day: make a club event for each round and link each one to this PDGA number. Results for PDGA (on the Registration screen) puts the rounds together.") : null,
    pdga.on && pdga.message ? h("p", { className: "al-note", role: "status", key: "message" }, pdga.message) : null,
    pdga.on ? h("p", { className: "al-note", key: "next" }, "Cap, rating limits, fees and payment options: the event's Registration screen.") : null,
    pdga.on && pdga.info ? h(PdgaCredit, { key: "credit" }) : null,
  ]);
}

export function AdminEventForm() {
  const [pdga, setPdga] = React.useState(NO_PDGA);
  const pdgaRef = React.useRef(pdga);
  React.useLayoutEffect(() => { pdgaRef.current = pdga; }, [pdga]);
  const [courses, setCourses] = React.useState(() => coursesFromState(EMPTY_COURSES_STATE));
  const [leagues, setLeagues] = React.useState(() => leaguesFromState(EMPTY_LEAGUES_STATE));
  const [layoutsByCourse, setLayoutsByCourse] = React.useState({});
  const [editingEvent, setEditingEvent] = React.useState(null);
  const [form, setForm] = React.useState(EMPTY_FORM);
  const [courseRows, setCourseRows] = React.useState(blankCourseRows);
  const [layoutChoice, setLayoutChoice] = React.useState("");
  const [quickLayout, setQuickLayout] = React.useState({ defaultPar: "3", holeCount: "18", name: "" });
  const [busy, setBusy] = React.useState(false);
  const [savedEvents, setSavedEvents] = React.useState([]);
  const [timesOpen, setTimesOpen] = React.useState(false);
  const [cloneNote, setCloneNote] = React.useState("");
  const currentRequest = React.useRef("");
  const requestCounter = React.useRef(0);
  const rowCounter = React.useRef(0);
  const nameInput = React.useRef(null);
  const cloneSourceIdRef = React.useRef(null);
  const savedEventsRef = React.useRef([]);
  React.useLayoutEffect(() => { savedEventsRef.current = savedEvents; }, [savedEvents]);

  /** Fill the name and date from PDGA's event: empty ones on lookup, or both when asked. */
  function usePdgaEvent(info, replace) {
    const day = pdgaDay(info && info.startDate);
    setForm((current) => ({
      ...current,
      name: info && info.name && (replace || !String(current.name || "").trim()) ? info.name : current.name,
      date: day && (replace || !current.date) ? day : current.date,
    }));
  }

  function resetForm() {
    setPdga(NO_PDGA);
    setEditingEvent(null);
    setForm(EMPTY_FORM);
    setCourseRows(blankCourseRows());
    setLayoutChoice("");
    setQuickLayout({ defaultPar: "3", holeCount: "18", name: "" });
    setTimesOpen(false);
    setCloneNote("");
    cloneSourceIdRef.current = null;
    setBusy(false);
  }

  function applyClone(source) {
    const draft = buildCloneDraft(source, clubToday(new Date()));
    if (!draft) return;
    setEditingEvent(null);
    setPdga(NO_PDGA);
    setForm(draft.form);
    setCourseRows(draft.courseRows);
    setLayoutChoice(draft.courseRows[0]?.layoutId ?? "");
    setTimesOpen(false);
    cloneSourceIdRef.current = draft.sourceEventId || null;
    setCloneNote(`Cloned from "${source.name || "past event"}". Divisions, fees, and caps copy over after saving.`);
    draft.courseRows.forEach((row) => {
      if (row.courseId) loadLayouts(row.courseId, row.layoutId);
    });
  }

  function applyPreset(presetKey) {
    const { patch, openPdga } = buildPresetDraft(presetKey, clubToday(new Date()), leagues);
    setEditingEvent(null);
    cloneSourceIdRef.current = null;
    setCloneNote("");
    setForm((current) => ({ ...current, ...patch }));
    setPdga(openPdga ? { ...NO_PDGA, on: true } : NO_PDGA);
    window.requestAnimationFrame(() => {
      if (openPdga) {
        const pdgaEl = document.getElementById("aePdgaEvent");
        if (pdgaEl && typeof pdgaEl.focus === "function") {
          pdgaEl.focus();
          return;
        }
      }
      nameInput.current?.focus();
    });
  }

  function loadLayouts(courseId, selectedLayoutId = "") {
    const nextCourseId = courseId == null ? "" : String(courseId);
    if (!nextCourseId) {
      return;
    }
    dispatchRequest("gvdg:admin-event-form-layouts-load-request", { courseId: nextCourseId, selectedLayoutId });
  }

  React.useLayoutEffect(() => {
    function updateCourses(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : EMPTY_COURSES_STATE;
      setCourses(coursesFromState(detail));
    }
    function updateLeagues(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : EMPTY_LEAGUES_STATE;
      setLeagues(leaguesFromState(detail));
    }
    function updateLayouts(event) {
      const state = normalizeLayoutsState(event.detail && typeof event.detail === "object" ? event.detail : EMPTY_LAYOUTS_STATE);
      if (!state.courseId) return;
      setLayoutsByCourse((current) => ({ ...current, [state.courseId]: state }));
    }
    function updateEvents(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      setSavedEvents(Array.isArray(detail.events) ? detail.events : []);
    }
    window.addEventListener("gvdg:admin-courses-list", updateCourses);
    window.addEventListener("gvdg:admin-leagues-list", updateLeagues);
    window.addEventListener("gvdg:admin-event-form-layouts", updateLayouts);
    window.addEventListener("gvdg:admin-events-list", updateEvents);
    return () => {
      window.removeEventListener("gvdg:admin-courses-list", updateCourses);
      window.removeEventListener("gvdg:admin-leagues-list", updateLeagues);
      window.removeEventListener("gvdg:admin-event-form-layouts", updateLayouts);
      window.removeEventListener("gvdg:admin-events-list", updateEvents);
    };
  }, []);

  React.useEffect(() => {
    function finish(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      if (!detail.requestId || detail.requestId !== currentRequest.current) return;
      setBusy(false);
      if (detail.ok === true) {
        // Link (or unlink) the PDGA event once the event is saved, then let the Registration screen show it.
        const chosen = pdgaRef.current;
        const want = chosen.on && chosen.number ? Number(chosen.number) : null;
        if (detail.eventId != null && want !== chosen.initial) {
          adminRequest(`/admin/events/${encodeURIComponent(detail.eventId)}/pdga`, { method: "PATCH", body: { pdgaEventId: want } })
            .then((response) => {
              if (response.ok) {
                window.dispatchEvent(new CustomEvent("gvdg:admin-tournament-changed", { detail: { eventId: detail.eventId } }));
              } else {
                publishAdminMessageState({ text: "Event saved, but linking the PDGA event failed.", ok: false });
              }
            })
            .catch(() => {
              publishAdminMessageState({ text: "Event saved, but linking the PDGA event failed.", ok: false });
            });
        }
        const cloneSourceId = cloneSourceIdRef.current;
        if (detail.eventId != null && cloneSourceId) {
          cloneSourceIdRef.current = null;
          adminRequest(`/events/${encodeURIComponent(cloneSourceId)}/registration`)
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
              if (!data?.config) return null;
              return adminRequest(`/admin/events/${encodeURIComponent(detail.eventId)}/config`, {
                method: "PUT",
                body: sanitizeClonedConfig(data.config),
              });
            })
            .then((putRes) => {
              if (putRes && putRes.ok) {
                publishAdminMessageState({ text: "Event created with copied divisions, fees, and caps.", ok: true });
              }
            })
            .catch(() => {
              publishAdminMessageState({ text: "Event created, but copying settings failed.", ok: false });
            });
        }
        currentRequest.current = "";
        resetForm();
      }
    }
    function cloneRequested(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      const source = detail.event || savedEventsRef.current.find((item) => String(item.id) === String(detail.eventId || ""));
      if (!source) return;
      const draft = buildCloneDraft(source, clubToday(new Date()));
      if (!draft) return;
      setEditingEvent(null);
      setPdga(NO_PDGA);
      setForm(draft.form);
      setCourseRows(draft.courseRows);
      setLayoutChoice(draft.courseRows[0]?.layoutId ?? "");
      setTimesOpen(false);
      cloneSourceIdRef.current = draft.sourceEventId || null;
      setCloneNote(`Cloned from "${source.name || "past event"}". Divisions, fees, and caps copy over after saving.`);
      draft.courseRows.forEach((row) => {
        if (row.courseId) dispatchRequest("gvdg:admin-event-form-layouts-load-request", { courseId: row.courseId, selectedLayoutId: row.layoutId });
      });
    }
    function edit(event) {
      const source = event.detail && event.detail.event;
      if (!source) return;
      cloneSourceIdRef.current = null;
      setCloneNote("");
      const linked = source.pdga_event_id != null ? Number(source.pdga_event_id) : null;
      setPdga({ ...NO_PDGA, on: linked != null, number: linked != null ? String(linked) : "", initial: linked });
      const rows = courseRowsFromEvent(source);
      const filled = formFromEvent(source);
      setEditingEvent(source);
      setForm(filled);
      setCourseRows(rows);
      setLayoutChoice(rows[0]?.layoutId ?? "");
      setTimesOpen(Boolean(filled.registrationDeadline || filled.checkinDeadline));
      rows.forEach((row) => {
        if (row.courseId) loadLayouts(row.courseId, row.layoutId);
      });
      window.requestAnimationFrame(() => {
        nameInput.current?.focus();
        nameInput.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
    window.addEventListener("gvdg:admin-event-save-result", finish);
    window.addEventListener("gvdg:admin-event-form-edit", edit);
    window.addEventListener("gvdg:admin-event-form-reset", resetForm);
    window.addEventListener("gvdg:admin-event-clone-request", cloneRequested);
    return () => {
      window.removeEventListener("gvdg:admin-event-save-result", finish);
      window.removeEventListener("gvdg:admin-event-form-edit", edit);
      window.removeEventListener("gvdg:admin-event-form-reset", resetForm);
      window.removeEventListener("gvdg:admin-event-clone-request", cloneRequested);
    };
  }, []);

  function updateField(field, value) {
    setForm((current) => {
      const next = { ...current, [field]: value };
      if (field === "format" && !String(value).endsWith("stroke")) next.handicap = false;
      return next;
    });
  }

  function updateCourseRow(key, patch) {
    setCourseRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function selectCourse(courseId) {
    updateField("courseId", courseId);
    setLayoutChoice("");
    updateCourseRow(PRIMARY_COURSE_ROW_KEY, { courseId, layoutId: "" });
    loadLayouts(courseId);
  }

  function selectPrimaryLayout(layoutId) {
    setLayoutChoice(layoutId);
    updateCourseRow(PRIMARY_COURSE_ROW_KEY, { layoutId });
  }

  function selectAdditionalCourse(key, courseId) {
    updateCourseRow(key, { courseId, layoutId: "" });
    loadLayouts(courseId);
  }

  function selectAdditionalLayout(key, layoutId) {
    updateCourseRow(key, { layoutId });
  }

  function addCourseRow() {
    rowCounter.current += 1;
    setCourseRows((current) => [...current, { key: `event-course-new-${rowCounter.current}`, courseId: "", layoutId: "" }]);
  }

  function removeCourseRow(key) {
    setCourseRows((current) => current.filter((row) => row.key === PRIMARY_COURSE_ROW_KEY || row.key !== key));
  }

  function applyRepeat(source) {
    const today = clubToday(new Date());
    const base = formFromEvent(source);
    const anchor = base.date || String(base.startsAt || "").slice(0, 10);
    const nextDate = nextWeeklyDate(anchor, today) || anchor;
    const days = calendarDaysBetween(anchor, nextDate);
    const rows = courseRowsFromEvent(source);
    setEditingEvent(null);
    setForm({
      ...base,
      name: renameForDate(base.name, anchor, nextDate),
      checkinDeadline: shiftWallByDays(base.checkinDeadline, days),
      date: nextDate,
      registrationDeadline: shiftWallByDays(base.registrationDeadline, days),
      startsAt: shiftWallByDays(base.startsAt, days),
      status: "scheduled",
    });
    setCourseRows(rows);
    setLayoutChoice(rows[0]?.layoutId ?? "");
    setTimesOpen(false);
    rows.forEach((row) => {
      if (row.courseId) loadLayouts(row.courseId, row.layoutId);
    });
  }

  const formRef = React.useRef(form);
  const courseRowsRef = React.useRef(courseRows);
  const coursesRef = React.useRef(courses);
  React.useLayoutEffect(() => {
    formRef.current = form;
    courseRowsRef.current = courseRows;
    coursesRef.current = courses;
  }, [form, courseRows, courses]);

  function formForSave() {
    if (timesOpen || form.registrationDeadline || form.checkinDeadline || !form.startsAt) return form;
    return {
      ...form,
      checkinDeadline: minusWallMinutes(form.startsAt, 15),
      registrationDeadline: form.startsAt,
    };
  }

  function submit(event) {
    event.preventDefault();
    if (busy) return;
    const requestId = `event-save-${requestCounter.current += 1}`;
    const payload = eventPayload(formForSave(), courseRows, quickLayout, editingEvent);
    currentRequest.current = requestId;
    setBusy(payload.valid);
    dispatchRequest("gvdg:admin-event-save-request", { ...payload, eventId: editingEvent?.id ?? null, requestId });
  }

  function layoutsStateFor(courseId) {
    return courseId ? (layoutsByCourse[courseId] ?? { courseId, layouts: [], status: "idle" }) : EMPTY_LAYOUTS_STATE;
  }

  function courseRowFields(row, index) {
    const primary = index === 0;
    const rowLayoutsState = layoutsStateFor(row.courseId);
    const rowLayoutOptions = rowLayoutsState.layouts.map(layoutOption);
    const courseId = primary ? "aeCourse" : `aeCourse-${row.key}`;
    const layoutId = primary ? "aeLayout" : `aeLayout-${row.key}`;
    return h("div", { className: `admin-event-course-row${primary ? " primary" : ""}`, key: row.key }, [
      formField({
        id: courseId,
        label: primary ? "Primary course" : `Course ${index + 1}`,
        children: h("select", {
          id: courseId,
          key: "input",
          onChange: (event) => primary ? selectCourse(event.target.value) : selectAdditionalCourse(row.key, event.target.value),
          value: primary ? form.courseId : row.courseId,
        }, [option("", "-"), ...courses.map((course) => option(course.id, course.label))]),
      }),
      formField({
        id: layoutId,
        label: primary ? "Primary layout" : `Layout ${index + 1}`,
        children: h("select", {
          disabled: !row.courseId || rowLayoutsState.status === "loading",
          id: layoutId,
          key: "input",
          onChange: (event) => primary ? selectPrimaryLayout(event.target.value) : selectAdditionalLayout(row.key, event.target.value),
          value: primary ? layoutChoice : row.layoutId,
        }, [
          option("", rowLayoutsState.status === "loading" ? "Loading layouts…" : "- no layout yet -"),
          ...rowLayoutOptions,
          primary && row.courseId ? option("__new__", "Create basic layout") : null,
        ]),
      }),
      primary ? null : h("button", {
        "aria-label": `Remove course ${index + 1}`,
        className: "admin-btn danger",
        key: "remove",
        onClick: () => removeCourseRow(row.key),
        type: "button",
      }, "Remove"),
    ]);
  }

  function moveDraftNextWeek() {
    if (!form.date) return;
    const shiftedDate = addCalendarDays(form.date, 7);
    if (!shiftedDate) return;
    setForm((current) => ({
      ...current,
      name: renameForDate(current.name, current.date, shiftedDate),
      date: shiftedDate,
      startsAt: shiftWallByDays(current.startsAt, 7),
      registrationDeadline: shiftWallByDays(current.registrationDeadline, 7),
      checkinDeadline: shiftWallByDays(current.checkinDeadline, 7),
    }));
  }

  const repeatSource = editingEvent ? null : pickRepeatEvent(savedEvents, clubToday(new Date()));
  const repeatWhen = repeatSource ? nextWeeklyDate(repeatSource.date, clubToday(new Date())) : "";
  const dateConflicts = findDateConflicts(savedEvents, {
    date: form.date,
    leagueId: form.leagueId,
    courseId: form.courseId,
    name: form.name,
  }, { ignoreEventId: editingEvent?.id ?? null });
  const topConflict = dateConflicts[0] || null;
  const extraConflicts = Math.max(0, dateConflicts.length - 1);
  const conflictCopy = topConflict
    ? (topConflict.kind === "series"
      ? `Duplicate date: "${topConflict.name}" is already scheduled for ${form.date} in this league.`
      : topConflict.kind === "course"
        ? `Course conflict: "${topConflict.name}" is already at this course on ${form.date}.`
        : `Heads up: "${topConflict.name}" is also scheduled on ${form.date}.`)
      + (extraConflicts ? ` (+${extraConflicts} more)` : "")
    : "";
  const note = editingEvent ? `Editing "${editingEvent.name || "event"}" from the Events menu.` : "Create a scheduled event, fundraiser, meeting, or league round.";
  const registrationText = wallClockLabel(form.registrationDeadline || form.startsAt);
  const checkinText = wallClockLabel(form.checkinDeadline || (form.startsAt ? minusWallMinutes(form.startsAt, 15) : ""));
  const timeNote = form.startsAt
    ? `Registration closes ${registrationText || "at the start"}. Check-in closes ${checkinText || "15 minutes before"}.`
    : "Add a start time. Registration closes then, and check-in closes 15 minutes before.";

  return h("div", { className: "admin-surface admin-event-editor", "data-react-admin-event-form": editingEvent ? "edit" : "create" }, [
    h("p", { className: "admin-form-note", id: "aeModeNote", key: "note" }, note),
    !editingEvent ? h("div", { className: "admin-preset-strip", "data-admin-event-presets": "ready", key: "presets" }, [
      h("div", { className: "admin-preset-buttons", key: "btns" }, EVENT_PRESETS.map((preset) => (
        h("button", {
          className: "admin-chip admin-preset-btn",
          "data-event-preset": preset.key,
          key: preset.key,
          onClick: () => applyPreset(preset.key),
          type: "button",
        }, preset.label)
      ))),
      savedEvents.length ? h("select", {
        "aria-label": "Clone past event",
        className: "admin-clone-select",
        "data-event-clone-select": "true",
        key: "clone",
        onChange: (event) => {
          const pick = savedEvents.find((item) => String(item.id) === event.target.value);
          if (pick) applyClone(pick);
          event.target.value = "";
        },
        value: "",
      }, [
        h("option", { key: "blank", value: "" }, "Clone past event…"),
        ...savedEvents.slice(0, 25).map((item) => (
          h("option", { key: String(item.id), value: String(item.id) }, `${item.name || "Event"}${item.date ? ` (${item.date})` : ""}`)
        )),
      ]) : null,
      cloneNote ? h("p", { className: "al-note", key: "clone-note", role: "status" }, cloneNote) : null,
    ]) : null,
    repeatSource ? h("button", {
      className: "admin-btn secondary",
      key: "repeat",
      onClick: () => applyRepeat(repeatSource),
      type: "button",
    }, repeatLabel(repeatSource, repeatWhen)) : null,
    h(VoiceFill, {
      form: "event",
      key: "voice",
      onFields: (fields) => {
        const latestForm = formRef.current;
        const latestCourseRows = courseRowsRef.current;
        const next = applyEventVoice(latestForm, fields, coursesRef.current);
        setForm(next);
        if (next.courseId && next.courseId !== latestCourseRows[0]?.courseId) {
          setLayoutChoice("");
          updateCourseRow(PRIMARY_COURSE_ROW_KEY, { courseId: next.courseId, layoutId: "" });
          loadLayouts(next.courseId);
        }
      },
    }),
    h("form", { className: "admin-form", id: "adminCreateForm", key: "form", onSubmit: submit }, [
      formField({ id: "aeType", label: "Type", children: h("select", { id: "aeType", key: "input", onChange: (event) => updateField("type", event.target.value), value: form.type }, [option("tournament", "Tournament"), option("league_round", "League round"), option("fundraiser", "Fundraiser"), option("meeting", "Meeting")]) }),
      // First, so the PDGA number can fill the name and date below.
      h(PdgaEventFields, { pdga, setPdga, form, onUse: usePdgaEvent, key: "pdga" }),
      formField({ id: "aeName", label: "Name", children: h("input", { id: "aeName", key: "input", maxLength: 200, onChange: (event) => updateField("name", event.target.value), ref: nameInput, required: true, value: form.name }) }),
      formField({
        id: "aeDate",
        label: "Date",
        children: h(React.Fragment, { key: "input" },
          h("input", { id: "aeDate", key: "date-input", onChange: (event) => updateField("date", event.target.value), type: "date", value: form.date }),
          topConflict ? h("div", {
            className: "admin-date-conflict",
            "data-admin-duplicate-date-warning": "true",
            key: "conflict",
            role: "status",
          }, [
            h("span", { className: "admin-date-conflict-copy", key: "copy" }, conflictCopy),
            !editingEvent ? h("button", {
              className: "admin-btn secondary",
              key: "shift",
              onClick: moveDraftNextWeek,
              type: "button",
            }, "Move +7 days") : null,
          ].filter(Boolean)) : null,
        ),
      }),
      formField({ id: "aeStartsAt", label: "Start time (ET)", children: h("input", { id: "aeStartsAt", key: "input", onChange: (event) => updateField("startsAt", event.target.value), type: "datetime-local", value: form.startsAt }) }),
      h("div", { key: "times" }, [
        h("p", { className: "admin-form-note", key: "summary" }, timeNote),
        h("button", {
          className: "admin-btn secondary",
          key: "toggle",
          onClick: () => setTimesOpen((open) => !open),
          type: "button",
        }, timesOpen ? "Hide times" : "Change times"),
        timesOpen ? formField({ id: "aeRegistrationDeadline", label: "Registration deadline (ET)", children: h("input", { id: "aeRegistrationDeadline", key: "input", onChange: (event) => updateField("registrationDeadline", event.target.value), type: "datetime-local", value: form.registrationDeadline }) }) : null,
        timesOpen ? formField({ id: "aeCheckinDeadline", label: "Check-in deadline (ET)", children: h("input", { id: "aeCheckinDeadline", key: "input", onChange: (event) => updateField("checkinDeadline", event.target.value), type: "datetime-local", value: form.checkinDeadline }) }) : null,
      ]),
      formField({ id: "aeStatus", label: "Status", children: h("select", { id: "aeStatus", key: "input", onChange: (event) => updateField("status", event.target.value), value: form.status }, [
        form.status === "live" ? h("option", { key: "live", value: "live", disabled: true, hidden: true }, "Live (from scoring)") : null,
        option("scheduled", "Scheduled"),
        option("final", "Final"),
        option("cancelled", "Cancelled"),
      ]) }),
      formField({ id: "aeFormat", label: "Format", children: h("select", { id: "aeFormat", key: "input", onChange: (event) => updateField("format", event.target.value), value: form.format }, [
        option("", "-"),
        option("singles-stroke", "Singles stroke play"),
        option("doubles-stroke", "Doubles stroke play"),
        option("singles-matchplay", "Singles matchplay"),
        option("doubles-matchplay", "Doubles matchplay"),
        option("putting", "Putting league"),
      ]) }),
      h("label", { key: "handicap", style: { display: "flex", gap: "0.5rem", alignItems: "center" } }, [
        h("input", {
          checked: String(form.format).endsWith("stroke") && form.handicap === true,
          disabled: !String(form.format).endsWith("stroke"),
          key: "box",
          onChange: (event) => updateField("handicap", event.target.checked),
          type: "checkbox",
        }),
        String(form.format).endsWith("stroke") ? "Handicap enabled" : "Handicap enabled (stroke play only)",
      ]),
      h("div", { className: "admin-event-courses", key: "event-courses" }, [
        h("h4", { className: "al-h", key: "title" }, "Courses & layouts"),
        courseRows.map(courseRowFields),
        h("button", { className: "admin-btn secondary admin-event-course-add", key: "add", onClick: addCourseRow, type: "button" }, "Add course/layout"),
      ]),
      layoutChoice === "__new__" ? h("div", { className: "al-section", id: "aeQuickLayout", key: "quick", style: { margin: 0 } }, [
        h("h4", { className: "al-h", key: "title" }, "Create layout"),
        h("div", { className: "al-row", key: "row" }, [
          h("input", { "aria-label": "Layout name", id: "aeLayoutName", key: "name", maxLength: 60, onChange: (event) => setQuickLayout((current) => ({ ...current, name: event.target.value })), placeholder: "Layout name", value: quickLayout.name }),
          h("span", { key: "holes" }, ["Holes ", h("input", { "aria-label": "Hole count", id: "aeHoleCount", key: "input", max: 36, min: 1, onChange: (event) => setQuickLayout((current) => ({ ...current, holeCount: event.target.value })), style: { width: "4.5rem" }, type: "number", value: quickLayout.holeCount })]),
          h("span", { key: "par" }, ["Par ", h("input", { "aria-label": "Default par", id: "aeDefaultPar", key: "input", max: 15, min: 1, onChange: (event) => setQuickLayout((current) => ({ ...current, defaultPar: event.target.value })), style: { width: "4.5rem" }, type: "number", value: quickLayout.defaultPar })]),
        ]),
      ]) : null,
      formField({ id: "aeLeague", label: "League (for league rounds)", children: h("select", { id: "aeLeague", key: "input", onChange: (event) => updateField("leagueId", event.target.value), value: form.leagueId }, [option("", "-"), ...leagues.map((league) => option(league.id, league.label))]) }),
      formField({ id: "aeNotes", label: "Notes", children: h("textarea", { id: "aeNotes", key: "input", maxLength: 5000, onChange: (event) => updateField("notes", event.target.value), rows: 3, value: form.notes }) }),
      h("div", { className: "admin-form-actions", key: "actions" }, [
        h("button", { className: "admin-btn", disabled: busy, id: "aeSubmitBtn", key: "submit", type: "submit" }, busy ? (editingEvent ? "Updating…" : "Creating…") : (editingEvent ? "Update event" : "Create event")),
        editingEvent ? h("button", { className: "admin-btn secondary", id: "aeCancelEdit", key: "cancel", onClick: () => dispatchRequest("gvdg:admin-event-edit-cancel-request"), type: "button" }, "Cancel edit") : null,
      ]),
    ]),
  ]);
}
