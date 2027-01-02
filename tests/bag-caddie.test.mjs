import assert from "node:assert/strict";
import test from "node:test";

import {
  discFlightNumbers,
  recommendBagDiscs,
  relativeWindForShot,
} from "../src/shared/bag-caddie.js";

test("discFlightNumbers matches catalog molds and falls back to notes keywords", () => {
  assert.deepEqual(discFlightNumbers({ model: "TeeBird3" }), [8, 4, 0, 2]);
  assert.deepEqual(discFlightNumbers({ model: "Buzzz" }), [5, 4, -1, 1]);
  assert.deepEqual(discFlightNumbers({ model: "CustomMold", notes: "overstable wind driver" }), [11, 5, 0, 3]);
});

test("relativeWindForShot classifies headwind, tailwind, crosswind, and calm", () => {
  const south = { lat: 35.600, lng: -77.370 };
  const north = { lat: 35.601, lng: -77.370 };
  assert.equal(relativeWindForShot({ from: south, to: north, windFromDeg: 0, windSpeedMph: 10 }).kind, "headwind");
  assert.equal(relativeWindForShot({ from: south, to: north, windFromDeg: 180, windSpeedMph: 10 }).kind, "tailwind");
  assert.equal(relativeWindForShot({ from: south, to: north, windFromDeg: 90, windSpeedMph: 10 }).kind, "crosswind");
  assert.equal(relativeWindForShot({ from: south, to: north, windFromDeg: 90, windSpeedMph: 1 }).kind, "calm");
});

test("recommendBagDiscs favors stability in headwinds and uses personal throw averages", () => {
  const discs = [
    { id: "d1", record: { brand: "Innova", model: "Mamba", plastic: "Star", inBag: true, archived: false } },
    { id: "d2", record: { brand: "Innova", model: "Thunderbird", plastic: "Champion", inBag: true, archived: false } },
    { id: "d3", record: { brand: "Discraft", model: "Buzzz", plastic: "ESP", inBag: true, archived: false } },
    { id: "d4", record: { brand: "Innova", model: "Aviar", plastic: "DX", inBag: false, archived: false } },
  ];
  const headwind = { headwindMph: 12, crosswindMph: 0, speedMph: 12, kind: "headwind", label: "12 mph headwind" };
  const rec = recommendBagDiscs({ discs, distanceFt: 320, elevationDeltaFt: 10, wind: headwind, limit: 3 });
  assert.equal(rec.picks.length, 3);
  assert.equal(rec.picks[0].model, "Thunderbird");
  assert.ok(rec.effectiveFt > 350);
  assert.ok(!rec.picks.some((p) => p.model === "Aviar"), "excludes discs not in bag");

  const withPersonal = recommendBagDiscs({
    discs,
    throwGroups: [{ discId: "d3", throws: 12, averageMeters: 92, farthestMeters: 100 }], // ~302 ft
    distanceFt: 300,
    limit: 3,
  });
  assert.equal(withPersonal.picks[0].model, "Buzzz");
  assert.equal(withPersonal.picks[0].personalAvgFt, 302);
});
