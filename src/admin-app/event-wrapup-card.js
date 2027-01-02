import React from "react";
import { Copy, ExternalLink, FileText, RefreshCw, Wallet } from "lucide-react";

import { resolveApiBase } from "../shared/api-base.js";
import { adminRequest } from "./admin-api.js";

const h = React.createElement;

export function AdminEventWrapUpCard({ event, eventId }) {
  const [recapSlug, setRecapSlug] = React.useState("");
  const [recapBusy, setRecapBusy] = React.useState(false);
  const [syncBusy, setSyncBusy] = React.useState(false);
  const [status, setStatus] = React.useState("");

  React.useEffect(() => {
    setRecapSlug("");
    setStatus("");
    if (!eventId) return undefined;
    const base = resolveApiBase({ datasetKeys: ["authBase"] });
    if (!base) return undefined;
    const controller = new AbortController();
    fetch(`${base}/blog/posts?event_id=${encodeURIComponent(String(eventId))}&limit=1`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (controller.signal.aborted) return;
        const first = Array.isArray(data?.posts) ? data.posts[0] : null;
        if (first && first.slug && first.visibility !== "card") setRecapSlug(String(first.slug));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [eventId]);

  async function generateRecap() {
    if (recapBusy || !eventId) return;
    setRecapBusy(true);
    setStatus("Publishing sports-desk recap…");
    try {
      const response = await adminRequest(`/admin/blog/backfill?event_id=${encodeURIComponent(String(eventId))}`, { method: "POST" });
      if (response.status === 404) {
        setStatus("Event needs final results before generating a recap.");
        return;
      }
      if (!response.ok) {
        setStatus("Couldn't generate recap right now.");
        return;
      }
      const body = await response.json().catch(() => ({}));
      if (body?.slug) {
        setRecapSlug(String(body.slug));
        setStatus("Sports-desk recap is live.");
        return;
      }
      const base = resolveApiBase({ datasetKeys: ["authBase"] });
      const check = base
        ? await fetch(`${base}/blog/posts?event_id=${encodeURIComponent(String(eventId))}&limit=1`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        : null;
      const first = Array.isArray(check?.posts) ? check.posts[0] : null;
      if (first && first.slug && first.visibility !== "card") {
        setRecapSlug(String(first.slug));
        setStatus("Sports-desk recap is live.");
      } else {
        setStatus("Recap sync queued.");
      }
    } catch {
      setStatus("Couldn't reach recap generator.");
    } finally {
      setRecapBusy(false);
    }
  }

  async function syncPdgaResults() {
    if (syncBusy || !eventId) return;
    setSyncBusy(true);
    setStatus("Syncing results from PDGA Live…");
    try {
      const response = await adminRequest(`/admin/events/${encodeURIComponent(String(eventId))}/pdga-sync-results`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (response.ok) {
        setStatus(`Synced ${body.synced || 0} players across ${body.divisions || 1} division${body.divisions === 1 ? "" : "s"} (${body.matchedMembers || 0} matched members).`);
        window.dispatchEvent(new CustomEvent("gvdg:admin-events-refresh-request"));
      } else {
        setStatus(body?.error === "pdga_results_not_ready" ? "PDGA results aren't posted yet." : "Couldn't sync PDGA results right now.");
      }
    } catch {
      setStatus("Couldn't reach PDGA results sync.");
    } finally {
      setSyncBusy(false);
    }
  }

  function openPayouts() {
    window.dispatchEvent(new CustomEvent("gvdg:admin-tab-request", {
      detail: { tab: "registration", eventId: String(eventId) },
    }));
  }

  function cloneEvent() {
    if (!eventId) return;
    window.dispatchEvent(new CustomEvent("gvdg:admin-tab-request", {
      detail: { tab: "create", preserveForm: true },
    }));
    window.dispatchEvent(new CustomEvent("gvdg:admin-event-clone-request", {
      detail: { eventId: String(eventId), event: event || null },
    }));
  }

  return h("section", {
    "aria-label": "Post-event wrap-up",
    className: "admin-surface admin-wrapup-card",
    "data-admin-event-wrapup": "ready",
  }, [
    h("div", { className: "admin-wrapup-head", key: "head" }, [
      h("h4", { className: "al-h", key: "title" }, "Event wrap-up"),
      h("p", { className: "al-note", key: "sub" }, "Close out payouts, publish the recap, share results, or clone this format."),
    ]),
    h("div", { className: "admin-wrapup-actions", key: "actions" }, [
      h("button", { className: "admin-btn", key: "payouts", onClick: openPayouts, type: "button" }, [
        h(Wallet, { "aria-hidden": "true", key: "i", size: 15 }),
        " Payouts & store credit",
      ]),
      event?.pdga_event_id ? h("button", {
        className: "admin-btn secondary",
        "data-wrapup-pdga-sync": "true",
        disabled: syncBusy,
        key: "pdga-sync",
        onClick: () => { void syncPdgaResults(); },
        type: "button",
      }, [
        h(RefreshCw, { "aria-hidden": "true", key: "i", size: 15 }),
        syncBusy ? " Syncing PDGA…" : " Sync PDGA results",
      ]) : null,
      recapSlug
        ? h("a", {
          className: "admin-btn secondary",
          "data-wrapup-recap-link": recapSlug,
          href: `gvdg-blog.html#story/${encodeURIComponent(recapSlug)}`,
          key: "view-recap",
          rel: "noopener noreferrer",
          target: "_blank",
        }, [
          h(FileText, { "aria-hidden": "true", key: "i", size: 15 }),
          " View live recap",
        ])
        : h("button", {
          className: "admin-btn secondary",
          "data-wrapup-generate-recap": "true",
          disabled: recapBusy,
          key: "gen-recap",
          onClick: () => { void generateRecap(); },
          type: "button",
        }, [
          h(FileText, { "aria-hidden": "true", key: "i", size: 15 }),
          recapBusy ? " Generating…" : " Generate recap",
        ]),
      h("a", {
        className: "admin-btn secondary",
        href: `events.html#event/${encodeURIComponent(String(eventId))}`,
        key: "public",
        rel: "noopener noreferrer",
        target: "_blank",
      }, [
        h(ExternalLink, { "aria-hidden": "true", key: "i", size: 15 }),
        " Public results & share card",
      ]),
      h("button", {
        className: "admin-btn secondary",
        "data-wrapup-clone": "true",
        key: "clone",
        onClick: cloneEvent,
        type: "button",
      }, [
        h(Copy, { "aria-hidden": "true", key: "i", size: 15 }),
        " Clone for next event",
      ]),
    ]),
    status ? h("p", { className: "al-note", key: "status", role: "status" }, status) : null,
  ]);
}
