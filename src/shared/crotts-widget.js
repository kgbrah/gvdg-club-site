import React from "react";

const h = React.createElement;
export const CROTTS_HELP_EVENT = "gvdg:help-request";

const LazyCrottsDialog = React.lazy(() => import("./crotts-dialog.js").then((m) => ({ default: m.CrottsDialog })));

/** Covered strip when the keyboard overlays the layout instead of resizing it. */
export function visibleKeyboardInset(innerHeight, offsetTop, viewportHeight) {
  const inner = Number(innerHeight);
  const top = Number(offsetTop);
  const height = Number(viewportHeight);
  if (!Number.isFinite(inner) || !Number.isFinite(top) || !Number.isFinite(height)) return { top: 0, bottom: 0 };
  return {
    top: Math.max(0, Math.round(top)),
    bottom: Math.max(0, Math.round(inner - top - height)),
  };
}

/** Larger of the two keyboard measurements: the visual viewport (iOS, default Android) and the
 *  VirtualKeyboard API (Android Chrome with interactive-widget=overlays-content, where the visual viewport
 *  does not shrink). */
export function keyboardBox(viewportInset, virtualKeyboardHeight) {
  const vk = Math.max(0, Math.round(Number(virtualKeyboardHeight) || 0));
  return { top: viewportInset.top, bottom: Math.max(viewportInset.bottom, vk) };
}

function isHelpHash() {
  return String(window.location.hash || "").toLowerCase() === "#help";
}

function clearHelpHash() {
  if (!isHelpHash()) return;
  const path = window.location.pathname + window.location.search;
  try {
    window.history.replaceState(null, "", path);
  } catch {
  }
}

export function requestCrottsHelp(returnFocus) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CROTTS_HELP_EVENT, { detail: { returnFocus } }));
}

export function CrottsHelpLink(props) {
  return h("a", {
    "aria-haspopup": "dialog",
    className: props.className,
    href: "#help",
    onClick: (event) => {
      event.preventDefault();
      const link = event.currentTarget;
      requestCrottsHelp(() => props.returnFocus ? props.returnFocus(link) : link);
      props.onClick?.(event);
    },
  }, props.children ?? "Help");
}

export function CrottsWidget() {
  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const openRef = React.useRef(false);
  const restoreFocusRef = React.useRef(null);

  React.useEffect(() => {
    function openHelp(event) {
      if (openRef.current) return;
      const restore = event?.detail?.returnFocus;
      restoreFocusRef.current = typeof restore === "function" ? restore : null;
      openRef.current = true;
      setMounted(true);
      setOpen(true);
    }
    function openHelpFromHash() {
      if (isHelpHash()) openHelp();
    }
    window.addEventListener(CROTTS_HELP_EVENT, openHelp);
    window.addEventListener("hashchange", openHelpFromHash);
    if (isHelpHash()) openHelp();
    return () => {
      window.removeEventListener(CROTTS_HELP_EVENT, openHelp);
      window.removeEventListener("hashchange", openHelpFromHash);
    };
  }, []);

  const closeHelp = React.useCallback(() => {
    openRef.current = false;
    setOpen(false);
    clearHelpHash();
  }, []);

  if (!mounted) return null;

  return h(React.Suspense, { fallback: null }, h(LazyCrottsDialog, { open, onClose: closeHelp, restoreFocusRef }));
}
