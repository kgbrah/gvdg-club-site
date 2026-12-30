import React from "react";

import {
  COURSE_CONDITION_LABELS,
  COURSE_CONDITION_STATUSES,
  normalizeCondition,
} from "../shared/course-conditions-model.js";

const h = React.createElement;

function reportErrorMessage(status) {
  if (status === 401) return "Sign in with your club account to report conditions.";
  if (status === 429) return "Too many reports right now. Try again in a bit.";
  if (status === 400) return "Pick a valid course condition.";
  if (status === 404) return "This course is not in the club catalog.";
  if (status === 413) return "Keep the note under 280 characters.";
  return "Could not save that report. Check your connection and try again.";
}

export function CourseConditionReportPanel({ api, courseId, courseName, onBack }) {
  const [status, setStatus] = React.useState("playable");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState({ text: "", tone: "" });
  const noteId = React.useId();

  async function onSubmit(event) {
    event.preventDefault();
    if (busy || !api || !courseId) return;
    setBusy(true);
    setFeedback({ text: "", tone: "" });
    try {
      const trimmed = note.trim();
      const result = await api("/courses/" + encodeURIComponent(courseId) + "/conditions", {
        method: "POST",
        body: { status, note: trimmed || undefined },
      });
      if (!result || !result.ok) {
        setFeedback({ text: reportErrorMessage(result?.status), tone: "error" });
        return;
      }
      setNote("");
      setFeedback({
        text: "Reported " + COURSE_CONDITION_LABELS[status] + " for " + (courseName || "this course") + ".",
        tone: "success",
      });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("gvdg:course-condition-reported", {
          detail: normalizeCondition(result.data?.report),
        }));
      }
    } catch {
      setFeedback({ text: "Could not save that report. Check your connection and try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  return h("div", { className: "condition-report-panel", "data-condition-report-panel": "ready" }, [
    h("p", { className: "muted", key: "course" }, courseName || "Current course"),
    h("form", { className: "stack", key: "form", onSubmit }, [
      h("div", {
        className: "condition-status-grid",
        role: "radiogroup",
        "aria-label": "Course condition",
        key: "statuses",
      }, COURSE_CONDITION_STATUSES.map((value) => h("button", {
        key: value,
        type: "button",
        role: "radio",
        "aria-checked": String(status === value),
        className: "btn secondary condition-status-btn is-" + value + (status === value ? " active" : ""),
        onClick: () => setStatus(value),
      }, COURSE_CONDITION_LABELS[value]))),
      h("div", { className: "stack", key: "note-group" }, [
        h("label", { className: "lbl", htmlFor: noteId, key: "label" }, "Note (optional)"),
        h("input", {
          id: noteId,
          key: "input",
          className: "field",
          type: "text",
          maxLength: 280,
          placeholder: "Standing water on 12, muddy tee pads...",
          value: note,
          onChange: (event) => setNote(event.target.value),
        }),
      ]),
      h("button", {
        className: "btn",
        "data-report-condition-submit": "true",
        disabled: busy,
        key: "submit",
        type: "submit",
      }, busy ? "Posting..." : "Post condition"),
      feedback.text ? h("p", {
        className: "condition-feedback " + (feedback.tone || ""),
        key: "feedback",
        role: "status",
      }, feedback.text) : null,
    ]),
    h("button", {
      className: "btn secondary",
      key: "back",
      type: "button",
      onClick: onBack,
    }, "Back to round tools"),
  ]);
}
