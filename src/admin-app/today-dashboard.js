import React from "react";

import { adminRequest } from "./admin-api.js";
import { publishAdminMessageState } from "./admin-shell-state.js";
import { counterHandoffs, deskSummary, handoffLabel, holdDeskOrder } from "./desk-model.js";
import { useSettledWhileLoading } from "../shared/settled-state.js";
import { repeatSavePayload } from "./event-form-model.js";
import {
  bucketAdminEvents,
  formatAdminEventPlace,
  formatAdminEventWhen,
  normalizeAdminEvent,
  pickTodayEvent,
  pickWrapUpEvents,
} from "./admin-events-model.js";
import { syncPdgaEventResultsAction } from "./pdga-sync-action.js";
import { nextWeekOffer } from "./repeat-draft.js";
import { clubToday } from "../shared/events-model.js";
import { AdminPushCard } from "./admin-push.js";
import { AdminOrdersBadge } from "./orders-badge.js";
import { AdminNeedsBadge, useAdminNeeds } from "./admin-needs.js";
import { showUndoToast } from "../shared/undo-toast.js";
import { resolveApiBase } from "../shared/api-base.js";
import { CourseConditionAlert } from "../shared/course-condition-alert.js";
import { matchEventCourseCondition, useRecentCourseConditions } from "../shared/course-conditions-model.js";

const h = React.createElement;
const AdminTodayQuickTriage = React.lazy(() => import("./today-inbox-triage.js").then((m) => ({ default: m.AdminTodayQuickTriage })));
const CheckinToolsDialog = React.lazy(() => import("./checkin-tools-dialog.js").then((m) => ({ default: m.CheckinToolsDialog })));
const EMPTY_STATE = { status: "loading", events: [] };
const EMPTY_DESK = { eventId: "", players: [], walkups: [], order: [], status: "idle" };

function dispatchRequest(name, detail = {}) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function requestTab(tab, extra = {}) {
  dispatchRequest("gvdg:admin-tab-request", { tab, ...extra });
}

function statusChip(status) {
  const label = status === "live" ? "Live" : status === "scheduled" ? "Scheduled" : status;
  return h("span", { className: `admin-badge ${status}`, key: "status" }, label);
}

function DeskLine({ onTap, player }) {
  const settled = player.checkedIn && player.paid;
  const note = !player.paid ? "Owes" : player.checkedIn ? "Here" : "Not here";
  return h("button", {
    className: settled ? "admin-desk-line in" : "admin-desk-line",
    onClick: () => onTap(player, !settled),
    type: "button",
  }, [
    h("span", { key: "name" }, player.name),
    h("span", { key: "note" }, note),
  ]);
}

