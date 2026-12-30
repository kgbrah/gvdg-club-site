import React from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { useAccessibleDialog } from "../shared/a11y.js";
import { HoleMap } from "../shared/hole-map.js";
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
  const alive = React.useRef(true);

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
      const next = { lat, lng };
      if (Number.isFinite(pos.coords && pos.coords.accuracy)) next.accuracyM = pos.coords.accuracy;
      if (Number.isSafeInteger(pos.timestamp)) next.observedAt = pos.timestamp;
      shotFixRef.current = next;
      const prev = fixRef.current;
      // Phone GPS jitters a few meters. Repainting on every tick reloads the
      // hole picture. Keep the last fix until the phone moves or accuracy meaningfully improves.
      const prevAcc = Number.isFinite(prev?.accuracyM) ? prev.accuracyM : Infinity;
      const nextAcc = Number.isFinite(next.accuracyM) ? next.accuracyM : Infinity;
      const improvedAccuracy = nextAcc < prevAcc - 1 || (prevAcc > 15 && nextAcc <= 15);
      if (prev && !improvedAccuracy && Math.abs(prev.lat - lat) < 0.00008 && Math.abs(prev.lng - lng) < 0.00008) return;
      fixRef.current = next;
      setFix(next);
      setStatus("ready");
    }
    try {
      navigator.geolocation.getCurrentPosition(onFix, () => {}, {
        enableHighAccuracy: true,
        maximumAge: GPS_WATCH_OPTIONS.maximumAge,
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
      // A live watch already delivers the next fix. Restarting it on every
      // focus (Android picture-in-picture does this constantly) flashes the map.
      if (watchId.current != null) return;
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
  return { enableGps, fix, status, getShotFix: () => shotFixRef.current };
}

function RangeHud(props) {
  if (!props.hud) return null;
  const circleClass = props.hud.circle === "C1" ? " in-c1" : props.hud.circle === "C2" ? " in-c2" : "";
  const hasReading = props.hud.mode !== "hole";
  const prompt = gpsHudPrompt(props.gpsStatus, props.hud && props.hud.mode);
  const clickable = Boolean(prompt && props.onEnableGps);
  const nextTee = props.nextTee;
  const lastThrowLine = props.lastThrow;
  return h(clickable ? "button" : "div", {
    "aria-label": clickable ? prompt : undefined,
    "aria-live": "polite",
    className: "hole-range-hud" + circleClass + (clickable ? " hole-range-hud-btn" : ""),
    key: "range",
    role: clickable ? undefined : "status",
    type: clickable ? "button" : undefined,
    onClick: clickable ? props.onEnableGps : undefined,
  }, [
    hasReading ? h("strong", { key: "ft" }, props.hud.ft + " ft") : null,
    hasReading ? h("span", { key: "cap" }, props.hud.caption) : null,
    nextTee
      ? h("em", { className: "hole-range-hud-next", key: "next" }, nextTee.ft + " ft next tee")
      : null,
    lastThrowLine
      ? h("em", { className: "hole-range-hud-throw", key: "throw" }, lastThrowLine.ft + " ft " + lastThrowLine.caption)
      : null,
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

function TeeSignDialog({ teeSign, signId, signDialog, onClose }) {
  return createPortal(h("dialog", {
    className: "sheet score-tee-sign", "data-a11y-dialog": "true", key: "tee-sign",
    ref: signDialog.panelRef, "aria-modal": signDialog.isolated ? "true" : undefined,
    "aria-labelledby": signId, tabIndex: -1,
  },
    h("h2", { className: "section", id: signId }, `Tee sign · Hole ${teeSign.hole}`),
    h("img", { alt: teeSign.alt, src: teeSign.src, width: 640, height: 400,
      style: teeSign.highlightColor ? { outlineColor: teeSign.highlightColor } : undefined }),
    h("button", { className: "btn secondary sheet-close", type: "button", onClick: onClose }, "Close tee sign"),
  ), document.body);
}

export function HoleMedia(props) {
  const [signOpen, setSignOpen] = React.useState(false);
  const mapRef = React.useRef(null);
  const loc = props.weather?.location;
  const courseAnchor = !props.offline && pointReady(loc) && !(Number(loc.lat) === 0 && Number(loc.lng) === 0) ? loc : null;
  const hasMap = holeHasMap(props.hole) || pointReady(props.hole?.tee) || pointReady(props.hole?.target) || Boolean(courseAnchor);
  const hasSign = Boolean(props.teeSign);
  const signId = React.useId();
  const signDialog = useAccessibleDialog({ open: signOpen && hasSign, onClose: () => setSignOpen(false), labelledBy: signId });
  const size = useHoleMediaSize(mapRef, hasMap);
  React.useEffect(() => {
    if (!size || props.offline || !navigator.onLine) return;
    preloadRoundMaps(props.holes, { activeIndex: props.activeHoleIndex, ahead: 1, size, fitViewport: true });
  }, [size, props.holes, props.activeHoleIndex, props.offline]);
  const canSurvey = typeof props.onMarkTee === "function" || typeof props.onMarkPin === "function";
  if (!hasMap && !hasSign && !canSurvey && !props.offline) return null;
  const signButton = hasSign && h("button", {
    "aria-haspopup": "dialog", className: "hole-media-chip", key: "sign", type: "button", onClick: () => setSignOpen(true),
  }, "Tee sign");

  return h("div", { className: "hole-media", key: "media" }, [
    hasMap
      ? h("div", { className: "hole-media-map-wrap", key: "map-wrap", ref: mapRef }, [
        size && h(HoleMap, {
          compact: true, courseAnchor, size, fitted: true, controlAccessory: signButton, focus: props.mapFocus,
          hole: props.hole, layoutId: props.layoutId, schematic: props.offline,
          hud: h(RangeHud, {
            gpsStatus: props.gpsStatus, hud: props.rangeHud, lastThrow: props.lastThrow,
            nextTee: props.nextTee, onEnableGps: props.onEnableGps,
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
    !hasMap && signButton,
    signOpen && hasSign ? h(TeeSignDialog, { key: "tee-sign", onClose: () => setSignOpen(false), signDialog, signId, teeSign: props.teeSign }) : null,
  ]);
}
