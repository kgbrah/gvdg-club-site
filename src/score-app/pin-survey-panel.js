import React from "react";

import {
  SURVEY_TARGET_SAMPLES,
  accuracyFeet,
  summarizeSurveySamples,
} from "../shared/gps-filter.js";

const h = React.createElement;
const SURVEY_MAX_MS = 8000;
const SURVEY_POLL_MS = 1200;

function seedFromShotFix(getShotFix) {
  const current = typeof getShotFix === "function" ? getShotFix() : null;
  if (!current || !Number.isFinite(current.lat) || !Number.isFinite(current.lng)) return [];
  const age = Number.isSafeInteger(current.observedAt) ? Date.now() - current.observedAt : 0;
  if (age > 5000) return [];
  return [{
    lat: current.lat,
    lng: current.lng,
    ...(Number.isFinite(current.accuracyM) ? { accuracyM: current.accuracyM } : {}),
    ...(Number.isSafeInteger(current.observedAt) ? { observedAt: current.observedAt } : {}),
  }];
}

function sameSample(a, b) {
  if (!a || !b) return false;
  if (a.observedAt != null && b.observedAt != null && a.observedAt === b.observedAt) {
    return Math.abs(a.lat - b.lat) < 1e-8 && Math.abs(a.lng - b.lng) < 1e-8;
  }
  return false;
}

