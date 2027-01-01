import assert from "node:assert/strict";
import test from "node:test";

import {
  accuracyFeet,
  gpsAccuracyLabel,
  stepGpsFilter,
  summarizeSurveySamples,
} from "../src/shared/gps-filter.js";

function northOf(base, meters) {
  return {
    lat: base.lat + (meters / 6371000) * (180 / Math.PI),
    lng: base.lng,
  };
}

const ORIGIN = { lat: 35.612, lng: -77.366 };

test("stepGpsFilter emits small movements without the legacy ~30 ft deadband freeze", () => {
  const t0 = 1_780_000_000_000;
  const first = stepGpsFilter(null, { ...ORIGIN, accuracyM: 4, observedAt: t0 }, t0);
  assert.equal(first.accepted, true);
  assert.equal(first.emit, true);

  // Move 3 m (~10 ft) north over 3 seconds — well inside the old 0.00008 deg (~29 ft) box.
  const moved = northOf(ORIGIN, 3);
  const second = stepGpsFilter(first.state, { ...moved, accuracyM: 4, observedAt: t0 + 3000 }, t0 + 3000);
  assert.equal(second.accepted, true);
  assert.equal(second.emit, true);
  assert.ok(second.fix.lat > ORIGIN.lat, "filtered fix moves north immediately");
});

test("stepGpsFilter rejects coarse canopy bounces when a sharp recent fix exists", () => {
  const t0 = 1_780_000_000_000;
  const sharp = stepGpsFilter(null, { ...ORIGIN, accuracyM: 4, observedAt: t0 }, t0);
  const bounced = northOf(ORIGIN, 22);
  const rejected = stepGpsFilter(sharp.state, { ...bounced, accuracyM: 40, observedAt: t0 + 2000 }, t0 + 2000);
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.emit, false);
  assert.equal(rejected.fix.lat, ORIGIN.lat);
});

test("stepGpsFilter rejects one-tick teleport spikes but accepts two confirming fixes", () => {
  const t0 = 1_780_000_000_000;
  const base = stepGpsFilter(null, { ...ORIGIN, accuracyM: 5, observedAt: t0 }, t0);
  const jump = northOf(ORIGIN, 60);
  const firstJump = stepGpsFilter(base.state, { ...jump, accuracyM: 6, observedAt: t0 + 1000 }, t0 + 1000);
  assert.equal(firstJump.accepted, false);
  assert.equal(firstJump.fix.lat, ORIGIN.lat);

  const confirmJump = northOf(jump, 2);
  const secondJump = stepGpsFilter(firstJump.state, { ...confirmJump, accuracyM: 6, observedAt: t0 + 2000 }, t0 + 2000);
  assert.equal(secondJump.accepted, true);
  assert.equal(secondJump.emit, true);
  assert.ok(Math.abs(secondJump.fix.lat - confirmJump.lat) < 1e-6);
});

test("stepGpsFilter smooths stationary jitter and tracks walking snaps rapidly", () => {
  const t0 = 1_780_000_000_000;
  let state = stepGpsFilter(null, { ...ORIGIN, accuracyM: 6, observedAt: t0 }, t0).state;
  const jitter = northOf(ORIGIN, 2);
  const smoothed = stepGpsFilter(state, { ...jitter, accuracyM: 6, observedAt: t0 + 1000 }, t0 + 1000);
  assert.equal(smoothed.accepted, true);
  assert.ok(smoothed.fix.lat > ORIGIN.lat && smoothed.fix.lat < jitter.lat, "stationary fix blends instead of jumping");
  assert.ok(smoothed.fix.accuracyM <= 6, "stationary fusion tightens reported accuracy");

  // Walk 12 m north over 4 s -> should snap with high responsiveness (alpha = 0.85)
  const walked = northOf(ORIGIN, 12);
  const walking = stepGpsFilter(smoothed.state, { ...walked, accuracyM: 5, observedAt: t0 + 5000 }, t0 + 5000);
  assert.equal(walking.accepted, true);
  assert.ok(Math.abs(walking.fix.lat - walked.lat) < Math.abs(jitter.lat - ORIGIN.lat), "walking update tracks closely");
});

test("stepGpsFilter resets after staleness window (> 20s)", () => {
  const t0 = 1_780_000_000_000;
  const first = stepGpsFilter(null, { ...ORIGIN, accuracyM: 4, observedAt: t0 }, t0);
  const newSpot = northOf(ORIGIN, 45);
  const afterPause = stepGpsFilter(first.state, { ...newSpot, accuracyM: 30, observedAt: t0 + 25_000 }, t0 + 25_000);
  assert.equal(afterPause.accepted, true);
  assert.equal(afterPause.emit, true);
  assert.equal(afterPause.fix.lat, newSpot.lat);
});

test("accuracyFeet and gpsAccuracyLabel classify normal, fair, and weak fixes", () => {
  assert.equal(accuracyFeet(10), 33);
  assert.equal(accuracyFeet(null), null);
  assert.deepEqual(gpsAccuracyLabel(4), { ft: 13, weak: false, fair: false, label: "±13 ft" });
  assert.deepEqual(gpsAccuracyLabel(15), { ft: 49, weak: false, fair: true, label: "±49 ft" });
  assert.deepEqual(gpsAccuracyLabel(30), { ft: 98, weak: true, fair: false, label: "Weak GPS ±98 ft" });
});

test("summarizeSurveySamples filters poor fixes, drops outliers, weights by precision, and keeps 6 decimals", () => {
  const bad = { ...northOf(ORIGIN, 40), accuracyM: 25 };
  const outlier = { ...northOf(ORIGIN, 18), accuracyM: 8 };
  const sharp = { lat: 35.612002, lng: -77.366003, accuracyM: 2.5 };
  const sharp2 = { lat: 35.612003, lng: -77.366002, accuracyM: 2.5 };
  const sharp3 = { lat: 35.612001, lng: -77.366001, accuracyM: 2.5 };
  const sharp4 = { lat: 35.612002, lng: -77.366002, accuracyM: 2.5 };
  const sharp5 = { lat: 35.612004, lng: -77.366003, accuracyM: 2.5 };

  const onlyBad = summarizeSurveySamples([bad]);
  assert.equal(onlyBad.ready, false);
  assert.equal(onlyBad.usableCount, 0);

  const result = summarizeSurveySamples([bad, outlier, sharp, sharp2, sharp3, sharp4, sharp5]);
  assert.equal(result.ready, true);
  assert.equal(result.locked, true);
  assert.equal(result.quality, "locked");
  assert.equal(result.usableCount, 5);
  assert.ok(Math.abs(result.lat - 35.612002) < 0.000005, "centroid pulls strongly to 2.5m fixes");
  assert.equal(result.lat, Number(result.lat.toFixed(6)));
  assert.equal(result.lng, Number(result.lng.toFixed(6)));

  const weighted = summarizeSurveySamples([
    { lat: 35.612000, lng: -77.366000, accuracyM: 2.5 },
    { lat: 35.612050, lng: -77.366050, accuracyM: 14 },
  ]);
  assert.equal(weighted.ready, true);
  assert.ok(weighted.lat < 35.612005, "inverse-variance weight favors sharp fix over 14m fix");
  assert.equal(weighted.locked, false, "wide spread across 2 samples must not lock");
});
