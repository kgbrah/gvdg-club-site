import React from "react";
import { Bell, Copy, X } from "lucide-react";

import { adminRequest } from "./admin-api.js";
import { adminConfirm } from "./admin-dialogs.js";
import { useAccessibleDialog } from "../shared/a11y.js";
import { eventCheckinUrl, qrSvgData } from "../shared/qr-svg.js";

const h = React.createElement;

export function CheckinToolsDialog({
  eventId,
  eventName = "Club event",
  onClose,
  open,
  uncheckedCount = null,
}) {
  const titleId = React.useId();
  const { panelRef } = useAccessibleDialog({
    open,
    onClose,
    labelledBy: titleId,
    label: `Check-in QR for ${eventName}`,
  });
  const [message, setMessage] = React.useState("");
  const [copyStatus, setCopyStatus] = React.useState("");
  const [nudgeBusy, setNudgeBusy] = React.useState(false);
  const [nudgeStatus, setNudgeStatus] = React.useState("");
  const [nudgeTone, setNudgeTone] = React.useState("ok");

  const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "https://gvdgclub.com";
  const url = eventId ? eventCheckinUrl(eventId, origin) : "";
  const qr = React.useMemo(() => {
    if (!url) return null;
    try {
      return qrSvgData(url);
    } catch {
      return null;
    }
  }, [url]);

  async function copyLink() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus("Copied check-in link.");
    } catch {
      setCopyStatus("Clipboard blocked — copy the URL below manually.");
    }
  }

  async function sendNudge() {
    if (!eventId || nudgeBusy) return;
    const label = uncheckedCount != null && uncheckedCount > 0
      ? `Send a check-in reminder to ${uncheckedCount} unchecked-in player${uncheckedCount === 1 ? "" : "s"}?`
      : "Send a check-in reminder to all unchecked-in club members on this roster?";
    const confirmed = await adminConfirm({
      title: "Send check-in reminder?",
      message: label,
      confirmText: "Send reminder",
    });
    if (!confirmed) return;
    setNudgeBusy(true);
    setNudgeStatus("");
    try {
      const response = await adminRequest(`/admin/events/${encodeURIComponent(eventId)}/nudge-checkin`, {
        method: "POST",
        body: message.trim() ? { message: message.trim() } : {},
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 429) {
        setNudgeTone("err");
        setNudgeStatus("Reminder sent recently — wait 30 minutes before sending another.");
        return;
      }
      if (!response.ok) {
        setNudgeTone("err");
        setNudgeStatus(data?.error === "event_not_active" ? "Event is not open for check-in." : "Could not send reminder.");
        return;
      }
      const nudged = Number(data?.nudged || 0);
      const skipped = Number(data?.skippedGuests || 0);
      setNudgeTone("ok");
      if (nudged === 0) {
        setNudgeStatus(skipped ? `No club members left to nudge (${skipped} guest${skipped === 1 ? "" : "s"} skipped).` : "Everyone is already checked in.");
      } else {
        setNudgeStatus(`Sent check-in reminder to ${nudged} player${nudged === 1 ? "" : "s"}${skipped ? ` (${skipped} guest${skipped === 1 ? "" : "s"} skipped)` : ""}.`);
        setMessage("");
      }
    } catch {
      setNudgeTone("err");
      setNudgeStatus("Could not send reminder.");
    } finally {
      setNudgeBusy(false);
    }
  }

  return h("dialog", {
    "aria-labelledby": titleId,
    className: "admin-checkin-qr-dialog",
    "data-admin-checkin-dialog": open ? "open" : "closed",
    ref: panelRef,
  }, [
    h("div", { className: "admin-checkin-qr-head", key: "head" }, [
      h("h3", { className: "admin-checkin-qr-title", id: titleId, key: "t" }, `Check-in QR · ${eventName}`),
      h("button", {
        "aria-label": "Close check-in QR dialog",
        className: "admin-btn secondary admin-checkin-close",
        key: "x",
        onClick: onClose,
        type: "button",
      }, h(X, { "aria-hidden": "true", size: 18 })),
    ]),
    qr ? h("div", { className: "admin-qr-frame", key: "qr" }, [
      h("svg", {
        "aria-label": `Self check-in QR code for ${eventName}`,
        className: "admin-qr-svg",
        key: "svg",
        role: "img",
        viewBox: qr.viewBox,
      }, h("path", { d: qr.pathD, fill: "currentColor" })),
    ]) : h("p", { className: "al-note err", key: "qr-err", role: "alert" }, "Unable to render QR code for this URL."),
    h("p", { className: "admin-checkin-url", key: "url" }, url),
    h("div", { className: "admin-checkin-actions", key: "copy-row" }, [
      h("button", { className: "admin-btn secondary", key: "copy", onClick: () => { void copyLink(); }, type: "button" }, [
        h(Copy, { "aria-hidden": "true", key: "ico", size: 15 }),
        " Copy check-in link",
      ]),
    ]),
    copyStatus ? h("p", { className: "al-note", key: "copy-status", role: "status" }, copyStatus) : null,
    h("section", { className: "admin-checkin-nudge-section", key: "nudge" }, [
      h("h4", { className: "al-h", key: "h" }, "Send check-in reminder"),
      h("p", { className: "al-note", key: "desc" }, uncheckedCount != null
        ? `${uncheckedCount} player${uncheckedCount === 1 ? "" : "s"} not checked in yet. Guests are skipped (no app login).`
        : "Alerts every club member on this roster who hasn't checked in yet."),
      h("input", {
        "aria-label": "Custom reminder message (optional)",
        key: "msg",
        maxLength: 160,
        onChange: (e) => setMessage(e.target.value),
        placeholder: "Optional note (e.g. Players meeting at 8:45 AM)",
        type: "text",
        value: message,
      }),
      h("button", {
        className: "admin-btn",
        "data-admin-checkin-nudge": "true",
        disabled: nudgeBusy || !eventId,
        key: "send",
        onClick: () => { void sendNudge(); },
        type: "button",
      }, [
        h(Bell, { "aria-hidden": "true", key: "ico", size: 15 }),
        nudgeBusy ? " Sending…" : " Nudge unchecked-in players",
      ]),
      nudgeStatus ? h("p", { className: nudgeTone === "err" ? "al-note err" : "al-note ok", key: "status", role: "status" }, nudgeStatus) : null,
    ]),
  ]);
}
