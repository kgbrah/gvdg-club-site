// Shared accessibility helpers for React overlays.
// Modal dialogs render as native <dialog> elements opened with showModal(),
// so the browser owns top-layer stacking, background inertness, nested modals,
// and focus trapping. CSS :has(dialog[data-a11y-lock-scroll]:modal) locks scroll.
import React from "react";

const ANNOUNCER_ID = "gvdg-a11y-announcer";
const ANNOUNCE_DELAY_MS = 140;

const polite = { queue: [], busy: false };
const assertive = { queue: [], busy: false };

function ensureAnnouncer() {
  if (typeof document === "undefined") return null;
  let root = document.getElementById(ANNOUNCER_ID);
  if (root) return root;
  root = document.createElement("div");
  root.id = ANNOUNCER_ID;
  root.setAttribute("data-a11y-announcer", "true");
  const politeRegion = document.createElement("div");
  politeRegion.setAttribute("aria-live", "polite");
  politeRegion.setAttribute("aria-atomic", "true");
  politeRegion.setAttribute("data-a11y-live", "polite");
  const assertiveRegion = document.createElement("div");
  assertiveRegion.setAttribute("aria-live", "assertive");
  assertiveRegion.setAttribute("aria-atomic", "true");
  assertiveRegion.setAttribute("data-a11y-live", "assertive");
  root.append(politeRegion, assertiveRegion);
  document.body.append(root);
  return root;
}

function regionFor(assertiveLive) {
  const root = ensureAnnouncer();
  if (!root) return null;
  return root.querySelector(assertiveLive ? '[data-a11y-live="assertive"]' : '[data-a11y-live="polite"]');
}

function pump(store, assertiveLive) {
  if (store.busy || !store.queue.length) return;
  const region = regionFor(assertiveLive);
  if (!region) {
    store.queue.length = 0;
    return;
  }
  store.busy = true;
  const text = store.queue.shift();
  region.textContent = "";
  window.setTimeout(() => {
    region.textContent = text;
    window.setTimeout(() => {
      store.busy = false;
      pump(store, assertiveLive);
    }, ANNOUNCE_DELAY_MS);
  }, ANNOUNCE_DELAY_MS);
}

export function announce(message, { assertive: assertiveLive = false } = {}) {
  const text = String(message || "").trim();
  if (!text || typeof document === "undefined") return;
  const store = assertiveLive ? assertive : polite;
  store.queue.push(text);
  pump(store, assertiveLive);
}

function isNativeDialog(node) {
  return Boolean(
    node
      && typeof HTMLDialogElement !== "undefined"
      && node instanceof HTMLDialogElement
      && typeof node.showModal === "function",
  );
}

function isFocusable(node) {
  return Boolean(node?.isConnected && typeof node.focus === "function" && node.getClientRects().length && !node.closest("[inert]"));
}

function isOutsidePanel(panel, event) {
  if (event.target !== panel) return false;
  if (event.clientX === 0 && event.clientY === 0) return false;
  const rect = panel.getBoundingClientRect();
  if (!rect.width && !rect.height) return false;
  return (
    event.clientX < rect.left
    || event.clientX > rect.right
    || event.clientY < rect.top
    || event.clientY > rect.bottom
  );
}

