import React from "react";

import { requestJson } from "./api.js";
import { currentDashboardTab } from "./dashboard-router.js";
import { AddToCalendarButton } from "../shared/add-to-calendar.js";
import { calendarEventFromPdga } from "../shared/event-calendar.js";
import { PdgaCredit, PdgaLink } from "../shared/pdga-credit.js";
import { OnDemandPdgaLiveDrawer, extractPdgaEventId } from "../shared/pdga-live-panel.js";
import { resolveApiBase } from "../shared/api-base.js";
import { SIGNUP_LINK } from "../shared/outside-link.js";

const h = React.createElement;
const CLUB_ORIGIN = { lat: 35.6127, lng: -77.3664 };
const ORIGIN_CACHE_MS = 5 * 60_000;
let cachedPlayerOrigin = null;

function eventsTabActive(event) {
  const tab = event?.detail?.tab || currentDashboardTab();
  if (tab === "events") return true;
  return document.body?.dataset?.memberDashboardTab === "events";
}

function readPlayerOrigin() {
  if (cachedPlayerOrigin && Date.now() - cachedPlayerOrigin.at < ORIGIN_CACHE_MS) {
    return Promise.resolve(cachedPlayerOrigin.value);
  }
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const value = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          source: "player",
        };
        cachedPlayerOrigin = { at: Date.now(), value };
        resolve(value);
      },
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: 300000, timeout: 8000 },
    );
  });
}

function EventCard({ event }) {
  const miles = typeof event.miles === "number" ? `${event.miles.toFixed(1)} mi` : "";
  const where = [event.course, event.place].filter(Boolean).join(" · ");
  const liveId = extractPdgaEventId(event.eventId, event.pdgaUrl);
  return h("article", { className: "register-card pdga-event-card", "data-event-state": "register" }, [
    h("div", { className: "register-head", key: "head" }, [
      h(PdgaLink, { className: "register-name", href: event.pdgaUrl, key: "name" }, event.name),
      miles ? h("span", { className: "pdga-event-miles", key: "miles" }, miles) : null,
    ]),
    h("p", { className: "register-date", key: "date" }, [event.date, event.tier].filter(Boolean).join(" · ")),
    where ? h("p", { className: "pdga-event-where", key: "where" }, where) : null,
    h("div", { className: "register-actions", key: "actions" }, [
      h("a", {
        className: "passkey-btn",
        href: event.url,
        key: "register",
        // The club's own PDGA events register on the club site (a path here): open it in place.
        ...(String(event.url || "").startsWith("/") ? {} : SIGNUP_LINK),
      }, "Register"),
      h(AddToCalendarButton, { item: calendarEventFromPdga(event), key: "cal" }),
    ]),
    liveId ? h(OnDemandPdgaLiveDrawer, {
      apiBase: resolveApiBase(),
      eventId: liveId,
      pdgaUrl: event.pdgaUrl,
      key: "live",
    }) : null,
  ]);
}

