import React from "react";

import { resolveApiBase } from "../shared/api-base.js";
import { readMemberToken } from "../shared/member-session.js";
import { currentAdminActiveTab, currentAdminAuthGateState } from "./admin-shell-state.js";

const h = React.createElement;

function formatStamp(raw) {
  if (!raw) return "";
  const iso = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return String(raw);
  return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function AdminAuditLogPanel() {
  const [entries, setEntries] = React.useState([]);
  const [categories, setCategories] = React.useState([]);
  const [category, setCategory] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [status, setStatus] = React.useState("idle");

  const load = React.useCallback(async (opts = {}) => {
    const token = readMemberToken();
    const base = resolveApiBase();
    if (!token || !base) return;
    const nextCat = opts.category !== undefined ? opts.category : category;
    const nextQ = opts.query !== undefined ? opts.query : query;
    setStatus("loading");
    try {
      const qs = new URLSearchParams({ limit: "60" });
      if (nextCat) qs.set("category", nextCat);
      if (nextQ.trim()) qs.set("q", nextQ.trim());
      const res = await fetch(`${base}/admin/audit?${qs.toString()}`, {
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
  }, [category, query]);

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
    void load();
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
      h("button", { className: "admin-btn secondary", disabled: status === "loading", key: "go", type: "submit" },
        status === "loading" ? "Loading…" : "Refresh"),
    ]),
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