function attachSwipeDismiss(panel, close) {
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let tracking = false;
  let dragging = false;
  let blocked = false;
  let swallowClick = false;
  let swallowTimer = 0;
  let settled = false;
  let dismissTimer = 0;
  let snapBackTimer = 0;

  function pullBlocked(startNode) {
    let el = startNode instanceof Element ? startNode : null;
    while (el) {
      const oy = window.getComputedStyle(el).overflowY;
      if ((oy === "auto" || oy === "scroll") && el.scrollTop > 1) return true;
      if (el === panel) break;
      el = el.parentElement;
    }
    return false;
  }

  function clearDrag() {
    tracking = false;
    dragging = false;
    panel.classList.remove("is-sheet-dragging");
    panel.style.transition = "";
    panel.style.transform = "";
  }

  function dismiss() {
    if (settled) return;
    settled = true;
    window.clearTimeout(dismissTimer);
    close();
    // If onClose vetoed closing (e.g. unsaved changes confirm), snap the sheet back on screen.
    snapBackTimer = window.setTimeout(() => {
      if (!panel.isConnected) return;
      settled = false;
      panel.classList.remove("is-sheet-dragging");
      panel.style.transition = "transform 180ms ease";
      panel.style.transform = "";
    }, 260);
  }

  function onStart(event) {
    if (!panel.isConnected || (isNativeDialog(panel) && !panel.open) || event.touches.length !== 1) return;
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']")) return;
    const touch = event.touches[0];
    startX = touch.clientX;
    startY = touch.clientY;
    startTime = event.timeStamp;
    tracking = true;
    dragging = false;
    blocked = pullBlocked(target);
  }

  function onMove(event) {
    if (!tracking || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (!dragging) {
      if (blocked || dy < 8 || Math.abs(dx) > Math.abs(dy)) {
        if (blocked || dy < -8 || Math.abs(dx) > 10) tracking = false;
        return;
      }
      dragging = true;
      panel.classList.add("is-sheet-dragging");
      panel.style.transition = "none";
    }
    if (event.cancelable) event.preventDefault();
    panel.style.transform = "translateY(" + Math.max(0, dy) + "px)";
  }

  function onEnd(event) {
    if (!tracking) return;
    const touch = event.changedTouches && event.changedTouches[0];
    const dy = touch ? touch.clientY - startY : 0;
    const elapsed = Math.max(event.timeStamp - startTime, 1);
    const flung = dy > 36 && dy / elapsed > 0.65;
    const wasDragging = dragging;
    tracking = false;
    dragging = false;
    if (!wasDragging) return;
    swallowClick = true;
    window.clearTimeout(swallowTimer);
    swallowTimer = window.setTimeout(() => { swallowClick = false; }, 350);
    if (dy > 96 || flung) {
      panel.style.transition = "transform 160ms ease";
      panel.style.transform = "translateY(110%)";
      panel.addEventListener("transitionend", dismiss, { once: true });
      dismissTimer = window.setTimeout(dismiss, 200);
      return;
    }
    panel.classList.remove("is-sheet-dragging");
    panel.style.transition = "transform 180ms ease";
    panel.style.transform = "";
  }

  function onCancel() {
    if (dragging) clearDrag();
    tracking = false;
  }

  function onClick(event) {
    if (!swallowClick) return;
    swallowClick = false;
    window.clearTimeout(swallowTimer);
    event.preventDefault();
    event.stopPropagation();
  }

  panel.addEventListener("touchstart", onStart, { passive: true });
  panel.addEventListener("touchmove", onMove, { passive: false });
  panel.addEventListener("touchend", onEnd);
  panel.addEventListener("touchcancel", onCancel);
  panel.addEventListener("click", onClick, true);
  return () => {
    settled = true;
    window.clearTimeout(dismissTimer);
    window.clearTimeout(swallowTimer);
    window.clearTimeout(snapBackTimer);
    panel.removeEventListener("touchstart", onStart);
    panel.removeEventListener("touchmove", onMove);
    panel.removeEventListener("touchend", onEnd);
    panel.removeEventListener("touchcancel", onCancel);
    panel.removeEventListener("click", onClick, true);
    panel.removeEventListener("transitionend", dismiss);
    clearDrag();
  };
}

export function useAccessibleDialog({
  open,
  onClose,
  labelledBy,
  label,
  returnFocus,
  closeOnBackdrop = true,
  isolate = true,
  lockScroll = true,
} = {}) {
  const panelRef = React.useRef(null);
  const onCloseRef = React.useRef(onClose);
  const returnFocusRef = React.useRef(returnFocus);
  const [isolated, setIsolated] = React.useState(false);

  React.useLayoutEffect(() => {
    onCloseRef.current = onClose;
    returnFocusRef.current = returnFocus;
  }, [onClose, returnFocus]);

  React.useLayoutEffect(() => {
    if (!open) {
      setIsolated(false);
      return undefined;
    }
    const panel = panelRef.current;
    if (!panel) return undefined;

    // Capture the opener before showModal() moves focus into the top layer.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const nativeModal = Boolean(isolate && isNativeDialog(panel));
    let closingFromEffect = false;

    if (nativeModal) {
      panel.setAttribute("data-a11y-dialog", "true");
      if (lockScroll) panel.setAttribute("data-a11y-lock-scroll", "true");
      if (!panel.open) panel.showModal();
      setIsolated(Boolean(panel.open));
    } else {
      setIsolated(false);
    }

    const heading = labelledBy ? document.getElementById(labelledBy) : null;
    if (heading && !heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    const focusTarget = heading || panel;
    if (!panel.hasAttribute("tabindex")) panel.setAttribute("tabindex", "-1");
    try {
      focusTarget.focus({ preventScroll: true });
    } catch {
      /* ignore unfocusable heading */
    }

    const accessibleName = label || (heading && heading.textContent) || "Dialog";
    announce(accessibleName, { assertive: true });

    function close() {
      if (typeof onCloseRef.current === "function") onCloseRef.current();
    }

    let swipeCleanup = () => {};
    let backdropDown = false;

    function onCancel(event) {
      event.preventDefault();
      close();
    }

    function onCloseEvent() {
      if (!closingFromEffect) close();
    }

    function onPointerDown(event) {
      backdropDown = isOutsidePanel(panel, event);
    }

    function onBackdropClick(event) {
      const hit = backdropDown && isOutsidePanel(panel, event);
      backdropDown = false;
      if (hit) close();
    }

    function onNonModalKeyDown(event) {
      if (event.key !== "Escape") return;
      if (document.querySelector("dialog[data-a11y-dialog]:modal")) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }

    if (nativeModal) {
      panel.addEventListener("cancel", onCancel);
      panel.addEventListener("close", onCloseEvent);
      if (closeOnBackdrop) {
        panel.addEventListener("pointerdown", onPointerDown);
        panel.addEventListener("click", onBackdropClick);
        swipeCleanup = attachSwipeDismiss(panel, close);
      }
    } else {
      document.addEventListener("keydown", onNonModalKeyDown, true);
    }

    return () => {
      swipeCleanup();
      if (nativeModal) {
        panel.removeEventListener("cancel", onCancel);
        panel.removeEventListener("close", onCloseEvent);
        if (closeOnBackdrop) {
          panel.removeEventListener("pointerdown", onPointerDown);
          panel.removeEventListener("click", onBackdropClick);
        }
        closingFromEffect = true;
        panel.removeAttribute("data-a11y-dialog");
        panel.removeAttribute("data-a11y-lock-scroll");
        if (panel.open && typeof panel.close === "function") panel.close();
        setIsolated(false);
      } else {
        document.removeEventListener("keydown", onNonModalKeyDown, true);
      }
      const requested = returnFocusRef.current?.();
      const target = isFocusable(requested) ? requested : opener;
      if (isFocusable(target)) {
        try {
          target.focus({ preventScroll: true });
        } catch {
          /* opener may have been disabled */
        }
      }
    };
  }, [open, labelledBy, label, closeOnBackdrop, isolate, lockScroll]);

  return { panelRef, isolated };
}