export function PdgaEventsSection() {
  const [active, setActive] = React.useState(eventsTabActive);
  const [state, setState] = React.useState({ status: "idle", events: [], source: "club" });
  const [locating, setLocating] = React.useState(false);

  async function useMyLocation() {
    if (locating) return;
    setLocating(true);
    try {
      const origin = await readPlayerOrigin();
      if (!origin) return;
      const data = await requestJson(`/pdga-events?lat=${encodeURIComponent(origin.lat)}&lng=${encodeURIComponent(origin.lng)}`);
      const events = Array.isArray(data?.events) ? data.events : [];
      setState({ status: events.length ? "ready" : "empty", events, source: "player" });
    } catch {
      /* keep current club-centered results */
    } finally {
      setLocating(false);
    }
  }

  React.useEffect(() => {
    function sync(event) {
      setActive(eventsTabActive(event));
    }
    window.addEventListener("gvdg:dashboard-tab-selected", sync);
    window.addEventListener("gvdg:member-dashboard-ready", sync);
    return () => {
      window.removeEventListener("gvdg:dashboard-tab-selected", sync);
      window.removeEventListener("gvdg:member-dashboard-ready", sync);
    };
  }, []);

  React.useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    setState((current) => ({ ...current, status: current.events.length ? current.status : "loading" }));
    const apply = (data, source) => {
      if (cancelled) return;
      const events = Array.isArray(data?.events) ? data.events : [];
      setState({ status: events.length ? "ready" : "empty", events, source });
    };
    const load = (point, source) => requestJson(
      `/pdga-events?lat=${encodeURIComponent(point.lat)}&lng=${encodeURIComponent(point.lng)}`,
      { signal: controller.signal },
    ).then((data) => ({ data, source }));
    let sawPlayer = false;
    const warmOrigin = cachedPlayerOrigin && Date.now() - cachedPlayerOrigin.at < ORIGIN_CACHE_MS ? cachedPlayerOrigin.value : null;
    if (warmOrigin) {
      load(warmOrigin, "player").then(({ data, source }) => {
        sawPlayer = true;
        apply(data, source);
      }).catch((error) => {
        if (!cancelled && error?.name !== "AbortError") {
          setState((current) => current.events.length ? current : { status: "error", events: [], source: "player" });
        }
      });
    } else {
      load(CLUB_ORIGIN, "club").then(({ data, source }) => {
        if (!sawPlayer) apply(data, source);
      }).catch((error) => {
        if (!cancelled && !sawPlayer && error?.name !== "AbortError") {
          setState({ status: "error", events: [], source: "club" });
        }
      });
      // Only auto-read geolocation if permission was already granted; otherwise wait for an explicit click.
      const checkGranted = typeof navigator !== "undefined" && navigator.permissions?.query
        ? navigator.permissions.query({ name: "geolocation" }).then((perm) => perm?.state === "granted").catch(() => false)
        : Promise.resolve(false);
      checkGranted.then((granted) => {
        if (cancelled || !granted) return null;
        return readPlayerOrigin().then((origin) => {
          if (cancelled || !origin) return null;
          return load(origin, "player").then(({ data, source }) => {
            sawPlayer = true;
            apply(data, source);
          });
        });
      }).catch((error) => {
        if (!cancelled && !sawPlayer && error?.name !== "AbortError") {
          setState((current) => current.events.length ? current : { status: "error", events: [], source: "club" });
        }
      });
    }
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [active]);

  if (!active && state.status === "idle") return null;

  const note = state.source === "player"
    ? "PDGA events within 100 miles of you, soonest first."
    : "PDGA events within 100 miles of Greenville, soonest first.";

  return h("section", { className: "player-card pdga-events", "data-pdga-events": state.status }, [
    h("h3", { className: "my-dashboard-title", key: "title" }, "Nearby PDGA"),
    h("p", { className: "dash-note", key: "note" }, note),
    state.source !== "player" && typeof navigator !== "undefined" && navigator.geolocation
      ? h("button", {
        type: "button",
        className: "dashboard-action",
        disabled: locating,
        onClick: () => { void useMyLocation(); },
        key: "locate",
      }, locating ? "Checking location…" : "Use my location")
      : null,
    state.status === "loading" ? h("p", { className: "dash-note", key: "loading" }, "Finding nearby PDGA events…") : null,
    state.status === "error" ? h("p", { className: "dash-note", key: "error" }, "PDGA events are temporarily unavailable.") : null,
    state.status === "empty" ? h("p", { className: "dash-note", key: "empty" }, "No PDGA events in range.") : null,
    state.status === "ready"
      ? h("div", { key: "list" }, state.events.map((event) => h(EventCard, { event, key: event.url })))
      : null,
    state.status === "ready" ? h(PdgaCredit, { key: "credit" }) : null,
  ]);
}
