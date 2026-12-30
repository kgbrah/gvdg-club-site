import React from "react";
import { createPortal } from "react-dom";
import { ChevronRight, X } from "lucide-react";

import { useAccessibleDialog } from "../shared/a11y.js";
import { relClass, relText } from "./score-view-model.js";
import { RECOVERY_SYNC_GRACE_MS, recoveryBannerMode, recoveryItemTimestamp } from "./round-recovery.js";

const h = React.createElement;

function icon(Icon) {
  return h(Icon, {
    key: "icon",
    size: 16,
    strokeWidth: 2.4,
    "aria-hidden": "true",
    focusable: "false",
  });
}

const FINISH_COPY = "Anyone on this card can confirm. Matching scores on each hole are enough.";

export function FinishCard(props) {
  const finish = props.finish;
  if (!finish) return null;
  if (finish.locked) {
    return h("div", { className: "finalize-card ready", key: "finish" }, [
      h("p", { className: "finalize-head", key: "head" }, finish.status === "final" ? "Round finished — scores are locked" : "Card submitted — scores locked"),
      h("button", {
        className: "btn finish-round-btn",
        key: "share",
        type: "button",
        onClick: props.onShare,
      }, "Share card"),
    ]);
  }
  return null;
}

export function FinishDockBar(props) {
  const finish = props.finish;
  if (!finish || finish.locked) return null;
  if ((finish.canFinish || finish.pendingFinish) && typeof props.onOpenFinish === "function") {
    return h("div", { className: "score-glove-finish", key: "finish-bar" }, h("button", {
      className: "btn finish-round-btn",
      disabled: !finish.canFinish,
      type: "button",
      onClick: props.onOpenFinish,
    }, "Finish card"));
  }
  let blocker = finish.blocker;
  if (blocker && blocker.kind === "missing") {
    const skipped = Array.isArray(finish.skipped) && finish.skipped.length ? finish.skipped : [blocker];
    blocker = skipped.find((row) => row && !props.dismissed[row.hole]) || null;
  }
  if (!blocker) return null;
  const jump = h("button", {
    className: "btn secondary finish-round-btn",
    key: "jump",
    type: "button",
    onClick: () => props.onJump && props.onJump(blocker.index),
  }, blocker.text);
  if (blocker.kind !== "missing") {
    return h("div", { className: "score-glove-finish", key: "finish-bar" }, jump);
  }
  return h("div", { className: "score-glove-finish", key: "finish-bar" }, [
    jump,
    h("button", {
      "aria-label": "Dismiss",
      className: "score-glove-finish-dismiss",
      key: "dismiss",
      type: "button",
      onClick: () => props.onDismiss(blocker.hole),
    }, icon(X)),
  ]);
}

