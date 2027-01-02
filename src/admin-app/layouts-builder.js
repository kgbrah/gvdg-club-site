import React from "react";

import { holeHasCaddieInfo, parseBulkHoleDistances } from "../shared/caddie-book.js";
import { formatElevationSummary } from "../shared/hole-elevation.js";
import { estimateHole, holePinAudit, layoutPayload, layoutPinAuditSummary, newHoleRow, normalizePosition } from "./layouts-model.js";
import { AdminPinCalibrator } from "./pin-calibrator.js";

const h = React.createElement;

function positionsFor(pool, kind, current) {
  const rows = pool.filter((position) => position.kind === kind);
  if (!current?.label || rows.some((position) => position.label === current.label)) return rows;
  return [...rows, { id: `saved-${kind}-${current.label}`, kind, label: `${current.label} (saved)`, lat: current.lat, lng: current.lng, valueLabel: current.label }];
}

function positionValue(position) {
  return position?.valueLabel || position?.label || "";
}

function findPosition({ current, kind, pool, value }) {
  if (!value) return null;
  const options = positionsFor(pool, kind, current);
  const found = options.find((position) => positionValue(position) === value);
  if (!found) return current?.label === value ? current : null;
  return { label: positionValue(found), lat: found.lat, lng: found.lng };
}

function field({ children, id, label }) {
  return h("div", { className: "admin-layout-field", key: id }, [
    h("label", { htmlFor: id, key: "label" }, label),
    children,
  ]);
}

function PositionSelect({ "aria-label": ariaLabel, current, kind, onChange, pool, rowKey }) {
  const options = positionsFor(pool, kind, current);
  const id = `al-${kind}-${rowKey}`;
  return h("select", {
    "aria-label": ariaLabel,
    id,
    onChange: (event) => onChange(findPosition({ current, kind, pool, value: event.target.value })),
    value: current?.label || "",
  }, [
    h("option", { key: "none", value: "" }, "none"),
    ...options.map((position) => h("option", { key: position.id || `${kind}-${positionValue(position)}`, value: positionValue(position) }, position.label)),
  ]);
}

function BuilderRow({ index, onCalibrate, onRemove, onUpdate, pool, row }) {
  const estimate = estimateHole(row);
  const audit = holePinAudit(row);
  const elev = formatElevationSummary(row.elevationDeltaFt, estimate.ft);
  const hasCaddie = holeHasCaddieInfo(row);
  const rowClass = row.verified ? "al-row-verified" : undefined;
  const update = (patch) => onUpdate({ ...row, ...patch });

  return h("tr", { className: rowClass }, [
    h("td", { key: "number" }, String(index + 1)),
    h("td", { key: "par" }, h("input", {
      "aria-label": `Hole ${index + 1} par`,
      className: "al-par",
      max: "15",
      min: "1",
      onChange: (event) => update({ par: event.target.value }),
      type: "number",
      value: row.par,
    })),
    h("td", { className: "al-tee", key: "tee" }, h(PositionSelect, {
      "aria-label": `Hole ${index + 1} tee`,
      current: row.tee,
      kind: "tee",
      onChange: (tee) => update({ tee }),
      pool,
      rowKey: row.key,
    })),
    h("td", { className: "al-target", key: "target" }, h(PositionSelect, {
      "aria-label": `Hole ${index + 1} target`,
      current: row.target,
      kind: "target",
      onChange: (target) => update({ target }),
      pool,
      rowKey: row.key,
    })),
    h("td", { key: "manual" }, h("input", {
      "aria-label": `Hole ${index + 1} manual distance in feet`,
      className: "al-manual",
      min: "0",
      onChange: (event) => update({ manualDistance: event.target.value }),
      placeholder: "auto",
      type: "number",
      value: row.manualDistance,
    })),
    h("td", { className: "al-est", key: "estimate" }, [
      row.verified ? h("span", { className: "al-verified", key: "verified" }, "verified") : null,
      h("span", { key: "feet" }, estimate.ft == null ? "none" : `${estimate.ft} ft`),
      estimate.source ? h("span", { className: "src", key: "source" }, ` ${estimate.source}`) : null,
      elev ? h("span", { className: "al-elev-tag", key: "elev" }, ` ${elev.shortText}`) : null,
      hasCaddie ? h("span", { className: "al-rules-badge", key: "rules" }, (row.caddieTags || []).includes("ob") ? "OB" : "Rules") : null,
      audit.status === "drift"
        ? h("span", { className: "al-drift", key: "drift" }, ` ${audit.driftFt > 0 ? "+" : ""}${audit.driftFt} ft vs ${audit.refSource}`)
        : null,
    ]),
    h("td", { key: "remove" }, [
      h("button", { "aria-label": `Calibrate hole ${index + 1} pins`, className: "al-poolitem", key: "pin", onClick: onCalibrate, type: "button" }, "Pin"),
      h("button", { "aria-label": `Remove hole ${index + 1}`, className: "al-poolitem", key: "rm", onClick: onRemove, type: "button" }, "Remove"),
    ]),
  ]);
}

