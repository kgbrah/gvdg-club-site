import React from "react";
import { Check, Copy } from "lucide-react";

import { resolveApiBase } from "../shared/api-base.js";
import { readMemberToken } from "../shared/member-session.js";
import { formatEventRecap } from "./event-recap.js";
import { toPar } from "./scoring-model.js";

const h = React.createElement;

export function AdminEventResultsTable({ event = null, eventId }) {
  const [rows, setRows] = React.useState([]);
  const [status, setStatus] = React.useState("idle");
  const [editingId, setEditingId] = React.useState(null);
  const [draft, setDraft] = React.useState({ place: "", total: "", to_par: "" });
  const [saving, setSaving] = React.useState(false);
  const [copying, setCopying] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [recapPreview, setRecapPreview] = React.useState("");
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
    setCopied(false);
    setRecapPreview("");
    void load();
  }, [load]);

  const handleEventsRefresh = React.useEffectEvent((event) => {
    const detailId = event.detail?.eventId;
    if (!detailId || String(detailId) === String(eventId)) void load();
  });

  React.useEffect(() => {
    window.addEventListener("gvdg:admin-events-refresh-request", handleEventsRefresh);
    return () => window.removeEventListener("gvdg:admin-events-refresh-request", handleEventsRefresh);
  }, []);

  async function copyRecap() {
    if (copying || !eventId || !rows.length) return;
    const base = resolveApiBase();
    setCopying(true);
    setCopied(false);
    setMessage("");
    try {
      const [ctpsRes, aceRes] = base
        ? await Promise.allSettled([
          fetch(`${base}/events/${encodeURIComponent(eventId)}/ctps`).then((r) => (r.ok ? r.json() : null)),
          fetch(`${base}/events/${encodeURIComponent(eventId)}/ace-pot`).then((r) => (r.ok ? r.json() : null)),
        ])
        : [{ status: "rejected" }, { status: "rejected" }];
      const ctps = ctpsRes.status === "fulfilled" && Array.isArray(ctpsRes.value?.ctps) ? ctpsRes.value.ctps : [];
      const acePot = aceRes.status === "fulfilled" ? (aceRes.value?.ace_pot ?? aceRes.value?.acePot ?? null) : null;
      const text = formatEventRecap({
        event: event && typeof event === "object" ? { ...event, id: event.id ?? eventId } : { id: eventId },
        results: rows,
        ctps,
        acePot,
        siteUrl: window.location?.origin || "https://gvdgclub.com",
      });
      setRecapPreview(text);
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setMessage("Recap copied — ready to paste into Facebook or group chat.");
      } else {
        setMessage("Recap generated below — copy from the preview.");
      }
    } catch {
      setMessage("Recap generated below — clipboard blocked, copy from the preview.");
    } finally {
      setCopying(false);
    }
  }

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
    h("div", { className: "admin-results-head", key: "head" }, [
      h("h4", { className: "al-h", key: "title" }, "Finalized results (post-final corrections)"),
      rows.length > 0 ? h("button", {
        className: "admin-btn secondary admin-recap-btn",
        "data-admin-copy-recap": copied ? "copied" : "ready",
        disabled: copying,
        key: "recap",
        onClick: () => void copyRecap(),
        type: "button",
      }, [
        h(copied ? Check : Copy, { "aria-hidden": "true", key: "ico", size: 15 }),
        copying ? "Building recap…" : copied ? "Recap copied" : "Copy recap",
      ]) : null,
    ]),
    h("p", { className: "al-note", key: "note" }, "Fix a mis-scored total, to-par, or finishing place directly without reopening the round."),
    message ? h("p", { className: "al-note", key: "msg", role: "status" }, message) : null,
    recapPreview ? h("details", { className: "admin-recap-details", key: "preview" }, [
      h("summary", { key: "sum" }, "Preview recap text"),
      h("pre", { className: "admin-recap-preview", key: "pre" }, recapPreview),
    ]) : null,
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
