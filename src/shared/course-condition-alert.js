import React from "react";
import { AlertTriangle, Droplets } from "lucide-react";

const h = React.createElement;

const ALERT_TITLES = {
  wet: "Course wet",
  flooded: "Course flooded",
  closed: "Course closed",
};

export function CourseConditionAlert({ condition, compact = false }) {
  if (!condition || !ALERT_TITLES[condition.status]) return null;
  const Icon = condition.status === "wet" ? Droplets : AlertTriangle;
  const note = !compact ? String(condition.note || "").trim() : "";
  const when = String(condition.when || "").trim();

  return h("div", {
    className: `course-condition-alert is-${condition.status}${compact ? " is-compact" : ""}`,
    "data-course-condition-alert": condition.status,
    role: "note",
  }, [
    h(Icon, {
      "aria-hidden": "true",
      className: "course-condition-alert-icon",
      focusable: "false",
      key: "icon",
      size: 15,
      strokeWidth: 2.3,
    }),
    h("div", { className: "course-condition-alert-body", key: "body" }, [
      h("div", { className: "course-condition-alert-head", key: "head" }, [
        h("strong", { className: "course-condition-alert-label", key: "label" }, ALERT_TITLES[condition.status]),
        when ? h("span", { className: "course-condition-alert-when", key: "when" }, when) : null,
      ]),
      note ? h("p", { className: "course-condition-alert-note", key: "note" }, note) : null,
    ]),
  ]);
}
