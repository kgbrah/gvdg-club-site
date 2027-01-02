import React from "react";

import { HoleMap } from "../shared/hole-map.js";
import { SURVEY_TARGET_SAMPLES, accuracyFeet, summarizeSurveySamples } from "../shared/gps-filter.js";
import { CADDIE_TAGS, sanitizeCaddieTags } from "../shared/caddie-book.js";
import { formatElevationSummary } from "../shared/hole-elevation.js";
import { holePinAudit, nudgeLatLng } from "./layouts-model.js";

const h = React.createElement;
const GPS_POLL_MS = 1200;
const GPS_MAX_MS = 8000;
const NUDGE_STEPS = [2, 5, 15];

function round6(value) {
  return Number(Number(value).toFixed(6));
}

function defaultLabel(holeNumber, kind) {
  return `Hole ${holeNumber} ${kind === "tee" ? "tee" : "basket"}`;
}

function holeButtonClass(audit, active) {
  const parts = ["pin-cal-hole-btn"];
  if (active) parts.push("is-active");
  if (audit.status === "drift") parts.push("is-drift");
  else if (audit.status === "missing") parts.push("is-missing");
  else parts.push("is-ok");
  return parts.join(" ");
}

export function AdminPinCalibrator({
  courseAnchor,
  holeIndex,
  onClose,
  onSave,
  onSelectHole,
  onUpdateRow,
  pending,
  rows,
}) {
  const [kind, setKind] = React.useState("target");
  const [focus, setFocus] = React.useState("hole");
  const [stepFt, setStepFt] = React.useState(5);
  const [gpsActive, setGpsActive] = React.useState(false);
  const [gpsSamples, setGpsSamples] = React.useState([]);
  const [gpsElapsedMs, setGpsElapsedMs] = React.useState(0);
  const [gpsError, setGpsError] = React.useState("");
  const gpsLockedRef = React.useRef(false);

  const safeIndex = Math.max(0, Math.min(rows.length - 1, holeIndex || 0));
  const row = rows[safeIndex] || { par: "3", tee: null, target: null, manualDistance: "" };
  const holeNumber = safeIndex + 1;
  const audit = holePinAudit(row);
  const activePoint = row[kind];
  const gpsSummary = React.useMemo(() => summarizeSurveySamples(gpsSamples), [gpsSamples]);

  React.useLayoutEffect(() => {
    gpsLockedRef.current = gpsSummary.locked;
  }, [gpsSummary.locked]);

  React.useEffect(() => {
    if (!gpsActive) return undefined;
    if (typeof navigator === "undefined" || !navigator.geolocation) return undefined;
    let active = true;
    const startedAt = Date.now();
    const addSample = (pos) => {
      if (!active) return;
      const lat = pos.coords && pos.coords.latitude;
      const lng = pos.coords && pos.coords.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const next = { lat, lng };
      if (Number.isFinite(pos.coords && pos.coords.accuracy)) next.accuracyM = pos.coords.accuracy;
      setGpsSamples((prev) => (prev.length >= 24 ? prev.slice(-23).concat([next]) : prev.concat([next])));
    };
    const onErr = () => {
      if (active) setGpsError("GPS unavailable. Allow location access or tap the satellite map.");
    };
    const watchId = navigator.geolocation.watchPosition(addSample, onErr, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 10000,
    });
    const poll = () => {
      if (!active || gpsLockedRef.current) return;
      try {
        navigator.geolocation.getCurrentPosition(addSample, () => {}, {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 5000,
        });
      } catch { /* watch remains active */ }
    };
    poll();
    const pollTimer = window.setInterval(() => {
      if (!active || Date.now() - startedAt >= GPS_MAX_MS || gpsLockedRef.current) {
        window.clearInterval(pollTimer);
        return;
      }
      poll();
    }, GPS_POLL_MS);
    const tickTimer = window.setInterval(() => {
      if (!active) return;
      const elapsed = Math.min(GPS_MAX_MS, Date.now() - startedAt);
      setGpsElapsedMs(elapsed);
      if (elapsed >= GPS_MAX_MS || gpsLockedRef.current) window.clearInterval(tickTimer);
    }, 250);
    return () => {
      active = false;
      window.clearInterval(pollTimer);
      window.clearInterval(tickTimer);
      try { navigator.geolocation.clearWatch(watchId); } catch { /* ignore */ }
    };
  }, [gpsActive]);

  function startGps() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsError("GPS unavailable in this browser.");
      return;
    }
    setGpsError("");
    setGpsSamples([]);
    setGpsElapsedMs(0);
    setGpsActive(true);
  }

  function stopGps() {
    setGpsActive(false);
  }

  function updatePinCoords(targetKind, coords) {
    if (!coords) return;
    const current = row[targetKind];
    const label = current?.label || defaultLabel(holeNumber, targetKind);
    onUpdateRow(safeIndex, {
      ...row,
      [targetKind]: { label, lat: round6(coords.lat), lng: round6(coords.lng) },
    });
  }

  function handleMapTap(point) {
    updatePinCoords(kind, point);
  }

  function applyGpsPin() {
    if (!gpsSummary.ready || gpsSummary.lat == null || gpsSummary.lng == null) return;
    updatePinCoords(kind, { lat: gpsSummary.lat, lng: gpsSummary.lng });
    setGpsActive(false);
  }

  function nudge(northFt, eastFt) {
    const moved = nudgeLatLng(activePoint, northFt, eastFt);
    if (moved) updatePinCoords(kind, moved);
  }

  function selectHole(nextIndex) {
    setGpsActive(false);
    setGpsSamples([]);
    setGpsError("");
    onSelectHole(nextIndex);
  }

  function toggleTag(tagId) {
    const current = sanitizeCaddieTags(row.caddieTags);
    const next = current.includes(tagId) ? current.filter((id) => id !== tagId) : current.concat([tagId]);
    onUpdateRow(safeIndex, { ...row, caddieTags: next });
  }

  function updateCaddieNote(value) {
    onUpdateRow(safeIndex, { ...row, caddieNote: value.slice(0, 280) });
  }

  const elevSummary = formatElevationSummary(row.elevationDeltaFt, audit.geoFt || audit.refFt);
  const activeTags = sanitizeCaddieTags(row.caddieTags);
  const mapHole = {
    hole: holeNumber,
    par: Number(row.par) || 3,
    distance_ft: audit.geoFt || audit.refFt || null,
    tee: row.tee,
    target: row.target,
  };
  const gpsAccFt = accuracyFeet(gpsSummary.accuracyM);
  const gpsDone = gpsElapsedMs >= GPS_MAX_MS || gpsSummary.locked;

  return h("section", { className: "pin-calibrator", "aria-label": `Pin calibrator for hole ${holeNumber}`, "data-pin-calibrator": "" }, [
    h("div", { className: "pin-cal-head", key: "head" }, [
      h("div", { className: "pin-cal-title", key: "title" }, [
        h("h5", { key: "h" }, `Pin calibrator - Hole ${holeNumber}`),
        h("span", { className: "pin-cal-metrics", key: "m" }, [
          audit.geoFt != null ? `Geo: ${audit.geoFt} ft` : "Geo: missing pin",
          audit.refFt != null ? ` · ${audit.refSource}: ${audit.refFt} ft` : "",
          elevSummary ? ` · ${elevSummary.shortText}${elevSummary.playsLikeText ? ` (${elevSummary.playsLikeText})` : ""}` : "",
          audit.driftFt != null ? h("span", { className: audit.status === "drift" ? "al-drift" : "pin-cal-delta", key: "d" }, ` ${audit.driftFt > 0 ? "+" : ""}${audit.driftFt} ft`) : null,
        ]),
      ]),
      h("div", { className: "pin-cal-nav", key: "nav" }, [
        h("button", { className: "admin-btn secondary", disabled: safeIndex <= 0, key: "prev", onClick: () => selectHole(safeIndex - 1), type: "button" }, "Prev"),
        h("button", { className: "admin-btn secondary", disabled: safeIndex >= rows.length - 1, key: "next", onClick: () => selectHole(safeIndex + 1), type: "button" }, "Next"),
        h("button", { className: "admin-btn secondary", key: "close", onClick: onClose, type: "button" }, "Close"),
      ]),
    ]),
    h("div", { className: "pin-cal-holes", key: "holes", role: "group", "aria-label": "Select hole to calibrate" },
      rows.map((candidate, index) => {
        const itemAudit = holePinAudit(candidate);
        return h("button", {
          "aria-pressed": index === safeIndex ? "true" : "false",
          className: holeButtonClass(itemAudit, index === safeIndex),
          key: candidate.key || index,
          onClick: () => selectHole(index),
          title: itemAudit.status === "drift"
            ? `Hole ${index + 1}: off by ${itemAudit.driftFt > 0 ? "+" : ""}${itemAudit.driftFt} ft`
            : (itemAudit.status === "missing" ? `Hole ${index + 1}: missing GPS pin` : `Hole ${index + 1}: mapped`),
          type: "button",
        }, String(index + 1));
      })),
    h("div", { className: "pin-cal-toolbar", key: "toolbar" }, [
      h("div", { className: "pin-cal-modes", key: "modes", role: "group", "aria-label": "Pin to place on map tap" }, [
        h("button", {
          "aria-pressed": kind === "target" ? "true" : "false",
          className: "admin-btn secondary" + (kind === "target" ? " is-active" : ""),
          key: "target",
          onClick: () => setKind("target"),
          type: "button",
        }, "Place basket"),
        h("button", {
          "aria-pressed": kind === "tee" ? "true" : "false",
          className: "admin-btn secondary" + (kind === "tee" ? " is-active" : ""),
          key: "tee",
          onClick: () => setKind("tee"),
          type: "button",
        }, "Place tee"),
      ]),
      h("button", {
        className: "admin-btn secondary",
        key: "gps",
        onClick: gpsActive ? stopGps : startGps,
        type: "button",
      }, gpsActive ? "Cancel GPS" : "Use my GPS (avg)"),
      h("button", {
        className: "admin-btn",
        disabled: pending,
        key: "save",
        onClick: onSave,
        type: "button",
      }, pending ? "Saving..." : "Save layout"),
    ]),
    gpsActive || gpsError ? h("div", { className: "pin-cal-gps", key: "gps-status", role: "status" }, [
      gpsError ? h("span", { className: "al-drift", key: "err" }, gpsError) : null,
      gpsActive ? h("span", { key: "msg" },
        gpsSummary.usableCount
          ? `Sampling ${gpsSummary.usableCount}/${SURVEY_TARGET_SAMPLES} · ±${gpsAccFt} ft${gpsDone ? " (ready)" : ""}`
          : "Waiting for ±49 ft or better GPS...") : null,
      gpsActive && gpsSummary.ready ? h("button", { className: "admin-btn", key: "apply", onClick: applyGpsPin, type: "button" }, `Apply GPS ${kind === "tee" ? "tee" : "basket"}`) : null,
    ]) : null,
    h("p", { className: "al-note", key: "hint" }, `Tap anywhere on the satellite map to move Hole ${holeNumber} ${kind === "tee" ? "tee pad" : "basket"}. Use Nudge below for fine adjustments.`),
    h("div", { className: "pin-cal-map", key: "map" },
      (audit.hasTee || audit.hasTarget || courseAnchor)
        ? h(HoleMap, {
          courseAnchor,
          disableHeatmap: true,
          focus,
          hole: mapHole,
          onFocus: (nextFocus) => setFocus((cur) => (cur === nextFocus ? "hole" : nextFocus)),
          onMapPoint: handleMapTap,
          size: { width: 640, height: 360 },
        })
        : h("div", { className: "al-note" }, "Add course lat/lng or enter one pin coordinate below to open the satellite map.")),
    h("div", { className: "pin-cal-nudge", key: "nudge" }, [
      h("div", { className: "pin-cal-nudge-steps", key: "steps", role: "group", "aria-label": "Nudge distance" }, [
        h("span", { className: "al-note", key: "lbl" }, "Nudge:"),
        ...NUDGE_STEPS.map((ft) => h("button", {
          "aria-pressed": stepFt === ft ? "true" : "false",
          className: "admin-btn secondary" + (stepFt === ft ? " is-active" : ""),
          key: ft,
          onClick: () => setStepFt(ft),
          type: "button",
        }, `${ft} ft`)),
      ]),
      h("div", { className: "pin-cal-nudge-btns", key: "dirs" }, [
        h("button", { className: "admin-btn secondary", disabled: !activePoint || activePoint.lat == null, key: "n", onClick: () => nudge(stepFt, 0), type: "button" }, "N"),
        h("button", { className: "admin-btn secondary", disabled: !activePoint || activePoint.lat == null, key: "s", onClick: () => nudge(-stepFt, 0), type: "button" }, "S"),
        h("button", { className: "admin-btn secondary", disabled: !activePoint || activePoint.lat == null, key: "w", onClick: () => nudge(0, -stepFt), type: "button" }, "W"),
        h("button", { className: "admin-btn secondary", disabled: !activePoint || activePoint.lat == null, key: "e", onClick: () => nudge(0, stepFt), type: "button" }, "E"),
      ]),
      h("span", { className: "al-note pin-cal-coords", key: "coords" },
        activePoint?.lat != null && activePoint?.lng != null
          ? `${kind === "tee" ? "Tee" : "Basket"}: ${round6(activePoint.lat)}, ${round6(activePoint.lng)}`
          : `${kind === "tee" ? "Tee" : "Basket"}: no GPS yet`),
    ]),
    h("div", { className: "pin-cal-caddie", key: "caddie" }, [
      h("label", { className: "al-h", htmlFor: `pinCalNote-${holeNumber}`, key: "title" }, "Caddie book and hole rules"),
      h("div", { className: "pin-cal-tags", key: "tags", role: "group", "aria-label": "Hole rules tags" },
        CADDIE_TAGS.map((tag) => h("button", {
          "aria-pressed": activeTags.includes(tag.id) ? "true" : "false",
          className: "pin-cal-tag-btn" + (activeTags.includes(tag.id) ? " is-active" : ""),
          key: tag.id,
          onClick: () => toggleTag(tag.id),
          type: "button",
        }, tag.label))),
      h("textarea", {
        className: "pin-cal-note",
        id: `pinCalNote-${holeNumber}`,
        key: "note",
        maxLength: 280,
        onChange: (event) => updateCaddieNote(event.target.value),
        placeholder: "e.g. Road and beyond OB. Mando left of pine; drop zone short left.",
        rows: 2,
        value: row.caddieNote || "",
      }),
    ]),
  ]);
}