export function ConfirmScoresSheet(props) {
  const finish = props.finish;
  const open = Boolean(finish && finish.confirmOpen && !finish.locked);
  const dialog = useAccessibleDialog({
    open,
    onClose: props.onCloseFinish,
    labelledBy: "score-confirm-title",
    label: "Confirm scores",
  });
  if (!open) return null;
  const putting = props.putting === true;
  const review = finish.review || { holes: [], rows: [], voters: [], waiting: [] };
  const grid = Array.isArray(props.holeGrid) ? props.holeGrid : [];
  const copy = props.offline ? "Review your card and save the finished round on this device." : putting
    ? "Anyone on this card can confirm. Matching makes on each station are enough."
    : FINISH_COPY;
  return createPortal(
    h(
      "dialog",
      {
        className: "sheet confirm-scores-sheet",
        "data-a11y-dialog": "true",
        key: "confirm-scores",
        "aria-modal": dialog.isolated ? "true" : undefined,
        "aria-labelledby": "score-confirm-title",
        "aria-label": "Confirm scores",
        tabIndex: -1,
        ref: dialog.panelRef,
      }, [
        h("div", { className: "grab", key: "grab" }),
        h("h2", { className: "section", id: "score-confirm-title", key: "title" }, "Confirm scores"),
        h("p", { className: "muted", key: "copy" }, copy),
        putting
          ? h("div", { className: "confirm-score-head", key: "head" }, [
            h("span", { key: "name" }, "Player"),
            h("span", { key: "makes" }, "Makes"),
            h("span", { key: "points" }, "Points"),
          ])
          : null,
        h("div", { className: "confirm-score-rows", key: "rows" }, review.rows.map((row) =>
          h("div", { className: "confirm-score-row", key: row.key }, putting
            ? [
              h("span", { className: "name", key: "name" }, row.label),
              h("span", { className: "tot", key: "makes" }, row.makesLabel || "—"),
              h("span", { className: "pts", key: "points" }, row.pointsLabel || "—"),
            ]
            : [
              h("span", { className: "name", key: "name" }, row.label),
              h("span", { className: "tot", key: "tot" }, String(row.total || "—")),
              h("span", { className: "tp " + relClass(row.toPar || 0), key: "par" }, relText(row.toPar || 0)),
            ]),
        )),
        grid.length
          ? h("div", { className: "confirm-holegrid holegrid" + (putting ? " is-putting" : ""), key: "grid" }, grid.map((hole) => {
            const rel = putting ? null : hole.relative;
            const classes = [
              hole.conflict ? "conflict" : "",
              rel ? rel.className : "",
            ].filter(Boolean).join(" ");
            const distance = Number(hole.distanceFt != null ? hole.distanceFt : hole.distance_ft);
            const hasDistance = Number.isFinite(distance) && distance > 0;
            const station = hasDistance ? String(distance) : String(hole.hole);
            const stationName = hasDistance ? distance + " ft" : "Station " + hole.hole;
            const attempts = Number(hole.par);
            const scoreText = hole.score == null
              ? null
              : (putting && Number.isFinite(attempts) && attempts > 0 ? hole.score + "/" + attempts : String(hole.score));
            return h("button", {
              "aria-label": putting
                ? (scoreText ? stationName + ", " + scoreText : stationName)
                : "Hole " + hole.hole,
              className: classes,
              key: hole.hole,
              type: "button",
              onClick: () => {
                if (props.onCloseFinish) props.onCloseFinish();
                if (props.onJump) props.onJump(hole.index);
              },
            }, [
              h("span", { className: "holegrid-num", key: "num" }, putting ? station : String(hole.hole)),
              scoreText
                ? h("b", { className: "holegrid-score", key: "score" }, scoreText)
                : h("span", { className: "holegrid-empty", key: "empty" }, "·"),
            ]);
          }))
          : null,
        h("button", {
          className: "btn finish-round-btn",
          key: "lock",
          disabled: props.finishing,
          type: "button",
          onClick: () => props.onAgree && props.onAgree(finish.voterIndex),
        }, props.offline ? "Save finished round" : "Looks good — lock card"),
        h("button", { className: "btn secondary sheet-close", key: "close", type: "button", onClick: props.onCloseFinish }, "Back"),
      ]),
    document.body,
  );
}

export function hasRecoveryStatus(props) {
  return Boolean(props.recoveryItems?.length || props.recoveryStorageError || props.recoveryUnavailable);
}