export function MorningDesk({ event }) {
  const [desk, setDesk] = React.useState(EMPTY_DESK);
  const [filterText, setFilterText] = React.useState("");
  const [walkupOpen, setWalkupOpen] = React.useState(false);
  const [walkupName, setWalkupName] = React.useState("");
  const [walkupDivision, setWalkupDivision] = React.useState("");
  const [walkupBusy, setWalkupBusy] = React.useState(false);
  const [qrOpen, setQrOpen] = React.useState(false);
  const deskPaidIds = React.useRef(new Set());
  const eventId = event && event.id ? String(event.id) : "";

  React.useEffect(() => {
    deskPaidIds.current.clear();
  }, [eventId]);

  React.useEffect(() => {
    if (!eventId) return undefined;
    function update(message) {
      const detail = message.detail && typeof message.detail === "object" ? message.detail : EMPTY_DESK;
      if (String(detail.eventId || "") !== eventId) return;
      const players = Array.isArray(detail.players) ? detail.players : [];
      const walkups = Array.isArray(detail.walkups) ? detail.walkups : [];
      setDesk((current) => ({
        eventId,
        players,
        walkups,
        order: holdDeskOrder(players, current.eventId === eventId ? current.order : []),
        status: detail.status === "loading" || detail.status === "error" ? detail.status : "ready",
      }));
    }
    window.addEventListener("gvdg:admin-desk", update);
    setDesk({ ...EMPTY_DESK, eventId, status: "loading" });
    dispatchRequest("gvdg:admin-desk-request", { eventId });
    return () => window.removeEventListener("gvdg:admin-desk", update);
  }, [eventId]);

  if (!eventId || desk.status === "idle" || desk.status === "loading") {
    return h("p", { className: "dash-note", key: "desk" }, "Checking the line…");
  }
  if (desk.status === "error") {
    return h("div", { className: "admin-desk", key: "desk" }, [
      h("p", { className: "dash-note", key: "error", role: "alert" }, "Couldn’t load the check-in line."),
      h("button", { className: "admin-btn", key: "score", onClick: () => requestTab("scoring", { eventId }), type: "button" }, "Open scoring"),
    ]);
  }
  const byId = new Map(desk.players.map((player) => [String(player.id != null ? player.id : player.name), player]));
  const line = desk.order.map((id) => byId.get(id)).filter(Boolean);
  const needle = filterText.trim().toLowerCase();
  const visibleLine = needle
    ? line.filter((player) => String(player?.name || "").toLowerCase().includes(needle))
    : line;
  const visibleWalkups = needle
    ? desk.walkups.filter((player) => String(player?.name || "").toLowerCase().includes(needle))
    : desk.walkups;
  const summary = deskSummary(desk.players);
  const totalHere = summary.here + desk.walkups.length;
  const totalCount = summary.line.length + desk.walkups.length;
  const canStart = summary.ready || !summary.line.length;
  const uncheckedCount = desk.players.filter((player) => !player.checkedIn).length;

  async function submitWalkup(submitEvent) {
    submitEvent.preventDefault();
    const name = walkupName.trim();
    if (!name || walkupBusy || !eventId) return;
    setWalkupBusy(true);
    try {
      const response = await adminRequest(`/admin/events/${encodeURIComponent(eventId)}/players`, {
        method: "POST",
        body: { name, division: walkupDivision.trim() || undefined },
      });
      if (response.ok) {
        setWalkupName("");
        setWalkupDivision("");
        setWalkupOpen(false);
        publishAdminMessageState({ text: `Added walk-up ${name}`, ok: true });
        dispatchRequest("gvdg:admin-desk-request", { eventId, quiet: true, refreshRoster: true });
      } else {
        const err = await response.json().catch(() => ({}));
        const message = err?.error === "already_registered"
          ? "That player is already on this event."
          : err?.error === "scoring_started"
            ? (err.message || "Live scoring already started — add players on the scorecard instead.")
            : "Couldn't add walk-up player.";
        publishAdminMessageState({ text: message, ok: false });
      }
    } catch {
      publishAdminMessageState({ text: "Couldn't add walk-up player.", ok: false });
    } finally {
      setWalkupBusy(false);
    }
  }
  function tap(player, settle) {
    const key = String(player.id);
    const prevCheckedIn = Boolean(player.checkedIn);
    const prevPaid = Boolean(player.paid);
    let unpay = false;
    if (settle && !prevPaid) {
      deskPaidIds.current.add(key);
    } else if (!settle && deskPaidIds.current.has(key)) {
      deskPaidIds.current.delete(key);
      unpay = true;
    }
    setDesk((current) => ({
      ...current,
      players: current.players.map((row) => row.id === player.id ? { ...row, checkedIn: settle, paid: settle ? true : unpay ? false : row.paid } : row),
    }));
    dispatchRequest("gvdg:admin-desk-tap-request", { eventId, registrationId: player.id, settle, unpay });
    showUndoToast({
      message: settle
        ? (prevPaid ? `Checked in ${player.name}` : `Checked in & marked paid: ${player.name}`)
        : `Unchecked ${player.name}`,
      onUndo: () => {
        if (settle && !prevPaid) deskPaidIds.current.delete(key);
        else if (unpay) deskPaidIds.current.add(key);
        setDesk((current) => ({
          ...current,
          players: current.players.map((row) => row.id === player.id ? { ...row, checkedIn: prevCheckedIn, paid: prevPaid } : row),
        }));
        dispatchRequest("gvdg:admin-desk-tap-request", {
          eventId,
          registrationId: player.id,
          settle: prevCheckedIn && prevPaid,
          unpay: !prevPaid && settle,
        });
      },
    });
  }
  return h("div", { className: "admin-desk", key: "desk" }, [
    h("div", { className: "admin-desk-head", key: "head" }, [
      h("p", { className: "admin-pane-kicker", key: "count" }, !totalCount ? "No one on the list yet." : (summary.waiting === 0 && totalCount > 0) ? "Everyone is here." : `${totalHere} here${summary.owe ? ` · ${summary.owe} still owe` : ""}`),
      h("div", { className: "admin-desk-head-actions", key: "actions" }, [
        h("button", {
          className: "admin-chip",
          "data-desk-checkin-qr": "true",
          key: "qr-btn",
          onClick: () => setQrOpen(true),
          type: "button",
        }, "Check-in QR"),
        h("button", {
          className: "admin-chip",
          "data-desk-walkup-toggle": "true",
          key: "walkup-btn",
          onClick: () => setWalkupOpen((open) => !open),
          type: "button",
        }, walkupOpen ? "Close" : "+ Walk-up"),
      ]),
    ]),
    qrOpen ? h(React.Suspense, { fallback: null, key: `qr-dialog-${eventId}` }, h(CheckinToolsDialog, {
      eventId,
      eventName: event?.name || "Club event",
      key: `qr-${eventId}`,
      onClose: () => setQrOpen(false),
      open: qrOpen,
      uncheckedCount,
    })) : null,
    walkupOpen ? h("form", { className: "admin-desk-walkup", key: "walkup-form", onSubmit: (e) => { void submitWalkup(e); } }, [
      h("input", {
        "aria-label": "Walk-up player name",
        autoFocus: true,
        key: "name",
        maxLength: 60,
        onChange: (e) => setWalkupName(e.target.value),
        placeholder: "Player name",
        required: true,
        type: "text",
        value: walkupName,
      }),
      h("input", {
        "aria-label": "Walk-up division (optional)",
        key: "div",
        maxLength: 20,
        onChange: (e) => setWalkupDivision(e.target.value),
        placeholder: "Division (opt)",
        type: "text",
        value: walkupDivision,
      }),
      h("button", { className: "admin-btn", disabled: walkupBusy || !walkupName.trim(), key: "save", type: "submit" }, walkupBusy ? "Adding…" : "Add walk-up"),
    ]) : null,
    line.length + desk.walkups.length >= 6 ? h("div", { className: "admin-desk-tools", key: "filter" }, [
      h("input", {
        "aria-label": "Filter check-in line",
        key: "input",
        onChange: (e) => setFilterText(e.target.value),
        placeholder: "Filter players…",
        type: "search",
        value: filterText,
      }),
    ]) : null,
    ...visibleLine.map((player) => h(DeskLine, { key: player.id || player.name, onTap: tap, player })),
    ...visibleWalkups.map((walkup, idx) => h("div", {
      className: "admin-desk-line in",
      "data-desk-walkup-id": walkup.id != null ? String(walkup.id) : `w-${idx}`,
      key: `walkup-${walkup.id ?? idx}`,
    }, [
      h("span", { key: "name" }, walkup.name),
      h("span", { key: "note" }, walkup.division ? `Walk-up · ${walkup.division}` : "Walk-up"),
    ])),
    needle && !visibleLine.length && !visibleWalkups.length ? h("p", { className: "dash-note", key: "no-match", role: "status" }, "No players match that filter.") : null,
    canStart && event.status !== "live" ? h("button", {
      className: "admin-btn",
      key: "score",
      onClick: () => requestTab("scoring", { eventId }),
      type: "button",
    }, "Start scoring") : null,
  ]);
}

