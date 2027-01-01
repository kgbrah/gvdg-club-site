// Accessible "Subscribe to calendar" menu for the live club .ics feed (GET /events/calendar.ics).
// Reuses .cal-menu / .cal-menu-item from tokens.css and portals outside cards so glass clipping cannot cut it off.
import React from "react";
import { createPortal } from "react-dom";

const h = React.createElement;
const MENU_WIDTH = 260;

export function calendarFeedUrls(apiBase) {
  const base = String(apiBase || "").trim().replace(/\/+$/, "");
  if (!base || !/^https?:\/\//i.test(base)) return null;
  const httpsUrl = `${base}/events/calendar.ics`;
  const webcalUrl = httpsUrl.replace(/^https?:\/\//i, "webcal://");
  const googleSubscribeUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`;
  return { httpsUrl, webcalUrl, googleSubscribeUrl };
}

export function CalendarSubscribeButton({
  apiBase,
  className = "dashboard-action",
  label = "Subscribe to calendar",
}) {
  const [open, setOpen] = React.useState(false);
  const [place, setPlace] = React.useState(null);
  const [copied, setCopied] = React.useState("");
  const button = React.useRef(null);
  const menu = React.useRef(null);
  const focused = React.useRef(false);
  const copiedTimerRef = React.useRef(0);
  const id = React.useId();
  const urls = calendarFeedUrls(apiBase);

  React.useEffect(() => () => {
    window.clearTimeout(copiedTimerRef.current);
  }, []);

  const close = React.useCallback((refocus) => {
    setOpen(false);
    setPlace(null);
    focused.current = false;
    if (refocus) button.current?.focus();
  }, []);

  React.useLayoutEffect(() => {
    if (!open) return undefined;
    function position() {
      const box = button.current?.getBoundingClientRect();
      if (!box) return;
      const width = Math.min(MENU_WIDTH, window.innerWidth - 16);
      const height = menu.current?.offsetHeight || 190;
      const left = Math.min(Math.max(8, box.left), window.innerWidth - width - 8);
      const fitsBelow = window.innerHeight - box.bottom >= height + 12;
      const top = fitsBelow || box.top < height + 12 ? box.bottom + 6 : box.top - height - 6;
      setPlace({ top: Math.round(top), left: Math.round(left), width: Math.round(width) });
    }
    function onKey(event) {
      if (event.key === "Escape") { event.preventDefault(); close(true); return; }
      if (event.key === "Tab") { close(false); return; }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = [...(menu.current?.querySelectorAll("[role=menuitem]") || [])];
      if (!items.length) return;
      event.preventDefault();
      const at = items.indexOf(document.activeElement);
      items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    }
    function onPointer(event) {
      if (!menu.current?.contains(event.target) && !button.current?.contains(event.target)) close(false);
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, close]);

  React.useEffect(() => {
    if (!open || !place || focused.current) return;
    focused.current = true;
    menu.current?.querySelector("[role=menuitem]")?.focus();
  }, [open, place]);

  if (!urls) return null;

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(urls.httpsUrl);
      setCopied("Copied feed URL");
    } catch {
      setCopied("Clipboard blocked");
    }
    window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopied(""), 2500);
    close(true);
  }

  return h(React.Fragment, null, [
    h("button", {
      "aria-controls": open ? id : undefined,
      "aria-expanded": open,
      "aria-haspopup": "menu",
      className,
      "data-calendar-subscribe-button": "true",
      key: "btn",
      onClick: () => (open ? close(false) : setOpen(true)),
      ref: button,
      type: "button",
    }, copied || label),
    open && typeof document !== "undefined" ? createPortal(h("div", {
      "aria-label": "Subscribe to club calendar",
      className: "cal-menu",
      "data-calendar-subscribe-menu": "open",
      id,
      ref: menu,
      role: "menu",
      style: place ? { top: `${place.top}px`, left: `${place.left}px`, width: `${place.width}px` } : { visibility: "hidden", top: 0, left: 0 },
    }, [
      h("a", {
        className: "cal-menu-item",
        href: urls.webcalUrl,
        key: "apple",
        onClick: () => close(false),
        role: "menuitem",
      }, "Apple / Calendar app"),
      h("a", {
        className: "cal-menu-item",
        href: urls.googleSubscribeUrl,
        key: "google",
        onClick: () => close(false),
        rel: "noopener noreferrer",
        role: "menuitem",
        target: "_blank",
      }, "Google Calendar"),
      h("button", {
        className: "cal-menu-item",
        key: "copy",
        onClick: () => { void copyUrl(); },
        role: "menuitem",
        type: "button",
      }, "Copy feed URL"),
      h("a", {
        className: "cal-menu-item",
        download: "gvdg-club-events.ics",
        href: urls.httpsUrl,
        key: "download",
        onClick: () => close(false),
        role: "menuitem",
      }, "Download .ics file"),
    ]), document.body) : null,
  ]);
}
