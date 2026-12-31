import React from "react";
import { RefreshCw } from "lucide-react";

import { request } from "./api.js";
import { PdgaCredit, PdgaLink, pdgaPlayerHref } from "../shared/pdga-credit.js";

const h = React.createElement;

export function ScoutingReportCard({ token }) {
  const [state, setState] = React.useState({ status: "idle", report: null, error: "" });
  const [refreshing, setRefreshing] = React.useState(false);

  const load = React.useCallback(async (force = false) => {
    if (!token) return;
    if (force) setRefreshing(true);
    else setState((s) => ({ ...s, status: "loading", error: "" }));
    try {
      const res = await request(`/blog/scouting/me${force ? "?refresh=1" : ""}`, { token });
      if (!res.ok) {
        setState((s) => ({
          status: "error",
          report: s.report,
          error: res.status === 429 ? "Try refreshing again in a little while." : "Could not load your scouting report right now.",
        }));
        return;
      }
      const data = await res.json();
      setState({ status: "ready", report: data?.report || null, error: "" });
    } catch {
      setState((s) => ({ status: "error", report: s.report, error: "Could not load your scouting report right now." }));
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  React.useEffect(() => {
    void load(false);
  }, [load]);

  if (!token) return null;
  const report = state.report;

  return h("section", {
    "aria-label": "Scouting report and improvement plan",
    className: "player-card scouting-card",
    "data-member-scouting-card": state.status,
  }, [
    h("div", { className: "scouting-card-head", key: "head" }, [
      h("div", { key: "copy" }, [
        h("h3", { className: "dash-subtitle", key: "title" }, report?.headline || "Scouting report & next steps"),
        report?.pdgaNo ? h("p", { className: "dash-note", key: "pdga" }, [
          h(PdgaLink, { href: pdgaPlayerHref(report.pdgaNo) }, `PDGA #${report.pdgaNo}`),
        ]) : null,
      ]),
      h("button", {
        className: "dashboard-action scouting-refresh-btn",
        disabled: refreshing || state.status === "loading",
        key: "refresh",
        onClick: () => void load(true),
        type: "button",
      }, [
        h(RefreshCw, { "aria-hidden": "true", key: "ico", size: 14 }),
        refreshing ? "Refreshing…" : "Refresh",
      ]),
    ]),
    state.status === "loading" && !report ? h("p", { className: "dash-note", key: "loading", role: "status" }, "Building your scouting report from club & PDGA stats…") : null,
    state.error ? h("p", { className: "dash-note", key: "err", role: "alert" }, state.error) : null,
    report ? h("div", { className: "scouting-card-body", key: "body" }, [
      Array.isArray(report.metrics) && report.metrics.length
        ? h("div", { className: "scouting-pills", key: "pills" }, report.metrics.map((m, i) => (
          h("span", { className: "scouting-pill", key: `${m.label}-${i}` }, `${m.label}: ${m.value}`)
        )))
        : null,
      ...(Array.isArray(report.paragraphs) ? report.paragraphs : [report.writeup]).filter(Boolean).map((p, i) => (
        h("p", { className: "scouting-copy", key: `p-${i}` }, p)
      )),
      Array.isArray(report.recommendations) && report.recommendations.length
        ? h("ol", { className: "scouting-recs", key: "recs" }, report.recommendations.map((rec, i) => (
          h("li", { className: "scouting-rec", key: `${rec.title}-${i}` }, [
            h("strong", { key: "t" }, rec.title),
            rec.metric ? h("span", { className: "scouting-rec-metric", key: "m" }, ` (${rec.metric})`) : null,
            h("p", { key: "a" }, rec.action),
          ])
        )))
        : null,
      h("a", { className: "dashboard-action scouting-blog-link", href: "gvdg-blog.html#scouting", key: "blog" }, "Open Club Blog scouting directory"),
    ]) : null,
    h(PdgaCredit, { key: "pdga-credit" }),
  ]);
}
