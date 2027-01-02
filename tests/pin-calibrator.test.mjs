import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  PIN_DRIFT_WARN_FT,
  holePinAudit,
  layoutPayload,
  layoutPinAuditSummary,
  nudgeLatLng,
  rowFromHole,
} from "../src/admin-app/layouts-model.js";

test("holePinAudit flags drift over 15 ft and missing GPS pins", () => {
  const tee = { label: "Tee 1", lat: 35.612, lng: -77.366 };
  const closePin = { label: "Pin 1", lat: 35.61282, lng: -77.366 }; // ~299 ft north
  const okRow = { tee, target: closePin, verified: { par: 3, distance_ft: 295 } };
  const driftedRow = { tee, target: closePin, manualDistance: "260" };
  const missingRow = { tee, target: null };

  const ok = holePinAudit(okRow);
  assert.equal(ok.status, "ok");
  assert.equal(ok.refSource, "tee sign");
  assert.ok(Math.abs(ok.driftFt) <= PIN_DRIFT_WARN_FT);

  const drifted = holePinAudit(driftedRow);
  assert.equal(drifted.status, "drift");
  assert.equal(drifted.refSource, "manual");
  assert.ok(drifted.driftFt > 15);

  const missing = holePinAudit(missingRow);
  assert.equal(missing.status, "missing");

  assert.deepEqual(layoutPinAuditSummary([okRow, driftedRow, missingRow]), {
    total: 3,
    mapped: 2,
    missing: 1,
    drifted: 1,
  });
});

test("nudgeLatLng moves a pin cleanly by exact feet with 6-decimal precision", () => {
  const moved = nudgeLatLng({ lat: 35.612, lng: -77.366 }, 15, -10);
  assert.ok(moved.lat > 35.612);
  assert.ok(moved.lng < -77.366);
  assert.equal(moved.lat, Number(moved.lat.toFixed(6)));
  assert.equal(moved.lng, Number(moved.lng.toFixed(6)));
  assert.equal(nudgeLatLng(null, 5, 5), null);
});

test("pin calibrator keeps clean React patterns and wires into layouts builder", () => {
  const calibrator = readFileSync("src/admin-app/pin-calibrator.js", "utf8");
  const builder = readFileSync("src/admin-app/layouts-builder.js", "utf8");
  const manager = readFileSync("src/admin-app/layouts-manager.js", "utf8");
  assert.match(calibrator, /export function AdminPinCalibrator/);
  assert.match(calibrator, /summarizeSurveySamples/);
  assert.match(calibrator, /HoleMap/);
  assert.match(builder, /AdminPinCalibrator/);
  assert.match(builder, /Calibrate pins on map/);
  assert.match(manager, /courseAnchor/);
  assert.doesNotMatch(calibrator, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|—/);
});

test("rowFromHole and layoutPayload preserve elevation and caddie book fields", () => {
  const row = rowFromHole({
    hole: 1,
    par: 3,
    tee: { label: "T1", lat: 35.61, lng: -77.36 },
    target: { label: "P1", lat: 35.6108, lng: -77.36 },
    tee_elevation_m: 10,
    target_elevation_m: 15,
    elevation_delta_ft: 16,
    plays_like_ft: 315,
    caddie_tags: ["ob", "mando", "bogus"],
    caddie_note: "  Keep it left of the creek.  ",
  });
  assert.deepEqual(row.caddieTags, ["ob", "mando"]);
  assert.equal(row.caddieNote, "Keep it left of the creek.");
  assert.equal(row.elevationDeltaFt, 16);
  const payload = layoutPayload([row]);
  assert.deepEqual(payload[0].caddie_tags, ["ob", "mando"]);
  assert.equal(payload[0].caddie_note, "Keep it left of the creek.");
  assert.equal(payload[0].tee_elevation_m, 10);
  assert.equal(payload[0].target_elevation_m, 15);
  assert.equal(payload[0].elevation_delta_ft, 16);
});