function HandoffCard({ order }) {
  const [busy, setBusy] = React.useState(false);
  const currentRequest = React.useRef("");
  const pendingUndoRef = React.useRef(null);
  React.useEffect(() => {
    function finish(event) {
      if (!currentRequest.current || event.detail?.requestId !== currentRequest.current) return;
      const pending = pendingUndoRef.current;
      currentRequest.current = "";
      pendingUndoRef.current = null;
      setBusy(false);
      if (event.detail?.ok === true && pending) {
        showUndoToast({
          message: `Marked ${pending.label} ${pending.nextStatus === "completed" ? "handed off" : "ready"}`,
          onUndo: () => {
            dispatchRequest("gvdg:admin-order-save-request", {
              order: pending.orderSource,
              requestId: `handoff-undo-${pending.orderSource?.id || "order"}-${Date.now()}`,
              status: pending.prevStatus,
            });
          },
        });
      }
    }
    window.addEventListener("gvdg:admin-order-action-result", finish);
    return () => window.removeEventListener("gvdg:admin-order-action-result", finish);
  }, []);
  if (!order) return null;
  const ready = order.status === "ready";
  return h("div", { className: "admin-today-card admin-handoff", key: "handoff" }, [
    h("div", { className: "ev-name", key: "who" }, handoffLabel(order)),
    h("p", { className: "admin-event-meta", key: "state" }, ready ? "Ready to hand off" : "Order waiting"),
    h("button", {
      className: "admin-btn",
      disabled: busy,
      key: "act",
      onClick: () => {
        if (busy) return;
        const requestId = `handoff-${order.id}`;
        const nextStatus = ready ? "completed" : "ready";
        currentRequest.current = requestId;
        pendingUndoRef.current = {
          requestId,
          orderSource: order.source,
          prevStatus: order.status,
          nextStatus,
          label: handoffLabel(order),
        };
        setBusy(true);
        dispatchRequest("gvdg:admin-order-save-request", {
          order: order.source,
          requestId,
          status: nextStatus,
        });
      },
      type: "button",
    }, busy ? "Saving…" : ready ? "Handed off" : "Mark ready"),
  ]);
}