function useOnlineStatus() {
  const [online, setOnline] = React.useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  React.useEffect(() => {
    function update() { setOnline(typeof navigator === "undefined" ? true : navigator.onLine !== false); }
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

export function useShowRecoveryStatus(props) {
  const online = useOnlineStatus();
  const items = Array.isArray(props.recoveryItems) ? props.recoveryItems : [];
  const [latched, setLatched] = React.useState(false);
  const mode = recoveryBannerMode({
    items,
    storageError: Boolean(props.recoveryStorageError),
    unavailable: Boolean(props.recoveryUnavailable),
    online,
  });
  const headId = items[0]?.id || "";
  const headTs = recoveryItemTimestamp(items[0]);
  const show = mode === "immediate" || (mode === "delayed" && latched);

  React.useEffect(() => {
    if (mode === "none") {
      setLatched(false);
      return undefined;
    }
    if (mode === "immediate") {
      setLatched(true);
      return undefined;
    }
    if (latched) return undefined;
    const remaining = headTs != null
      ? Math.max(0, RECOVERY_SYNC_GRACE_MS - (Date.now() - headTs))
      : RECOVERY_SYNC_GRACE_MS;
    const timer = window.setTimeout(() => setLatched(true), remaining);
    return () => window.clearTimeout(timer);
  }, [mode, headId, headTs, latched]);

  return show;
}

export function RecoveryStatus(props) {
  if (!hasRecoveryStatus(props)) return null;
  return h(RecoveryStatusInner, props);
}

function recoveryStatusText(props, items, mark) {
  return [
    props.recoveryStorageError ? "This phone’s card storage is unavailable. " : "",
    props.recoveryUnavailable ? "Open this card online to enable saved edits. " : "",
    items.length ? items.length + (items.length === 1 ? " change saved on this phone, awaiting sync. " : " changes saved on this phone, awaiting sync. ") : "",
    mark ? (mark.state === "pending" ? "Lie changes pending." : "Lie changes need attention.") : "",
  ].filter(Boolean).join(" ");
}

function recoveryFailureItemText(item, putting, names) {
  const kind = item.kind === "throws" ? "Lies" : item.kind === "shots" ? "Shot details" : "Score";
  const reason = item.state === "auth" ? "Check that you’re signed in to this card."
    : item.error === "recovery_edit_conflict" ? "This was edited on another device. Review the current value before re-entering."
    : "The round could not accept this change.";
  return `${kind} on ${putting ? "station " : "hole "}${item.body.hole} · ${names.get(item.body.scorerIndex) || "Card player"}. ${reason}`;
}

function recoveryCompactLabel(props, failed, items, failureLabel) {
  if (props.recoveryStorageError) return "Card storage unavailable";
  if (props.recoveryUnavailable) return "Open online to enable saved edits";
  if (failed.length) return failureLabel;
  return items.length + (items.length === 1 ? " change awaiting sync" : " changes awaiting sync");
}

function RecoveryContent({ props, items, failed, mark, names, failureLabel }) {
  return [
    h("p", { className: "muted", key: "status", role: "status" }, recoveryStatusText(props, items, mark)),
    failed.length ? h("details", { key: "errors", open: props.compact || undefined }, [
      h("summary", { key: "summary" }, failureLabel),
      h("ul", { key: "list" }, failed.map((item) => h("li", { key: item.id }, [
        recoveryFailureItemText(item, props.putting, names),
        h("button", { className: "btn secondary", key: "discard", type: "button", onClick: () => props.onDiscardRecovery(item.id) }, "Discard change"),
      ]))),
    ]) : null,
    items.length ? h("button", { className: "btn secondary", key: "retry", type: "button", onClick: props.onRetryRecovery }, "Retry sync") : null,
  ];
}

function RecoveryCompactSummary({ props, items, failed, label, dialog, titleId, triggerRef, onOpen, onClose, content }) {
  return h("section", { className: "card-sync-summary", "aria-label": "Card sync", "data-sync-state": failed.length ? "error" : props.recoverySyncing ? "syncing" : "pending" }, [
    h("button", { className: "card-sync-trigger", key: "trigger", type: "button", "aria-haspopup": "dialog", "aria-label": label, ref: triggerRef, onClick: onOpen },
      h("span", { className: "card-sync-label", role: "status" }, [
        h("span", { className: "card-sync-dot", "aria-hidden": "true", key: "dot" }),
        h("span", { key: "text" }, label),
      ]),
      icon(ChevronRight)),
    items.length > 0 && typeof props.onRetryRecovery === "function"
      ? h("button", {
        "aria-busy": props.recoverySyncing ? "true" : undefined,
        className: "card-sync-retry",
        disabled: Boolean(props.recoverySyncing),
        key: "retry-pill",
        onClick: props.onRetryRecovery,
        type: "button",
      }, props.recoverySyncing ? "Syncing…" : "Retry sync")
      : null,
    dialog.open && createPortal(h("dialog", {
      className: "sheet score-sync-sheet", "data-a11y-dialog": "true",
      "aria-modal": dialog.isolated ? "true" : undefined,
      "aria-labelledby": titleId, tabIndex: -1, ref: dialog.panelRef,
    },
      h("h2", { id: titleId, className: "section" }, "Card sync"),
      props.turnHint,
      ...content,
      h("button", { className: "btn secondary sheet-close", type: "button", onClick: onClose }, "Back to round"),
    ), document.body),
  ]);
}

function RecoveryStatusInner(props) {
  const items = props.recoveryItems || [];
  const [open, setOpen] = React.useState(false);
  const titleId = React.useId();
  const triggerRef = React.useRef(null);
  const dialog = useAccessibleDialog({
    open, onClose: () => setOpen(false), labelledBy: titleId,
    returnFocus: () => triggerRef.current || props.scoreRegionRef?.current,
  });
  const failed = items.filter((item) => item.state === "error" || item.state === "auth");
  const selectedHole = props.hole?.hole;
  const marks = items.filter((item) => item.kind === "throws" && item.body.scorerIndex === props.scorerIndex && item.body.hole === selectedHole);
  const mark = marks[marks.length - 1];
  const names = new Map((props.choices || []).map((row) => [row.index, row.name]));
  const failureLabel = failed.length + (failed.length === 1 ? " change needs attention" : " changes need attention");
  const content = RecoveryContent({ props, items, failed, mark, names, failureLabel });
  if (!props.compact) return h("section", { "aria-label": "Card sync" }, content);
  const label = recoveryCompactLabel(props, failed, items, failureLabel);
  return h(RecoveryCompactSummary, {
    props, items, failed, label, titleId, triggerRef, content,
    dialog: { ...dialog, open },
    onOpen: () => setOpen(true),
    onClose: () => setOpen(false),
  });
}
