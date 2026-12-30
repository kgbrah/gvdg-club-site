import React from "react";
import { createPortal } from "react-dom";

import { useAccessibleDialog } from "../shared/a11y.js";
import { UndoToastHost } from "../shared/undo-toast.js";

const h = React.createElement;
const subscribers = new Set();
const queue = [];
let activeDialog = null;
let nextId = 1;

function notify() {
  subscribers.forEach((subscriber) => subscriber(activeDialog));
}

function pumpQueue() {
  if (activeDialog || !queue.length) return;
  activeDialog = queue.shift();
  notify();
}

function requestDialog(options) {
  const opts = options || {};
  return new Promise((resolve) => {
    queue.push({
      id: nextId++,
      resolve,
      title: opts.title || "Confirm action",
      message: opts.message || "",
      confirmText: opts.confirmText || "Confirm",
      cancelText: opts.cancelText || "Cancel",
      danger: opts.danger === true,
      pin: typeof opts.pin === "string" ? opts.pin : "",
      copyText: typeof opts.copyText === "string" ? opts.copyText : "",
      share: opts.share && typeof opts.share === "object" ? opts.share : null,
      acknowledge: opts.acknowledge === true,
    });
    pumpQueue();
  });
}

function settle(value) {
  const dialog = activeDialog;
  if (!dialog) return;
  activeDialog = null;
  notify();
  dialog.resolve(value);
  pumpQueue();
}

export function adminConfirm(options) {
  return requestDialog(options || {});
}

export function adminShowPin(options) {
  const opts = options || {};
  return requestDialog({
    title: opts.title || "Temporary PIN",
    message: opts.message || "Copy this PIN before you close. It is shown once.",
    confirmText: opts.confirmText || "Done",
    pin: String(opts.pin || ""),
    copyText: typeof opts.copyText === "string" ? opts.copyText : "",
    share: opts.share && typeof opts.share === "object" ? opts.share : null,
    acknowledge: true,
  });
}

export function AdminDialogs() {
  const [dialog, setDialog] = React.useState(activeDialog);
  const [copyState, setCopyState] = React.useState("");
  const [shareNote, setShareNote] = React.useState("");
  const titleId = dialog ? `adminDialogTitle-${dialog.id}` : "adminDialogTitle";
  const bodyId = dialog ? `adminDialogBody-${dialog.id}` : "adminDialogBody";
  const a11y = useAccessibleDialog({
    open: Boolean(dialog),
    onClose: () => settle(dialog && dialog.acknowledge ? true : false),
    labelledBy: titleId,
    label: dialog?.title || "Confirm action",
    closeOnBackdrop: !(dialog && dialog.acknowledge),
  });

  React.useEffect(() => {
    subscribers.add(setDialog);
    setDialog(activeDialog);
    return () => subscribers.delete(setDialog);
  }, []);

  const dialogId = dialog?.id ?? null;
  React.useEffect(() => {
    setCopyState("");
    setShareNote("");
  }, [dialogId]);

  const confirmClass = dialog ? `admin-btn admin-dialog-btn${dialog.danger ? " danger-strong" : ""}` : "admin-btn admin-dialog-btn";
  const canShare = Boolean(dialog && dialog.share && typeof navigator !== "undefined" && typeof navigator.share === "function");

  async function copyText(value, kind) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyState(kind);
    } catch {
      setCopyState("failed");
    }
  }

  async function shareInvite() {
    if (!dialog?.share || !canShare) return;
    try {
      await navigator.share({ title: dialog.share.shareTitle, text: dialog.share.inviteText });
      setShareNote("Invite shared.");
    } catch (error) {
      if (error && error.name === "AbortError") return;
      setShareNote("Could not open share sheet. Use Copy invite instead.");
    }
  }

  return h(React.Fragment, null, [
    dialog ? createPortal(
      h("dialog", {
        "aria-describedby": bodyId,
        "aria-labelledby": titleId,
        "aria-modal": a11y.isolated ? "true" : undefined,
        className: `admin-dialog${dialog.danger ? " danger" : ""}`,
        "data-a11y-dialog": "true",
        key: "dialog",
        ref: a11y.panelRef,
        tabIndex: -1,
      }, [
        h("h2", { className: "admin-dialog-title", id: titleId, key: "title" }, dialog.title),
        dialog.share
          ? h("div", { className: "admin-onboarding-card", "data-admin-onboarding-share": "ready", key: "share" }, [
            dialog.share.signInId ? h("div", { className: "admin-onboarding-row", key: "id" }, [
              h("span", { className: "admin-onboarding-label", key: "l" }, dialog.share.methodLabel),
              h("span", { className: "admin-onboarding-value", key: "v" }, dialog.share.signInId),
            ]) : null,
            dialog.pin ? h("div", { className: "admin-dialog-pin", key: "pin" }, dialog.pin) : null,
            h("div", { className: "admin-onboarding-row", key: "url" }, [
              h("span", { className: "admin-onboarding-label", key: "l" }, "Login link"),
              h("span", { className: "admin-onboarding-value", key: "v" }, dialog.share.loginUrl),
            ]),
          ].filter(Boolean))
          : dialog.pin ? h("div", { className: "admin-dialog-pin", key: "pin" }, dialog.pin) : null,
        h("p", { className: "admin-dialog-message", id: bodyId, key: "message" }, dialog.message),
        copyState === "failed" ? h("p", { className: "al-note", key: "copy-error", role: "status" }, "Select the PIN and copy it manually.") : null,
        shareNote ? h("p", { className: "al-note", key: "share-note", role: "status" }, shareNote) : null,
        h("div", { className: "admin-dialog-actions", key: "actions" }, [
          canShare ? h("button", { className: "admin-btn secondary admin-dialog-btn", key: "share-btn", onClick: () => { void shareInvite(); }, type: "button" }, "Share invite") : null,
          dialog.pin && dialog.share
            ? h("button", { className: "admin-btn secondary admin-dialog-btn", key: "copy-invite", onClick: () => { void copyText(dialog.share.inviteText, "invite"); }, type: "button" }, copyState === "invite" ? "Copied invite" : "Copy invite")
            : null,
          dialog.pin
            ? h("button", {
              className: "admin-btn secondary admin-dialog-btn",
              key: "copy",
              onClick: () => { void copyText(dialog.share ? dialog.pin : (dialog.copyText || dialog.pin), "pin"); },
              type: "button",
            }, copyState === "pin" ? (dialog.share ? "Copied PIN" : "Copied") : (!dialog.share && dialog.copyText && dialog.copyText !== dialog.pin ? "Copy ID & PIN" : "Copy PIN"))
            : null,
          dialog.acknowledge ? null : h("button", { autoFocus: dialog.danger, className: "admin-btn secondary admin-dialog-btn", key: "cancel", onClick: () => settle(false), type: "button" }, dialog.cancelText),
          h("button", { className: confirmClass, key: "confirm", onClick: () => settle(true), type: "button" }, dialog.confirmText),
        ].filter(Boolean)),
      ]),
      document.body,
    ) : null,
    h(UndoToastHost, { key: "undo-toast" }),
  ]);
}
