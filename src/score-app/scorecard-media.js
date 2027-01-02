import React from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { useAccessibleDialog } from "../shared/a11y.js";
import { caddieTagLabel, holeHasCaddieInfo, sanitizeCaddieTags } from "../shared/caddie-book.js";
import { formatElevationSummary } from "../shared/hole-elevation.js";
import { HoleMap } from "../shared/hole-map.js";
import { gpsAccuracyLabel, stepGpsFilter } from "../shared/gps-filter.js";
import { GPS_WATCH_OPTIONS, gpsErrorPolicy, gpsHudPrompt, withSelfLocation } from "../shared/hole-map-model.js";
import { preloadRoundMaps } from "../shared/satellite-preload.js";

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

export function HoleHeader(props) {
  return h("nav", { className: "hole-head", "aria-label": "Hole navigation" }, [
    h(
      "button",
      {
        "aria-label": "Previous hole",
        className: "navbtn",
        disabled: props.atStart,
        key: "prev",
        type: "button",
        onClick: props.onPrevious,
      },
      icon(ChevronLeft),
    ),
    h("div", { key: "mid", className: "hole-head-mid" }, [
      h("h2", { className: "hnum", key: "number" }, props.putting ? (props.hole.distance_ft ? `${props.hole.distance_ft} ft` : `Station ${props.hole.hole}`) : `Hole ${props.hole.hole}`),
      h("div", { className: "hpar", key: "par" }, props.holeMeta),
      props.ctpBadge ? h("div", { className: "ctp-badge", key: "ctp" }, props.ctpBadge) : null,
      props.matchStatus ? h("div", { className: "pmeta", key: "match" }, props.matchStatus) : null,
      props.dormie ? h("div", { className: "dormie-badge", key: "dormie" }, "DORMIE - win or halve this hole to close it") : null,
    ]),
    h(
      "button",
      {
        "aria-label": "Next hole",
        className: "navbtn",
        disabled: props.atEnd,
        key: "next",
        type: "button",
        onClick: props.onNext,
      },
      icon(ChevronRight),
    ),
  ]);
}

