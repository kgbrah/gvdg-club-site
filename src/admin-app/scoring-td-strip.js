import React from "react";

import { adminRequest } from "./admin-api.js";
import { adminConfirm } from "./admin-dialogs.js";
import { publishAdminMessageState } from "./admin-shell-state.js";

const h = React.createElement;

export function tdCommandSummary(snap) {
  const source = snap && typeof snap === "object" ? snap : {};
  const players = (Array.isArray(source.players) ? source.players : []).filter((p) => p && !p.removed);
  const holeCount = Array.isArray(source.holes) ? source.holes.length : 0;
  const cardKeys = new Set();
  let minThru = 0;
  let maxThru = 0;
  for (let i = 0; i < players.length; i += 1) {
    const player = players[i];
    cardKeys.add(player.cardId || `h${player.startingHole || 1}`);
    const scores = player.scores && typeof player.scores === "object" ? player.scores : {};
    const scored = Object.values(scores).filter((val) => typeof val === "number" && Number.isFinite(val)).length;
    if (i === 0) {
      minThru = scored;
      maxThru = scored;
    } else {
      if (scored < minThru) minThru = scored;
      if (scored > maxThru) maxThru = scored;
    }
  }
  const cardCount = cardKeys.size;
  const rawSubmitted = Array.isArray(source.lockedCardIds) ? source.lockedCardIds.length : 0;
  const submittedCards = cardCount > 0 ? Math.min(cardCount, rawSubmitted) : rawSubmitted;
  const conflicts = Array.isArray(source.conflicts) ? source.conflicts.length : 0;
  return {
    playerCount: players.length,
    cardCount,
    submittedCards,
    holeCount,
    minThru,
    maxThru,
    conflicts,
  };
}

export function AdminTdCommandStrip({ state, onJumpTd }) {
  const snap = state && state.snap;
  const [alertOpen, setAlertOpen] = React.useState(false);
  const [alertTitle, setAlertTitle] = React.useState("");
  const [alertBody, setAlertBody] = React.useState("");
  const [sending, setSending] = React.useState(false);

  if (!snap || snap.status !== "live") return null;

  const summary = tdCommandSummary(snap);
  const thruLabel = summary.minThru === summary.maxThru
    ? `${summary.maxThru}/${summary.holeCount}`
    : `${summary.minThru}-${summary.maxThru}/${summary.holeCount}`;

  function toggleAlert() {
    if (!alertOpen) {
      setAlertTitle(`${state.event?.name || "Live event"} - TD Alert`);
    }
    setAlertOpen((open) => !open);
  }

  function jumpToConflict() {
    const first = document.querySelector(".sc-score-input.conflict") || document.getElementById("scLive");
    if (first && typeof first.scrollIntoView === "function") {
      first.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (first && typeof first.focus === "function") first.focus();
  }

  async function sendAlert(event) {
    event.preventDefault();
    const title = alertTitle.trim();
    const body = alertBody.trim();
    if (!title || !body || sending) return;
    const ok = await adminConfirm({
      title: "Broadcast alert to members?",
      message: `Send "${title}" to active club members? This posts an announcement and queues push notifications.`,
      confirmText: "Send alert",
    });
    if (!ok) return;
    setSending(true);
    try {
      const response = await adminRequest("/admin/announcements", {
        method: "POST",
        body: { title, body, href: "/gvdg-members.html#events" },
      });
      if (response.ok) {
        publishAdminMessageState({ text: "Alert broadcast to members.", ok: true });
        setAlertBody("");
        setAlertOpen(false);
      } else {
        const err = await response.json().catch(() => ({}));
        publishAdminMessageState({ text: err.error ? `Alert failed (${err.error})` : `Alert failed (${response.status})`, ok: false });
      }
    } catch {
      publishAdminMessageState({ text: "Alert failed (network error).", ok: false });
    } finally {
      setSending(false);
    }
  }

  return h("section", {
    "aria-label": "TD command strip",
    className: "admin-td-strip",
    "data-admin-td-strip": "ready",
  }, [
    h("div", { className: "admin-td-strip-metrics", key: "metrics" }, [
      h("span", { className: "admin-td-pill", key: "cards" }, summary.cardCount > 0
        ? `${summary.submittedCards}/${summary.cardCount} cards submitted`
        : `${summary.playerCount} player${summary.playerCount === 1 ? "" : "s"}`),
      summary.holeCount > 0 ? h("span", { className: "admin-td-pill", key: "thru" }, `Thru ${thruLabel}`) : null,
      summary.conflicts > 0
        ? h("button", {
          className: "admin-td-pill warn",
          key: "conflicts",
          onClick: jumpToConflict,
          type: "button",
        }, `${summary.conflicts} conflict${summary.conflicts === 1 ? "" : "s"}`)
        : h("span", { className: "admin-td-pill", key: "conflicts" }, "0 conflicts"),
    ].filter(Boolean)),
    h("div", { className: "admin-td-strip-actions", key: "actions" }, [
      h("button", {
        className: "admin-btn secondary",
        key: "add",
        onClick: () => onJumpTd?.("add"),
        type: "button",
      }, "Add player"),
      h("button", {
        className: "admin-btn secondary",
        key: "move",
        onClick: () => onJumpTd?.("move"),
        type: "button",
      }, "Move card"),
      h("button", {
        className: "admin-btn secondary",
        key: "dnf",
        onClick: () => onJumpTd?.("dnf"),
        type: "button",
      }, "DNF"),
      h("button", {
        "aria-expanded": alertOpen ? "true" : "false",
        className: "admin-btn secondary",
        key: "alert",
        onClick: toggleAlert,
        type: "button",
      }, alertOpen ? "Close alert" : "Broadcast alert"),
    ]),
    alertOpen ? h("form", { className: "admin-form admin-td-alert-form", key: "alert-form", onSubmit: sendAlert }, [
      h("div", { key: "title" }, [
        h("label", { htmlFor: "tdAlertTitle", key: "l" }, "Alert title"),
        h("input", {
          id: "tdAlertTitle",
          key: "i",
          maxLength: 100,
          onChange: (e) => setAlertTitle(e.target.value),
          required: true,
          type: "text",
          value: alertTitle,
        }),
      ]),
      h("div", { key: "body" }, [
        h("label", { htmlFor: "tdAlertBody", key: "l" }, "Message"),
        h("textarea", {
          id: "tdAlertBody",
          key: "i",
          maxLength: 500,
          onChange: (e) => setAlertBody(e.target.value),
          placeholder: "e.g. Weather delay: shelter at pavilion, resume in 20 min",
          required: true,
          rows: 2,
          value: alertBody,
        }),
      ]),
      h("div", { className: "admin-td-alert-actions", key: "btns" }, [
        h("button", {
          className: "admin-btn",
          disabled: sending || !alertTitle.trim() || !alertBody.trim(),
          key: "send",
          type: "submit",
        }, sending ? "Sending…" : "Send alert"),
        h("button", {
          className: "admin-btn secondary",
          disabled: sending,
          key: "cancel",
          onClick: () => setAlertOpen(false),
          type: "button",
        }, "Cancel"),
      ]),
    ]) : null,
  ].filter(Boolean));
}
