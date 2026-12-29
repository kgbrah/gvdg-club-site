import React from "react";

import { resolveApiBase } from "../shared/api-base.js";
import { readMemberToken } from "../shared/member-session.js";
import { toPar } from "./scoring-model.js";

const h = React.createElement;

export function AdminEventResultsTable({ eventId }) {
  const [rows, setRows] = React.useState([]);
  const [status, setStatus] = React.useState("idle");
  const [editingId, setEditingId] = React.useState(null);
  const [draft, setDraft] = React.useState({ place: "", total: "", to_par: "" });
  const [saving, setSaving] = React.useState(false);
  const [message, setMessage] = React.useState("");

  const load = React.useCallback(async () => {
    const base = resolveApiBase();
    if (!eventId || !base) return;
    setStatus("loading");
    setMessage("");
    try {
      const res = await fetch(`${base}/events/${encodeURIComponent(eventId)}/results`);
      if (!res.ok) throw new Error("load_failed");
      const data = await res.json();
      setRows(Array.isArray(data?.results) ? data.results : []);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [eventId]);

  React.useEffect(() => {
    setEditingId(null);
    void load();
  }, [load]);

  function startEdit(row) {
    setEditingId(row.id);
    setDraft({
      place: row.place == null ? "" : String(row.place),
      total: row.total == null ? "" : String(row.total),
      to_par: row.to_par == null ? "" : String(row.to_par),
    });
    setMessage("");
  }

  async function saveEdit(row) {
    const token = readMemberToken();
    const base = resolveApiBase();
    if (!token || !base || saving) return;
    const body = {};
    const total = parseInt(draft.total, 10);
    if (!Number.isInteger(total) || total < 1 || total > 500) {
      setMessage("Total strokes must be an integer between 1 and 500.");
      return;
    }
    body.total = total;
    if (draft.to_par.trim() === "") body.to_par = null;
    else {
      const tp = parseInt(draft.to_par, 10);
      if (!Number.isInteger(tp) || tp < -100 || tp > 300) {
        setMessage("To par must be an integer between -100 and 300.");
        return;
      }
      body.to_par = tp;
    }
    if (draft.place.trim() === "") body.place = null;
    else {
      const pl = parseInt(draft.place, 10);
      if (!Number.isInteger(pl) || pl < 1) {
        setMessage("Place must be a positive integer.");
        return;
      }
      body.place = pl;
    }
    setSaving(true);
    setMessage("");
    try {
      const res = await fetch(`${base}/admin/events/${encodeURIComponent(eventId)}/results/${encodeURIComponent(row.id)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMessage(err.error ? `Save failed (${err.error}).` : "Could not save result.");
        return;
      }
      const data = await res.json();
      const updated = data?.result;
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ...(updated || body) } : r)));
      setEditingId(null);
      setMessage(`Updated ${row.name} — rating recalculation queued.`);
    } catch {
      setMessage("Could not save result.");
    } finally {
      setSaving(false);
    }
  }

  return h("div", { className: "admin-scoring-card-block admin-results-editor", "data-admin-results-editor": status }, [
    h("h4", { className: "al-h", key: "title" }, "Finalized results (post-final corrections)"),
    h("p", { className: "al-note", key: "note" }, "Fix a mis-scored total, to-par, or finishing place directly without reopening the round."),
    message ? h("p", { className: "al-note", key: "msg", role: "status" }, message) : null,
    status === "loading" ? h("p", { className: "al-note", key: "loading", role: "status" }, "Loading saved results…") : null,
    status === "error" ? h("p", { className: "al-note err", key: "err", role: "alert" }, "Could not load finalized results.") : null,
    status === "ready" && rows.length === 0 ? h("p", { className: "al-note", key: "empty" }, "No finalized D1 result rows recorded for this event yet.") : null,
    rows.length > 0 ? h("div", { className: "admin-table-wrap", key: "wrap" }, h("table", { className: "admin-results-table" }, [
      h("thead", { key: "th" }, h("tr", null, [
        h("th", { key: "pl" }, "Place"),
        h("th", { key: "nm" }, "Player"),
        h("th", { key: "tot" }, "Total"),
        h("th", { key: "tp" }, "To par"),
        h("th", { key: "rt" }, "Rating"),
        h("th", { key: "act" }, "Action"),
      ])),
      h("tbody", { key: "tb" }, rows.map((row) => {
        const isEditing = editingId === row.id;
        return h("tr", { key: row.id, "data-result-row": row.id }, [
          h("td", { key: "pl" }, isEditing
            ? h("input", {
              "aria-label": `Place for ${row.name}`,
              className: "admin-res-in",
              min: 1,
              onChange: (e) => setDraft((d) => ({ ...d, place: e.target.value })),
              type: "number",
              value: draft.place,
            })
            : (row.place == null ? "—" : `#${row.place}`)),
          h("td", { key: "nm" }, row.name),
          h("td", { key: "tot" }, isEditing
            ? h("input", {
              "aria-label": `Total strokes for ${row.name}`,
              className: "admin-res-in",
              max: 500,
              min: 1,
              onChange: (e) => setDraft((d) => ({ ...d, total: e.target.value })),
              type: "number",
              value: draft.total,
            })
            : (row.total == null ? "—" : String(row.total))),
          h("td", { key: "tp" }, isEditing
            ? h("input", {
              "aria-label": `To par for ${row.name}`,
              className: "admin-res-in",
              max: 300,
              min: -100,
              onChange: (e) => setDraft((d) => ({ ...d, to_par: e.target.value })),
              type: "number",
              value: draft.to_par,
            })
            : (row.to_par == null ? "—" : toPar(row.to_par))),
          h("td", { key: "rt" }, row.rating == null ? "—" : String(row.rating)),
          h("td", { key: "act" }, isEditing
            ? h("div", { className: "admin-res-acts" }, [
              h("button", { className: "admin-btn", disabled: saving, key: "s", onClick: () => void saveEdit(row), type: "button" }, saving ? "Saving…" : "Save"),
              h("button", { className: "admin-btn secondary", disabled: saving, key: "c", onClick: () => setEditingId(null), type: "button" }, "Cancel"),
            ])
            : h("button", { className: "admin-btn secondary", onClick: () => startEdit(row), type: "button" }, "Edit")),
        ]);
      })),
    ])) : null,
  ]);
}
