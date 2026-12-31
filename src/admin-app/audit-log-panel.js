import React from "react";
import { Download } from "lucide-react";

import { resolveApiBase } from "../shared/api-base.js";
import { readMemberToken } from "../shared/member-session.js";
import { currentAdminActiveTab, currentAdminAuthGateState } from "./admin-shell-state.js";
import { auditEntriesToCsv } from "./audit-csv.js";

const h = React.createElement;

function formatStamp(raw) {
  if (!raw) return "";
  const iso = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return String(raw);
  return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function buildAuditQuery({ category, fromDate, limit, query, toDate }) {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (category) qs.set("category", category);
  if (query.trim()) qs.set("q", query.trim());
  if (fromDate) qs.set("from", fromDate);
  if (toDate) qs.set("to", toDate);
  return qs.toString();
}

export function AdminAuditLogPanel() {
  const [entries, setEntries] = React.useState([]);
  const [categories, setCategories] = React.useState([]);
  const [category, setCategory] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [status, setStatus] = React.useState("idle");
  const [exporting, setExporting] = React.useState(false);
  const [exportNotice, setExportNotice] = React.useState("");

  const load = React.useCallback(async (opts = {}) => {
    const token = readMemberToken();
    const base = resolveApiBase();
    if (!token || !base) return;
    const nextCat = opts.category !== undefined ? opts.category : category;
    const nextQ = opts.query !== undefined ? opts.query : query;
    const nextFrom = opts.fromDate !== undefined ? opts.fromDate : fromDate;
    const nextTo = opts.toDate !== undefined ? opts.toDate : toDate;
    setStatus("loading");
    try {
      const qs = buildAuditQuery({
        category: nextCat,
        fromDate: nextFrom,
        limit: 60,
        query: nextQ,
        toDate: nextTo,
      });
      const res = await fetch(`${base}/admin/audit?${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("load_failed");
      const data = await res.json();
      setEntries(Array.isArray(data?.entries) ? data.entries : []);
      if (Array.isArray(data?.categories)) setCategories(data.categories);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [category, fromDate, query, toDate]);

  React.useEffect(() => {
    let activeTab = currentAdminActiveTab();
    let authed = currentAdminAuthGateState()?.status === "panel";
    const maybeLoad = () => {
      if (authed && activeTab === "data-archive") void load();
    };
    const onTab = (e) => {
      activeTab = e.detail?.tab || currentAdminActiveTab();
      maybeLoad();
    };
    const onGate = (e) => {
      authed = (e.detail?.status || currentAdminAuthGateState()?.status) === "panel";
      maybeLoad();
    };
    window.addEventListener("gvdg:admin-active-tab", onTab);
    window.addEventListener("gvdg:admin-auth-gate", onGate);
    maybeLoad();
    return () => {
      window.removeEventListener("gvdg:admin-active-tab", onTab);
      window.removeEventListener("gvdg:admin-auth-gate", onGate);
    };
  }, [load]);

  function onSubmit(event) {
    event.preventDefault();
    setExportNotice("");
    void load();
  }

  async function exportCsv() {
    const token = readMemberToken();
    const base = resolveApiBase();
    if (!token || !base || exporting) return;
    setExporting(true);
    setExportNotice("");
    try {
      const qs = buildAuditQuery({
        category,
        fromDate,
        limit: 500,
        query,
        toDate,
      });
      const res = await fetch(`${base}/admin/audit?${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("export_failed");
      const data = await res.json();
      const rows = Array.isArray(data?.entries) ? data.entries : [];
      const csv = auditEntriesToCsv(rows);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 10);
      const link = document.createElement("a");
      link.href = url;
      link.download = `gvdg-audit-log-${stamp}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
      setExportNotice(`Exported ${rows.length} audit ${rows.length === 1 ? "entry" : "entries"} to CSV.`);
    } catch {
      setExportNotice("Could not export audit CSV.");
    } finally {
      setExporting(false);
    }
  }

  return h("div", { className: "admin-audit-log", "data-admin-audit-log": status }, [
    h("form", { className: "admin-audit-filters", key: "filters", onSubmit }, [
      h("select", {
        "aria-label": "Filter audit category",
        key: "cat",
        onChange: (e) => {
          const val = e.target.value;
          setCategory(val);
          void load({ category: val });
        },
        value: category,
      }, [
        h("option", { key: "all", value: "" }, "All categories"),
        ...categories.map((cat) => h("option", { key: cat, value: cat }, cat)),
      ]),
      h("input", {
        "aria-label": "Search audit log",
        key: "q",
        maxLength: 80,
        onChange: (e) => setQuery(e.target.value),
        placeholder: "Search admin, target, or action…",
        type: "search",
        value: query,
      }),
      h("input", {
        "aria-label": "From date",
        className: "admin-audit-date",
        key: "from",
        onChange: (e) => {
          const val = e.target.value;
          setFromDate(val);
          void load({ fromDate: val });
        },
        title: "From date",
        type: "date",
        value: fromDate,
      }),
      h("input", {
        "aria-label": "To date",
        className: "admin-audit-date",
        key: "to",
        onChange: (e) => {
          const val = e.target.value;
          setToDate(val);
          void load({ toDate: val });
        },
        title: "To date",
        type: "date",
        value: toDate,
      }),
      h("button", { className: "admin-btn secondary", disabled: status === "loading", key: "go", type: "submit" },
        status === "loading" ? "Loading…" : "Refresh"),
      h("button", {
        className: "admin-btn secondary admin-audit-export-btn",
        "data-admin-audit-export": "csv",
        disabled: exporting || status === "loading",
        key: "csv",
        onClick: () => void exportCsv(),
        type: "button",
      }, [
        h(Download, { "aria-hidden": "true", key: "ico", size: 15 }),
        exporting ? "Exporting…" : "Export CSV",
      ]),
    ]),
    exportNotice ? h("p", { className: "al-note", key: "export-note", role: "status" }, exportNotice) : null,
    status === "error" ? h("p", { className: "al-note err", key: "err", role: "alert" }, "Could not load audit trail.") : null,
    status === "ready" && entries.length === 0
      ? h("p", { className: "al-note", key: "empty" }, "No admin activity recorded matching this filter yet.")
      : null,
    entries.length > 0 ? h("ul", { className: "admin-audit-list", key: "list" }, entries.map((row) => (
      h("li", { className: "admin-evrow admin-audit-row", key: row.id }, [
        h("div", { className: "admin-audit-main", key: "main" }, [
          h("strong", { key: "sum" }, row.summary),
          h("span", { className: "admin-event-meta", key: "meta" }, [
            row.actorName || row.actorId,
            row.category,
            formatStamp(row.createdAt),
          ].filter(Boolean).join(" · ")),
        ]),
        h("code", { className: "admin-audit-action", key: "act" }, row.action),
      ])
    ))) : null,
  ]);
}