function finiteCoord(value) {
  if (value == null || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function holeHasMap(hole) {
  const tee = hole && hole.tee;
  const basket = hole && hole.target;
  return finiteCoord(tee && tee.lat) != null && finiteCoord(tee && tee.lng) != null
    && finiteCoord(basket && basket.lat) != null && finiteCoord(basket && basket.lng) != null;
}

function pointReady(point) {
  return finiteCoord(point && point.lat) != null && finiteCoord(point && point.lng) != null;
}

export function useDeviceFix() {
  const [fix, setFix] = React.useState(null);
  const [status, setStatus] = React.useState("idle");
  const watchId = React.useRef(null);
  const retryTimer = React.useRef(null);
  const fixRef = React.useRef(null);
  const shotFixRef = React.useRef(null);
  const filterStateRef = React.useRef(null);
  const rawListenersRef = React.useRef(new Set());
  const lastKickAtRef = React.useRef(0);
  const onFixRef = React.useRef(null);
  const alive = React.useRef(true);

  const subscribeFixes = React.useCallback((listener) => {
    if (typeof listener !== "function") return () => {};
    rawListenersRef.current.add(listener);
    return () => { rawListenersRef.current.delete(listener); };
  }, []);

  const enableGps = React.useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus("unavailable");
      return;
    }
    if (retryTimer.current != null) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    if (watchId.current != null) {
      try { navigator.geolocation.clearWatch(watchId.current); } catch {
        /* watch may already be gone */
      }
      watchId.current = null;
    }
    setStatus((current) => (current === "ready" || fixRef.current ? "ready" : "watching"));
    function onFix(pos) {
      const lat = pos.coords && pos.coords.latitude;
      const lng = pos.coords && pos.coords.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const raw = { lat, lng };
      if (Number.isFinite(pos.coords && pos.coords.accuracy)) raw.accuracyM = pos.coords.accuracy;
      if (Number.isSafeInteger(pos.timestamp)) raw.observedAt = pos.timestamp;
      rawListenersRef.current.forEach((listener) => {
        try { listener(raw); } catch { /* survey listener errors must not break GPS */ }
      });
      const step = stepGpsFilter(filterStateRef.current, raw, Date.now());
      filterStateRef.current = step.state;
      if (!step.accepted || !step.fix) return;
      shotFixRef.current = step.fix;
      if (!step.emit) return;
      fixRef.current = step.fix;
      setFix(step.fix);
      setStatus("ready");
    }
    onFixRef.current = onFix;
    try {
      lastKickAtRef.current = Date.now();
      navigator.geolocation.getCurrentPosition(onFix, () => {}, {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 8000,
      });
    } catch {
      /* getCurrentPosition is a kickstart; watch owns retries */
    }
    watchId.current = navigator.geolocation.watchPosition(
      onFix,
      (err) => {
        const policy = gpsErrorPolicy(err && err.code, Boolean(fixRef.current));
        if (!policy.keepFix) {
          fixRef.current = null;
          shotFixRef.current = null;
          filterStateRef.current = null;
          setFix(null);
        }
        setStatus(policy.status);
        if (!policy.restart || !alive.current) return;
        retryTimer.current = setTimeout(() => {
          retryTimer.current = null;
          if (alive.current) enableGps();
        }, policy.retryMs);
      },
      GPS_WATCH_OPTIONS,
    );
  }, []);

  React.useEffect(() => {
    alive.current = true;
    enableGps();
    function onResume() {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      // A live watch already delivers ticks; nudge a single fresh fix on wake
      // without restarting the watch (restarting flashes on Android PiP focus events).
      if (watchId.current != null) {
        const now = Date.now();
        if (onFixRef.current && navigator.geolocation && now - lastKickAtRef.current >= 3000) {
          lastKickAtRef.current = now;
          try {
            navigator.geolocation.getCurrentPosition(onFixRef.current, () => {}, {
              enableHighAccuracy: true,
              maximumAge: 0,
              timeout: 8000,
            });
          } catch { /* live watch remains active */ }
        }
        return;
      }
      enableGps();
    }
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    window.addEventListener("pageshow", onResume);
    window.addEventListener("online", onResume);
    let permission;
    if (navigator.permissions && typeof navigator.permissions.query === "function") {
      navigator.permissions.query({ name: "geolocation" }).then((status) => {
        permission = status;
        permission.onchange = () => {
          if (permission.state !== "denied") enableGps();
        };
      }).catch(() => {});
    }
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("pageshow", onResume);
      window.removeEventListener("online", onResume);
      if (permission) permission.onchange = null;
      if (retryTimer.current != null) clearTimeout(retryTimer.current);
      if (watchId.current != null) {
        try { navigator.geolocation.clearWatch(watchId.current); } catch {
          /* watch may already be gone */
        }
        watchId.current = null;
      }
    };
  }, [enableGps]);
  return { enableGps, fix, status, getShotFix: () => shotFixRef.current, subscribeFixes };
}

function RangeHud(props) {
  if (!props.hud) return null;
  const circleClass = props.hud.circle === "C1" ? " in-c1" : props.hud.circle === "C2" ? " in-c2" : "";
  const hasReading = props.hud.mode !== "hole";
  const isMapTap = props.hud.source === "map";
  const acc = !isMapTap && hasReading && Number.isFinite(props.hud.accuracyM) ? gpsAccuracyLabel(props.hud.accuracyM) : null;
  const prompt = isMapTap ? "" : gpsHudPrompt(props.gpsStatus, props.hud && props.hud.mode);
  const clearableMap = isMapTap && typeof props.onClearMapRange === "function";
  const enableClickable = Boolean(prompt && props.onEnableGps);
  const clickable = clearableMap || enableClickable;
  const nextTee = props.nextTee;
  const lastThrowLine = props.lastThrow;
  const showAcc = Boolean(acc && (acc.weak || !(nextTee && lastThrowLine)));
  return h(clickable ? "button" : "div", {
    "aria-label": clearableMap ? "Return to live GPS distance" : (enableClickable ? prompt : undefined),
    "aria-live": "polite",
    className: "hole-range-hud" + circleClass + (acc?.weak ? " is-weak-gps" : "") + (clickable ? " hole-range-hud-btn" : ""),
    key: "range",
    role: clickable ? undefined : "status",
    type: clickable ? "button" : undefined,
    onClick: clearableMap ? props.onClearMapRange : (enableClickable ? props.onEnableGps : undefined),
  }, [
    hasReading ? h("strong", { key: "ft" }, props.hud.ft + " ft") : null,
    hasReading ? h("span", { key: "cap" }, props.hud.caption) : null,
    nextTee
      ? h("em", { className: "hole-range-hud-next", key: "next" }, nextTee.ft + " ft next tee")
      : null,
    lastThrowLine
      ? h("em", { className: "hole-range-hud-throw", key: "throw" }, lastThrowLine.ft + " ft " + lastThrowLine.caption)
      : null,
    isMapTap
      ? h("em", { className: "hole-range-hud-acc is-map", key: "acc" }, "From map · tap for GPS")
      : (showAcc
        ? h("em", { className: "hole-range-hud-acc" + (acc.weak ? " is-weak" : ""), key: "acc" }, acc.label)
        : null),
    prompt ? h("em", { className: "hole-range-hud-gps", key: "gps" }, prompt) : null,
  ]);
}

