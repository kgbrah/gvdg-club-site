import React from "react";
import { adminConfirm } from "./admin-dialogs.js";

const h = React.createElement;

const EMPTY_STATE = { courses: [] };

function dispatchRequest(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function courseLabel(course) {
  const name = typeof course.name === "string" && course.name ? course.name : "Untitled course";
  return course.location ? `${name} — ${course.location}` : name;
}

function normalizeCourse(course) {
  const source = course && typeof course === "object" ? course : {};
  return {
    id: source.id == null ? "" : String(source.id),
    name: typeof source.name === "string" ? source.name : "",
    location: typeof source.location === "string" ? source.location : "",
    udiscUrl: typeof source.udisc_url === "string" ? source.udisc_url : "",
    label: courseLabel(source),
    source,
  };
}

function normalizeState(state) {
  return {
    courses: Array.isArray(state.courses) ? state.courses.map(normalizeCourse) : [],
  };
}

function CourseRow({ course }) {
  const [editing, setEditing] = React.useState(false);
  const [name, setName] = React.useState(course.name);
  const [location, setLocation] = React.useState(course.location);
  const [udiscUrl, setUdiscUrl] = React.useState(course.udiscUrl);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setName(course.name);
    setLocation(course.location);
    setUdiscUrl(course.udiscUrl);
    setBusy(false);
  }, [course.id, course.name, course.location, course.udiscUrl]);

  function save(event) {
    event.preventDefault();
    if (busy || !name.trim() || !course.id) return;
    setBusy(true);
    setEditing(false);
    dispatchRequest("gvdg:admin-course-edit-request", {
      id: course.id,
      body: {
        name: name.trim(),
        location: location.trim() || null,
        udisc_url: udiscUrl.trim() || null,
      },
    });
  }

  async function remove() {
    if (busy || !course.id) return;
    const confirmed = await adminConfirm({
      title: "Delete course?",
      message: `Delete "${course.name || "this course"}" and its layouts? Past events keep their results.`,
      confirmText: "Delete course",
      danger: true,
    });
    if (!confirmed) return;
    setBusy(true);
    dispatchRequest("gvdg:admin-course-delete-request", { id: course.id, name: course.name });
  }

  if (editing) {
    return h("form", { className: "admin-cand", onSubmit: save, style: { display: "grid", gap: "0.45rem" } }, [
      h("input", { "aria-label": "Course name", key: "name", maxLength: 200, onChange: (e) => setName(e.target.value), placeholder: "Course name", required: true, value: name }),
      h("input", { "aria-label": "Course location", key: "loc", maxLength: 200, onChange: (e) => setLocation(e.target.value), placeholder: "City / Park (optional)", value: location }),
      h("input", { "aria-label": "UDisc course URL", key: "udisc", maxLength: 1000, onChange: (e) => setUdiscUrl(e.target.value), placeholder: "https://udisc.com/courses/… (optional)", type: "url", value: udiscUrl }),
      h("div", { className: "al-row", key: "actions" }, [
        h("button", { className: "admin-btn", disabled: busy, key: "save", type: "submit" }, "Save"),
        h("button", { className: "admin-btn secondary", key: "cancel", onClick: () => setEditing(false), type: "button" }, "Cancel"),
      ]),
    ]);
  }

  return h("div", { className: "admin-cand", style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" } }, [
    h("span", { key: "label" }, course.label),
    course.id ? h("span", { className: "al-row", key: "actions" }, [
      h("button", { className: "admin-btn secondary", disabled: busy, key: "edit", onClick: () => setEditing(true), type: "button" }, "Edit"),
      h("button", { className: "admin-btn danger", disabled: busy, key: "del", onClick: () => { void remove(); }, type: "button" }, "Delete"),
    ]) : null,
  ]);
}

export function AdminCoursesList() {
  const [state, setState] = React.useState(() => normalizeState(EMPTY_STATE));

  React.useLayoutEffect(() => {
    function update(event) {
      setState(normalizeState(event.detail && typeof event.detail === "object" ? event.detail : EMPTY_STATE));
    }
    window.addEventListener("gvdg:admin-courses-list", update);
    return () => window.removeEventListener("gvdg:admin-courses-list", update);
  }, []);

  if (!state.courses.length) {
    return h("div", { "data-react-admin-courses-list": "empty" });
  }

  return h("div", { "data-react-admin-courses-list": "ready" }, state.courses.map((course, index) => (
    h(CourseRow, { course, key: course.id || `${course.label}-${index}` })
  )));
}
