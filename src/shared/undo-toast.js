import React from "react";
import { createPortal } from "react-dom";

import { announce } from "./a11y.js";

const h = React.createElement;
const MIN_DURATION_MS = 4000;
const MAX_DURATION_MS = 12000;
const DEFAULT_DURATION_MS = 7000;

const listeners = new Set();
let activeToast = null;
let dismissTimer = 0;
let remainingMs = 0;
let startedAt = 0;
let paused = false;
let nextId = 1;

function clampDuration(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_DURATION_MS;
  return Math.max(MIN_DURATION_MS, Math.min(MAX_DURATION_MS, Math.round(n)));
}

function clearTimer() {
  if (dismissTimer && typeof clearTimeout === "function") {
    clearTimeout(dismissTimer);
  }
  dismissTimer = 0;
}

function notify() {
  listeners.forEach((listener) => listener());
}

function scheduleExpiry(ms) {
  clearTimer();
  remainingMs = Math.max(0, ms);
  startedAt = Date.now();
  if (!activeToast || paused || typeof setTimeout !== "function") return;
  const currentId = activeToast.id;
  dismissTimer = setTimeout(() => {
    if (activeToast && activeToast.id === currentId) {
      dismissUndoToast(currentId);
    }
  }, remainingMs);
}

function pauseTimer() {
  if (!activeToast || paused) return;
  paused = true;
  const elapsed = Math.max(0, Date.now() - startedAt);
  remainingMs = Math.max(1000, remainingMs - elapsed);
  clearTimer();
}

function resumeTimer() {
  if (!activeToast || !paused || activeToast.busy) return;
  paused = false;
  scheduleExpiry(remainingMs || activeToast.durationMs);
}

export function getActiveUndoToast() {
  return activeToast;
}

export function subscribeUndoToast(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function dismissUndoToast(id) {
  if (id != null && (!activeToast || activeToast.id !== id)) return;
  clearTimer();
  paused = false;
  remainingMs = 0;
  if (!activeToast) return;
  activeToast = null;
  notify();
}

export function showUndoToast({ message, undoLabel = "Undo", durationMs = DEFAULT_DURATION_MS, onUndo } = {}) {
  const text = String(message || "").trim();
  if (!text || typeof onUndo !== "function") return null;
  const safeDuration = clampDuration(durationMs);
  const id = nextId++;
  paused = false;
  activeToast = {
    id,
    message: text,
    undoLabel: String(undoLabel || "Undo"),
    durationMs: safeDuration,
    onUndo,
    busy: false,
    error: "",
  };
  scheduleExpiry(safeDuration);
  if (typeof document !== "undefined") {
    announce(text);
  }
  notify();
  return id;
}

async function runUndo() {
  const toast = activeToast;
  if (!toast || toast.busy) return;
  clearTimer();
  paused = true;
  activeToast = { ...toast, busy: true, error: "" };
  notify();
  try {
    await toast.onUndo();
    if (activeToast && activeToast.id === toast.id) {
      dismissUndoToast(toast.id);
    }
  } catch {
    if (activeToast && activeToast.id === toast.id) {
      paused = false;
      activeToast = { ...activeToast, busy: false, error: "Could not undo." };
      scheduleExpiry(4500);
      notify();
    }
  }
}

export function UndoToastHost() {
  const toast = React.useSyncExternalStore(subscribeUndoToast, getActiveUndoToast, () => null);
  const hasToast = Boolean(toast);

  React.useEffect(() => {
    if (!hasToast) return undefined;
    function onKeyDown(event) {
      if (event.key !== "Escape") return;
      if (document.querySelector("dialog[open]")) return;
      dismissUndoToast();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasToast]);

  if (!toast || typeof document === "undefined") return null;

  return createPortal(
    h("div", {
      "aria-live": "polite",
      className: "gvdg-undo-toast",
      "data-gvdg-undo-toast": "open",
      onBlur: resumeTimer,
      onFocus: pauseTimer,
      onMouseEnter: pauseTimer,
      onMouseLeave: resumeTimer,
      role: "status",
    }, [
      h("div", { className: "gvdg-undo-toast-copy", key: "copy" }, [
        h("span", { className: "gvdg-undo-toast-msg", key: "msg" }, toast.message),
        toast.error ? h("span", { className: "gvdg-undo-toast-err", key: "err" }, toast.error) : null,
      ]),
      h("div", { className: "gvdg-undo-toast-buttons", key: "buttons" }, [
        h("button", {
          className: "gvdg-undo-toast-action",
          disabled: toast.busy,
          key: "undo",
          onClick: () => { void runUndo(); },
          type: "button",
        }, toast.busy ? "Undoing…" : toast.undoLabel),
        h("button", {
          "aria-label": "Dismiss",
          className: "gvdg-undo-toast-dismiss",
          key: "dismiss",
          onClick: () => dismissUndoToast(toast.id),
          type: "button",
        }, "Dismiss"),
      ]),
    ]),
    document.body,
  );
}
