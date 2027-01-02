import assert from "node:assert/strict";
import test from "node:test";

import {
  computeElevationDeltaFt,
  computePlaysLikeFt,
  formatElevationSummary,
} from "../src/shared/hole-elevation.js";

test("computeElevationDeltaFt converts tee and basket meters to rounded feet", () => {
  assert.equal(computeElevationDeltaFt(10, 16), 20);
  assert.equal(computeElevationDeltaFt(16, 10), -20);
  assert.equal(computeElevationDeltaFt(null, 10), null);
});

test("computePlaysLikeFt hides flat holes (< 4 ft) and weights uphill steeper than downhill", () => {
  assert.equal(computePlaysLikeFt(300, 3), null);
  assert.equal(computePlaysLikeFt(300, -3), null);
  assert.equal(computePlaysLikeFt(300, 20), 330);
  assert.equal(computePlaysLikeFt(300, -20), 280);
  assert.equal(computePlaysLikeFt(null, 20), null);
  assert.equal(computePlaysLikeFt(100, -90), 50);
});

test("formatElevationSummary produces clean display copy for uphill and downhill holes", () => {
  assert.equal(formatElevationSummary(2, 280), null);
  assert.deepEqual(formatElevationSummary(16, 300), {
    deltaFt: 16,
    direction: "up",
    playsLikeFt: 324,
    shortText: "+16 ft up",
    playsLikeText: "plays ~324 ft",
  });
  assert.deepEqual(formatElevationSummary(-12, 300), {
    deltaFt: -12,
    direction: "down",
    playsLikeFt: 288,
    shortText: "-12 ft down",
    playsLikeText: "plays ~288 ft",
  });
});