function QueueLinks() {
  return h("div", { className: "admin-queue-links" }, [
    h("button", { className: "admin-chip", key: "orders", type: "button", onClick: () => requestTab("orders", { filter: "new" }) }, [
      "New orders", h(AdminOrdersBadge, { key: "badge" }),
    ]),
    h("button", { className: "admin-chip", key: "applications", type: "button", onClick: () => requestTab("applications") }, [
      "Member applications", h(AdminNeedsBadge, { key: "badge", tab: "members" }),
    ]),
  ]);
}

function NeedsYou() {
  const { items, ready } = useAdminNeeds();
  if (!ready && !items.length) return null;
  return h("section", { className: "admin-needs" }, [
    h("h3", { className: "admin-pane-kicker", key: "title" }, "Needs you"),
    items.length
      ? h("div", { className: "admin-needs-list", key: "list" }, items.map((item) => h("button", {
        className: "admin-needs-row",
        key: item.id,
        onClick: () => requestTab(item.id === "applications" ? "applications" : item.tab, { filter:
          ({ "bag-requests": "requests", "bag-challenges": "challenges", "tee-signs": "candidate", shelf: "stock", orders: "new" })[item.id],
        }),
        type: "button",
      }, [
        h("span", { className: "admin-needs-copy", key: "copy" }, [
          h("strong", { key: "label" }, item.label),
          h("span", { key: "detail" }, item.detail),
        ]),
        h("span", { className: "orders-badge", key: "count" }, String(item.count)),
      ])))
      : h("p", { className: "dash-note", key: "clear" }, "All clear."),
  ]);
}