export function AdminLayoutBuilder({ courseAnchor, editingId, name, onNameChange, onRefreshElevation, onReset, onRowsChange, onSave, pending, pool, rows }) {
  const normalizedPool = pool.map(normalizePosition);
  const [calibratingHole, setCalibratingHole] = React.useState(null);
  const [bulkText, setBulkText] = React.useState("");
  const [bulkNote, setBulkNote] = React.useState("");
  const auditSummary = layoutPinAuditSummary(rows);

  function updateRow(index, row) {
    onRowsChange(rows.map((candidate, i) => i === index ? row : candidate));
  }

  function save() {
    onSave({ id: editingId, name, holes: layoutPayload(rows), fetchElevation: true });
  }

  function applyBulkDistances() {
    const parsed = parseBulkHoleDistances(bulkText, rows.length || 18);
    if (!parsed.matched) {
      setBulkNote("No valid distances found. Paste lines like \"1: 297\" or \"297 345 412\".");
      return;
    }
    onRowsChange(rows.map((row, idx) => {
      const ft = parsed.updates.get(idx + 1);
      return ft != null ? { ...row, manualDistance: String(ft) } : row;
    }));
    setBulkNote(`Applied ${parsed.matched} hole distance${parsed.matched === 1 ? "" : "s"}. Save layout to keep them.`);
  }

  function openCalibrator() {
    const firstFlagged = rows.findIndex((row) => {
      const status = holePinAudit(row).status;
      return status === "drift" || status === "missing";
    });
    setCalibratingHole(firstFlagged >= 0 ? firstFlagged : 0);
  }

  return h("div", { className: "al-section", "data-react-admin-layout-builder": "" }, [
    h("h4", { className: "al-h", key: "title" }, "Layout builder"),
    h("p", { className: "al-note", key: "note" }, "Link any tee to any target, set par, and override distance when needed."),
    field({
      id: "alName",
      label: "Layout name",
      children: h("input", {
        id: "alName",
        key: "input",
        maxLength: 60,
        onChange: (event) => onNameChange(event.target.value),
        placeholder: "Main / Safari / Blue",
        value: name,
      }),
    }),
    h("div", { className: "al-audit-bar", key: "audit" }, [
      h("span", { className: "al-note", key: "mapped" }, `${auditSummary.mapped}/${auditSummary.total} holes mapped`),
      auditSummary.drifted > 0 ? h("span", { className: "al-drift", key: "drifted" }, `${auditSummary.drifted} off by >15 ft`) : null,
      rows.length > 0 ? h("button", { className: "admin-btn secondary", key: "cal", onClick: openCalibrator, type: "button" }, "Calibrate pins on map") : null,
      editingId && typeof onRefreshElevation === "function"
        ? h("button", { className: "admin-btn secondary", key: "elev", onClick: onRefreshElevation, type: "button" }, "Refresh elevation")
        : null,
    ]),
    rows.length > 0 ? h("details", { className: "al-bulk-dist", key: "bulk" }, [
      h("summary", { key: "sum" }, "Bulk paste official distances"),
      h("p", { className: "al-note", key: "help" }, "Paste tee-sign footage (\"1: 297\" per line, or a space/comma list) to light up >15 ft pin drift."),
      h("textarea", {
        "aria-label": "Official hole distances",
        key: "input",
        onChange: (event) => setBulkText(event.target.value),
        placeholder: "1: 297\n2: 345\n3: 412",
        rows: 3,
        value: bulkText,
      }),
      h("div", { className: "al-row", key: "actions" }, [
        h("button", { className: "admin-btn secondary", key: "apply", onClick: applyBulkDistances, type: "button" }, "Apply distances"),
        bulkNote ? h("span", { className: "al-note", key: "note", role: "status" }, bulkNote) : null,
      ]),
    ]) : null,
    calibratingHole != null && rows.length > 0 ? h(AdminPinCalibrator, {
      courseAnchor,
      holeIndex: calibratingHole,
      key: "calibrator",
      onClose: () => setCalibratingHole(null),
      onSave: save,
      onSelectHole: setCalibratingHole,
      onUpdateRow: updateRow,
      pending,
      rows,
    }) : null,
    h("div", { className: "admin-table-scroll", key: "table", role: "region", "aria-label": "Layout hole table", tabIndex: 0 }, h("table", { className: "al-holes" }, [
      h("thead", { key: "head" }, h("tr", null, ["#", "Par", "Tee", "Target", "Manual ft", "Est.", ""].map((label) => h("th", { key: label }, label)))),
      h("tbody", { id: "alHoles", key: "body" }, rows.map((row, index) => h(BuilderRow, {
        index,
        key: row.key,
        onCalibrate: () => setCalibratingHole(index),
        onRemove: () => {
          setCalibratingHole((cur) => (cur === index ? null : (cur != null && cur > index ? cur - 1 : cur)));
          onRowsChange(rows.filter((_, i) => i !== index));
        },
        onUpdate: (next) => updateRow(index, next),
        pool: normalizedPool,
        row,
      }))),
    ])),
    h("div", { className: "al-row", key: "actions" }, [
      h("button", { className: "admin-btn secondary", id: "alAddHole", key: "add", onClick: () => onRowsChange([...rows, newHoleRow(rows.length)]), type: "button" }, "+ Add hole"),
      h("button", { className: "admin-btn", disabled: pending, id: "alSaveLayout", key: "save", onClick: save, type: "button" }, pending ? "Saving…" : editingId ? "Update layout" : "Save layout"),
      editingId ? h("button", { className: "admin-btn secondary", id: "alResetLayout", key: "reset", onClick: onReset, type: "button" }, "New (clear)") : null,
    ]),
  ]);
}