function useHoleMediaSize(mapRef, hasMap) {
  const [size, setSize] = React.useState(null);
  React.useLayoutEffect(() => {
    const frame = mapRef.current;
    if (!frame) return;
    function measure() {
      const { width, height } = frame.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      const scale = Math.min(1, 1024 / Math.max(width, height));
      const next = { width: Math.round(width * scale), height: Math.round(height * scale) };
      setSize((current) => current?.width === next.width && current.height === next.height ? current : next);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [mapRef, hasMap]);
  return size;
}

function HoleMediaEmpty({ offline, canSurvey, onThrows, throws, onMarkLie, onUndoThrow }) {
  return h("div", {
    className: "hole-media-empty", key: "empty",
    style: offline ? { height: "auto", minHeight: 0, padding: ".55rem", rowGap: ".35rem" } : undefined,
  }, [
    h("span", { key: "copy" }, "No map for this hole yet"),
    offline ? h("span", { className: "hole-media-empty-hint", key: "hint" }, "You can still score this hole.")
      : canSurvey ? h("span", { className: "hole-media-empty-hint", key: "hint" }, "Use Round tools to mark the tee or pin.")
      : h("span", { className: "hole-media-empty-hint", key: "hint" }, "Sign in to drop the tee and basket."),
    offline && typeof onThrows === "function" && h("div", { className: "hole-map-lie-actions", key: "offline-lies" },
      h("button", { className: "btn secondary small", type: "button", onClick: onMarkLie }, "Mark lie"),
      throws.length > 0 && h("button", { className: "btn secondary small", type: "button", onClick: onUndoThrow }, "Undo mark")),
  ]);
}

function HoleCaddieBlock({ hole }) {
  const tags = sanitizeCaddieTags(hole?.caddie_tags);
  const elev = formatElevationSummary(hole?.elevation_delta_ft, hole?.distance_ft);
  const note = typeof hole?.caddie_note === "string" ? hole.caddie_note.trim() : "";
  if (!tags.length && !note && !elev) return null;
  return h("div", { className: "hole-caddie-block" }, [
    elev ? h("p", { className: "hole-caddie-elev", key: "elev" }, elev.shortText + (elev.playsLikeText ? ` · ${elev.playsLikeText}` : "")) : null,
    tags.length ? h("div", { className: "hole-caddie-tags", key: "tags" }, tags.map((tag) => h("span", {
      className: "caddie-tag" + (tag === "ob" || tag === "mando" || tag === "hazard" ? " is-ob" : ""),
      key: tag,
    }, caddieTagLabel(tag)))) : null,
    note ? h("p", { className: "hole-caddie-note", key: "note" }, note) : null,
  ]);
}

function HoleCaddieDialog({ hole, caddieId, caddieDialog, onClose }) {
  return createPortal(h("dialog", {
    className: "sheet score-tee-sign", "data-a11y-dialog": "true", key: "caddie-dialog",
    ref: caddieDialog.panelRef, "aria-modal": caddieDialog.isolated ? "true" : undefined,
    "aria-labelledby": caddieId, tabIndex: -1,
  },
    h("h2", { className: "section", id: caddieId }, `Caddie notes · Hole ${hole.hole}`),
    h(HoleCaddieBlock, { hole }),
    h("button", { className: "btn secondary sheet-close", type: "button", onClick: onClose }, "Close caddie notes"),
  ), document.body);
}

function TeeSignDialog({ hole, teeSign, signId, signDialog, onClose }) {
  return createPortal(h("dialog", {
    className: "sheet score-tee-sign", "data-a11y-dialog": "true", key: "tee-sign",
    ref: signDialog.panelRef, "aria-modal": signDialog.isolated ? "true" : undefined,
    "aria-labelledby": signId, tabIndex: -1,
  },
    h("h2", { className: "section", id: signId }, `Tee sign · Hole ${teeSign.hole}`),
    h("img", { alt: teeSign.alt, src: teeSign.src, width: 640, height: 400,
      style: teeSign.highlightColor ? { outlineColor: teeSign.highlightColor } : undefined }),
    h(HoleCaddieBlock, { hole }),
    h("button", { className: "btn secondary sheet-close", type: "button", onClick: onClose }, "Close tee sign"),
  ), document.body);
}

export function HoleMedia(props) {
  const [signOpen, setSignOpen] = React.useState(false);
  const [caddieOpen, setCaddieOpen] = React.useState(false);
  const mapRef = React.useRef(null);
  const loc = props.weather?.location;
  const courseAnchor = !props.offline && pointReady(loc) && !(Number(loc.lat) === 0 && Number(loc.lng) === 0) ? loc : null;
  const hasMap = holeHasMap(props.hole) || pointReady(props.hole?.tee) || pointReady(props.hole?.target) || Boolean(courseAnchor);
  const hasSign = Boolean(props.teeSign);
  const hasCaddie = holeHasCaddieInfo(props.hole);
  const caddieTags = sanitizeCaddieTags(props.hole?.caddie_tags);
  const signId = React.useId();
  const caddieId = React.useId();
  const signDialog = useAccessibleDialog({ open: signOpen && hasSign, onClose: () => setSignOpen(false), labelledBy: signId });
  const caddieDialog = useAccessibleDialog({ open: caddieOpen && !hasSign && hasCaddie, onClose: () => setCaddieOpen(false), labelledBy: caddieId });
  const size = useHoleMediaSize(mapRef, hasMap);
  React.useEffect(() => {
    if (!size || props.offline || !navigator.onLine) return;
    preloadRoundMaps(props.holes, { activeIndex: props.activeHoleIndex, ahead: 1, size, fitViewport: true });
  }, [size, props.holes, props.activeHoleIndex, props.offline]);
  const canSurvey = typeof props.onMarkTee === "function" || typeof props.onMarkPin === "function";
  if (!hasMap && !hasSign && !hasCaddie && !canSurvey && !props.offline) return null;
  const accessoryButton = hasSign
    ? h("button", {
      "aria-haspopup": "dialog", className: "hole-media-chip", key: "sign", type: "button", onClick: () => setSignOpen(true),
    }, "Tee sign")
    : (hasCaddie
      ? h("button", {
        "aria-haspopup": "dialog", className: "hole-media-chip", key: "caddie", type: "button", onClick: () => setCaddieOpen(true),
      }, caddieTags.includes("ob") ? "OB" : "Caddie")
      : null);

  return h("div", { className: "hole-media", key: "media" }, [
    hasMap
      ? h("div", { className: "hole-media-map-wrap", key: "map-wrap", ref: mapRef }, [
        size && h(HoleMap, {
          compact: true, courseAnchor, size, fitted: true, controlAccessory: accessoryButton, focus: props.mapFocus,
          hole: props.hole, layoutId: props.layoutId, schematic: props.offline,
          hud: h(RangeHud, {
            gpsStatus: props.gpsStatus, hud: props.rangeHud, lastThrow: props.lastThrow,
            nextTee: props.nextTee, onClearMapRange: props.onClearMapRange, onEnableGps: props.onEnableGps,
          }),
          key: "map-card", lie: props.lie, measureFrom: props.measureFrom, measureTo: props.measureTo,
          players: withSelfLocation(props.playerLocations, props.gpsFix, props.selfMark),
          throws: props.throws, windFromDeg: props.windFromDeg, scoreFlight: props.scoreFlight,
          onFocus: props.onMapFocus, onMapPoint: props.onMapPoint, onMarkLie: props.onMarkLie, onUndoThrow: props.onUndoThrow,
        }),
      ])
      : h(HoleMediaEmpty, {
        canSurvey, key: "empty", offline: props.offline, onMarkLie: props.onMarkLie,
        onThrows: props.onThrows, onUndoThrow: props.onUndoThrow, throws: props.throws,
      }),
    !hasMap && accessoryButton,
    signOpen && hasSign ? h(TeeSignDialog, { hole: props.hole, key: "tee-sign", onClose: () => setSignOpen(false), signDialog, signId, teeSign: props.teeSign }) : null,
    caddieOpen && !hasSign && hasCaddie ? h(HoleCaddieDialog, { caddieDialog, caddieId, hole: props.hole, key: "caddie-dialog", onClose: () => setCaddieOpen(false) }) : null,
  ]);
}