export function AdminTodayDashboard() {
  const [state, setState] = React.useState(EMPTY_STATE);
  const [orderRows, setOrderRows] = React.useState([]);
  const [repeatBusy, setRepeatBusy] = React.useState(false);
  const [pdgaSyncId, setPdgaSyncId] = React.useState("");
  const repeatRequest = React.useRef("");

  React.useEffect(() => {
    function finishRepeat(event) {
      if (!repeatRequest.current || event.detail?.requestId !== repeatRequest.current) return;
      repeatRequest.current = "";
      setRepeatBusy(false);
    }
    window.addEventListener("gvdg:admin-event-save-result", finishRepeat);
    return () => window.removeEventListener("gvdg:admin-event-save-result", finishRepeat);
  }, []);

  React.useEffect(() => {
    function updateEvents(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : EMPTY_STATE;
      setState({
        status: detail.status === "loading" || detail.status === "error" ? detail.status : "ready",
        events: Array.isArray(detail.events) ? detail.events.map(normalizeAdminEvent) : [],
      });
    }
    function updateOrderRows(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      if (detail.status === "loading") return;
      setOrderRows(Array.isArray(detail.orders) ? detail.orders : []);
    }
    window.addEventListener("gvdg:admin-events-list", updateEvents);
    window.addEventListener("gvdg:admin-orders-list", updateOrderRows);
    return () => {
      window.removeEventListener("gvdg:admin-events-list", updateEvents);
      window.removeEventListener("gvdg:admin-orders-list", updateOrderRows);
    };
  }, []);

  const view = useSettledWhileLoading(state);
  const { items: needItems } = useAdminNeeds();
  const appNeedCount = needItems.find((item) => item.id === "applications")?.count || 0;
  const donationNeedCount = needItems.find((item) => item.id === "donations")?.count || 0;
  const next = view.status === "loading" ? null : pickTodayEvent(view.events);
  const wrapUp = view.status === "loading" ? [] : pickWrapUpEvents(view.events).slice(0, 5);
  const conditions = useRecentCourseConditions(resolveApiBase(), { enabled: Boolean(next) });
  const conditionAlert = next ? matchEventCourseCondition(next, conditions) : null;

  if (view.status === "loading") {
    return h("div", { "data-react-admin-today": "loading" }, [

      h(AdminPushCard, { key: "alerts" }),
      h(NeedsYou, { key: "needs" }),
      h("p", { className: "dash-note", key: "loading", role: "status" }, "Loading…"),
    ]);
  }

  const { live, upcoming } = bucketAdminEvents(view.events);
  const rest = [...live, ...upcoming].filter((event) => event.id !== next?.id).slice(0, 4);
  const deskEvent = next && (next.status === "live" || next.status === "scheduled") ? next : null;
  const offer = next && next.status === "live" ? null : nextWeekOffer(view.events.map((event) => event.source), clubToday());
  const handoffs = counterHandoffs(orderRows, 3);
  const when = next ? formatAdminEventWhen(next) : "";
  const place = next ? formatAdminEventPlace(next) : "";

  async function syncPdgaResults(targetEvent) {
    const targetId = targetEvent?.id ? String(targetEvent.id) : "";
    if (!targetId || pdgaSyncId) return;
    setPdgaSyncId(targetId);
    try {
      await syncPdgaEventResultsAction(targetId);
    } finally {
      setPdgaSyncId("");
    }
  }

  return h("div", { "data-react-admin-today": view.status === "error" ? "error" : (next || wrapUp.length) ? "ready" : "empty" }, [
    view.status === "error"
      ? h("div", { className: "admin-surface", key: "error", role: "alert" }, "Couldn’t load today’s events.")
      : null,
    next
      ? h("div", { className: "admin-today-card admin-today-feature", "data-event-status": next.status, "data-admin-event-id": next.id, key: "next" }, [
        statusChip(next.status === "live" ? "live" : "scheduled"),
        h("div", { className: "ev-name", key: "name" }, next.name),
        when ? h("div", { className: "admin-event-meta", key: "when" }, when) : null,
        place ? h("div", { className: "admin-event-meta", key: "place" }, place) : null,
        conditionAlert ? h(CourseConditionAlert, { condition: conditionAlert, key: "condition", showNote: true }) : null,
        h("div", { className: "admin-today-actions", key: "actions" }, [
          next.status === "live" ? h("button", {
            className: "admin-btn",
            key: "score",
            onClick: () => requestTab("scoring", { eventId: next.id }),
            type: "button",
          }, "Live scoring") : null,
          h("button", {
            className: "admin-btn secondary",
            key: "roster",
            onClick: () => requestTab("check-in", { eventId: next.id }),
            type: "button",
          }, "Check-in"),
          next.source?.pdga_event_id && next.status !== "final" ? h("button", {
            className: "admin-btn secondary",
            disabled: Boolean(pdgaSyncId),
            key: "pdga-sync",
            onClick: () => { void syncPdgaResults(next); },
            type: "button",
          }, pdgaSyncId === next.id ? "Syncing PDGA…" : "Sync PDGA results") : null,
        ]),
        deskEvent ? h(MorningDesk, { event: next, key: `morning-${next.id}` }) : null,
      ].filter(Boolean))
      : null,
    wrapUp.length
      ? h("div", {
        className: next ? "admin-today-card admin-today-wrapup" : "admin-today-card admin-today-feature admin-today-wrapup",
        "data-admin-today-wrapup": "ready",
        key: "wrapup",
      }, [
        h("span", { className: "admin-badge wrapup", key: "badge" }, "Needs wrap-up"),
        ...wrapUp.map((ev) => {
          const evWhen = formatAdminEventWhen(ev);
          const evPlace = formatAdminEventPlace(ev);
          const hasPdga = Boolean(ev.source?.pdga_event_id);
          return h("div", { className: "admin-today-wrapup-item", "data-admin-event-id": ev.id, key: ev.id }, [
            h("div", { className: "ev-name", key: "name" }, ev.name),
            evWhen ? h("div", { className: "admin-event-meta", key: "when" }, evWhen) : null,
            evPlace ? h("div", { className: "admin-event-meta", key: "place" }, evPlace) : null,
            h("div", { className: "admin-today-actions", key: "actions" }, hasPdga ? [
              h("button", {
                className: "admin-btn",
                "data-today-wrapup-pdga-sync": ev.id,
                disabled: Boolean(pdgaSyncId),
                key: "pdga-sync",
                onClick: () => { void syncPdgaResults(ev); },
                type: "button",
              }, pdgaSyncId === ev.id ? "Syncing PDGA…" : "Sync PDGA results"),
              h("button", {
                className: "admin-btn secondary",
                key: "score",
                onClick: () => requestTab("scoring", { eventId: ev.id }),
                type: "button",
              }, "Scoring & results"),
            ] : [
              h("button", {
                className: "admin-btn",
                key: "score",
                onClick: () => requestTab("scoring", { eventId: ev.id }),
                type: "button",
              }, "Scoring & results"),
              h("button", {
                className: "admin-btn secondary",
                key: "roster",
                onClick: () => requestTab("check-in", { eventId: ev.id }),
                type: "button",
              }, "Check-in"),
            ]),
          ].filter(Boolean));
        }),
      ])
      : null,
    !next && !wrapUp.length && view.status !== "error"
      ? h("div", { className: "admin-surface", key: "empty", role: "status" }, "No active or scheduled events.")
      : null,
    h(NeedsYou, { key: "needs" }),
    (appNeedCount > 0 || donationNeedCount > 0)
      ? h(React.Suspense, { fallback: null, key: "quick-triage" }, h(AdminTodayQuickTriage, {
        applicationCount: appNeedCount,
        donationCount: donationNeedCount,
      }))
      : null,
    h(QueueLinks, { key: "queues" }),
    h(AdminPushCard, { key: "alerts" }),
    offer ? h("button", {
      className: "admin-btn",
      disabled: repeatBusy,
      key: "next-week",
      onClick: () => {
        if (repeatBusy) return;
        const payload = repeatSavePayload(offer.source);
        const requestId = `event-repeat-${offer.nextDate}`;
        repeatRequest.current = requestId;
        setRepeatBusy(true);
        dispatchRequest("gvdg:admin-event-save-request", { ...payload, eventId: null, requestId });
      },
      type: "button",
    }, repeatBusy ? "Creating…" : offer.label) : null,
    handoffs.length ? h("div", { className: "admin-handoff-stack", key: "handoffs" },
      handoffs.map((item) => h(HandoffCard, { key: item.id, order: item }))) : null,
    rest.length ? h("h3", { className: "admin-pane-kicker", key: "week-title" }, "Up next") : null,
    ...rest.map((event) => h("button", {
      className: "admin-evrow admin-event-card",
      key: event.id,
      onClick: () => requestTab(event.status === "live" ? "scoring" : "registration", { eventId: event.id }),
      type: "button",
    }, [
      h("span", { className: "ev-name", key: "name" }, event.name),
      formatAdminEventWhen(event) ? h("span", { className: "admin-event-meta", key: "when" }, formatAdminEventWhen(event)) : null,
    ])),
  ].filter(Boolean));
}