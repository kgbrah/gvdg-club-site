// All-time course personal bests card for Member Stats (combines finalized club events + casual rounds).
import React from "react";

import { liveWatchHref } from "../shared/live-watch.js";
import { formatEventDay, formatToPar } from "./format.js";
import { relClass } from "./play-page-model.js";

const h = React.createElement;
const TOP_LIMIT = 5;
const EMPTY_ROWS = [];

function finiteNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeLabel(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function dateValue(row) {
  return String(row.event_date || row.finalized_at || row.created_at || "").trim();
}

function dateMillis(raw) {
  const iso = String(raw || "").trim();
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function isoDateOnly(raw) {
  const match = String(raw || "").trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
}

function hrefForRow(row) {
  if (row.round_code) return liveWatchHref({ roundCode: row.round_code });
  if (row.event_id != null) return liveWatchHref({ eventId: row.event_id });
  return null;
}

function isBetterBest(candidate, current) {
  if (!current) return true;
  if (candidate.toPar != null && current.toPar != null) {
    if (candidate.toPar !== current.toPar) return candidate.toPar < current.toPar;
    if (candidate.total != null && current.total != null && candidate.total !== current.total) {
      return candidate.total < current.total;
    }
    return candidate.millis > current.millis;
  }
  if (candidate.toPar != null) return true;
  if (current.toPar != null) return false;
  if (candidate.total !== current.total) return (candidate.total ?? Infinity) < (current.total ?? Infinity);
  return candidate.millis > current.millis;
}

export function buildCoursePersonalBests(results = [], casual = []) {
  const combined = [
    ...(Array.isArray(results) ? results : []),
    ...(Array.isArray(casual) ? casual : []),
  ];
  const groups = new Map();

  for (const row of combined) {
    if (!row || typeof row !== "object") continue;
    const courseName = normalizeLabel(row.course_name);
    if (!courseName) continue;
    const toPar = finiteNumber(row.to_par);
    const total = finiteNumber(row.total);
    if (toPar == null && total == null) continue;
    const layoutName = normalizeLabel(row.layout_name);
    const key = `${courseName.toLowerCase()}||${layoutName.toLowerCase()}`;
    const rawDate = dateValue(row);
    const candidate = {
      toPar,
      total,
      rawDate,
      date: isoDateOnly(rawDate),
      millis: dateMillis(rawDate),
      href: hrefForRow(row),
    };

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        courseName,
        layoutName,
        rounds: 0,
        sumToPar: 0,
        countToPar: 0,
        best: null,
      };
      groups.set(key, group);
    }
    group.rounds += 1;
    if (toPar != null) {
      group.sumToPar += toPar;
      group.countToPar += 1;
    }
    if (isBetterBest(candidate, group.best)) {
      group.best = candidate;
    }
  }

  return [...groups.values()]
    .map((g) => ({
      key: g.key,
      courseName: g.courseName,
      layoutName: g.layoutName,
      rounds: g.rounds,
      bestToPar: g.best?.toPar ?? null,
      bestTotal: g.best?.total ?? null,
      avgToPar: g.countToPar ? Math.round((g.sumToPar / g.countToPar) * 10) / 10 : null,
      bestDate: g.best?.date || "",
      bestHref: g.best?.href || null,
    }))
    .sort((a, b) => {
      if (b.rounds !== a.rounds) return b.rounds - a.rounds;
      const ap = a.bestToPar ?? Infinity;
      const bp = b.bestToPar ?? Infinity;
      if (ap !== bp) return ap - bp;
      return a.courseName.localeCompare(b.courseName) || a.layoutName.localeCompare(b.layoutName);
    });
}

export function CoursePersonalBestsCard({ results = EMPTY_ROWS, casual = EMPTY_ROWS }) {
  const [expanded, setExpanded] = React.useState(false);
  const rows = React.useMemo(() => buildCoursePersonalBests(results, casual), [results, casual]);
  if (!rows.length) return null;

  const visible = expanded || rows.length <= TOP_LIMIT ? rows : rows.slice(0, TOP_LIMIT);

  return h("section", {
    className: "player-card course-records-card",
    id: "stats-courses",
    "aria-label": "Course personal bests",
  }, [
    h("div", { className: "course-records-head", key: "head" }, [
      h("h2", { className: "dash-subtitle", key: "title" }, "Course personal bests"),
      h("span", { className: "course-records-count", key: "count" }, `${rows.length} course${rows.length === 1 ? "" : "s"}`),
    ]),
    h("div", { className: "course-records-list", key: "list" }, visible.map((row) => {
      const scoreLabel = row.bestToPar != null
        ? `${formatToPar(row.bestToPar)}${row.bestTotal != null ? ` (${row.bestTotal})` : ""}`
        : String(row.bestTotal);
      const meta = [
        `${row.rounds} round${row.rounds === 1 ? "" : "s"}`,
        row.avgToPar != null ? `avg ${formatToPar(row.avgToPar)}` : "",
        row.bestDate ? `best ${formatEventDay(row.bestDate)}` : "",
      ].filter(Boolean).join(" · ");
      const copy = [
        h("div", { className: "dash-event-copy", key: "copy" }, [
          h("div", { className: "dash-event-name", key: "name" },
            row.layoutName ? `${row.courseName} (${row.layoutName})` : row.courseName),
          h("div", { className: "dash-event-date", key: "meta" }, meta),
        ]),
        h("div", { className: `course-records-score ${relClass(row.bestToPar)}`, key: "score" }, scoreLabel),
      ];
      return row.bestHref
        ? h("a", { className: "dash-event course-records-row", href: row.bestHref, key: row.key }, copy)
        : h("div", { className: "dash-event course-records-row", key: row.key }, copy);
    })),
    rows.length > TOP_LIMIT ? h("button", {
      type: "button",
      className: "dashboard-action course-records-toggle",
      key: "toggle",
      onClick: () => setExpanded((current) => !current),
    }, expanded ? `Show top ${TOP_LIMIT}` : `Show all ${rows.length} courses`) : null,
  ]);
}