export function PinSurveyPanel({
  enableGps,
  getShotFix,
  holeNumber,
  kind,
  onBack,
  onSave,
  subscribeFixes,
}) {
  const [attempt, setAttempt] = React.useState(0);
  const [samples, setSamples] = React.useState(() => seedFromShotFix(getShotFix));
  const [elapsedMs, setElapsedMs] = React.useState(0);
  const isTee = kind === "tee";
  const noun = isTee ? "tee pad" : "basket";
  const shortNoun = isTee ? "tee" : "basket";

  const summary = React.useMemo(() => summarizeSurveySamples(samples), [samples]);
  const lockedRef = React.useRef(false);
  React.useLayoutEffect(() => {
    lockedRef.current = summary.locked;
  }, [summary.locked]);

  React.useEffect(() => {
    const startedAt = Date.now();
    let active = true;
    const addSample = (raw) => {
      if (!active || !raw || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lng)) return;
      const entry = {
        lat: raw.lat,
        lng: raw.lng,
        ...(Number.isFinite(raw.accuracyM) ? { accuracyM: raw.accuracyM } : {}),
        ...(Number.isSafeInteger(raw.observedAt) ? { observedAt: raw.observedAt } : {}),
      };
      setSamples((prev) => {
        if (prev.length && sameSample(prev[prev.length - 1], entry)) return prev;
        return prev.length >= 24 ? prev.slice(-23).concat([entry]) : prev.concat([entry]);
      });
    };

    const unsub = typeof subscribeFixes === "function" ? subscribeFixes(addSample) : () => {};
    if (!getShotFix?.() && typeof enableGps === "function") enableGps();

    const pollOnce = () => {
      if (!active || lockedRef.current) return;
      if (typeof navigator === "undefined" || !navigator.geolocation) return;
      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const lat = pos.coords && pos.coords.latitude;
            const lng = pos.coords && pos.coords.longitude;
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            addSample({
              lat,
              lng,
              ...(Number.isFinite(pos.coords && pos.coords.accuracy) ? { accuracyM: pos.coords.accuracy } : {}),
              ...(Number.isSafeInteger(pos.timestamp) ? { observedAt: pos.timestamp } : {}),
            });
          },
          () => {},
          { enableHighAccuracy: true, maximumAge: 0, timeout: 5000 },
        );
      } catch { /* live watch fallback */ }
    };

    pollOnce();
    const pollTimer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      if (!active || elapsed >= SURVEY_MAX_MS || lockedRef.current) {
        window.clearInterval(pollTimer);
        return;
      }
      pollOnce();
    }, SURVEY_POLL_MS);

    const tickTimer = window.setInterval(() => {
      if (!active) return;
      const elapsed = Math.min(SURVEY_MAX_MS, Date.now() - startedAt);
      setElapsedMs(elapsed);
      if (elapsed >= SURVEY_MAX_MS || lockedRef.current) {
        window.clearInterval(tickTimer);
      }
    }, 250);

    return () => {
      active = false;
      unsub();
      window.clearInterval(pollTimer);
      window.clearInterval(tickTimer);
    };
  }, [attempt, enableGps, getShotFix, subscribeFixes]);

  function restart() {
    setSamples(seedFromShotFix(getShotFix));
    setElapsedMs(0);
    setAttempt((n) => n + 1);
  }

  function save() {
    if (!summary.ready || summary.lat == null || summary.lng == null) return;
    onSave?.({
      lat: summary.lat,
      lng: summary.lng,
      accuracyM: summary.accuracyM,
      samples: summary.usableCount,
    });
  }

  const accFt = accuracyFeet(summary.accuracyM);
  const spreadFt = accuracyFeet(summary.spreadM);
  const sampleProgress = Math.min(100, Math.round((summary.usableCount / SURVEY_TARGET_SAMPLES) * 100));
  const timeProgress = Math.min(100, Math.round((elapsedMs / SURVEY_MAX_MS) * 100));
  const pct = summary.locked ? 100 : Math.max(sampleProgress, timeProgress);
  const done = elapsedMs >= SURVEY_MAX_MS || summary.locked;

  let statusText = "Sampling GPS readings…";
  let statusClass = "pin-survey-status";
  if (summary.locked) {
    statusText = `Locked (±${accFt} ft) — ready to save`;
    statusClass += " is-locked";
  } else if (!summary.usableCount && done) {
    statusText = "No sharp GPS fixes yet — step into clearer sky and tap Restart";
    statusClass += " is-weak";
  } else if (!summary.usableCount) {
    statusText = "Waiting for ±49 ft or better GPS…";
    statusClass += " is-weak";
  } else if (done) {
    statusText = `Averaged ${summary.usableCount} fix${summary.usableCount === 1 ? "" : "es"} (±${accFt} ft) — ready to save`;
  }

  const saveLabel = summary.locked && accFt != null
    ? `Save locked ${shortNoun} (±${accFt} ft)`
    : (summary.ready && accFt != null ? `Save ${shortNoun} (±${accFt} ft)` : `Save ${shortNoun}`);

  return h("div", { className: "pin-survey-panel", "data-pin-survey": kind }, [
    h("p", { className: "pin-survey-copy", key: "copy" },
      `Stand right at the Hole ${holeNumber} ${noun} and hold steady for a few seconds while we average readings.`),
    h("dl", { className: "pin-survey-metrics", key: "metrics" }, [
      h("div", { key: "samples" }, [
        h("dt", { key: "dt" }, "Samples"),
        h("dd", { key: "dd" }, `${summary.usableCount} / ${SURVEY_TARGET_SAMPLES}`),
      ]),
      h("div", { key: "acc" }, [
        h("dt", { key: "dt" }, "Accuracy"),
        h("dd", { key: "dd" }, accFt != null ? `±${accFt} ft` : "Searching…"),
      ]),
      summary.usableCount >= 2 && spreadFt != null ? h("div", { key: "spread" }, [
        h("dt", { key: "dt" }, "Spread"),
        h("dd", { key: "dd" }, `${spreadFt} ft`),
      ]) : null,
    ]),
    h("div", { className: "pin-survey-bar", key: "bar", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct },
      h("div", { className: "pin-survey-fill" + (summary.locked ? " is-locked" : ""), style: { width: `${pct}%` } })),
    h("p", { className: statusClass, key: "status", role: "status" }, statusText),
    h("div", { className: "pin-survey-actions", key: "actions" }, [
      h("button", { className: "btn primary", disabled: !summary.ready, key: "save", type: "button", onClick: save }, saveLabel),
      h("button", { className: "btn secondary", key: "restart", type: "button", onClick: restart }, "Restart"),
      h("button", { className: "btn secondary", key: "back", type: "button", onClick: onBack }, "Back to round tools"),
    ]),
  ]);
}
