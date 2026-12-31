import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  capForDivision,
  divisionSpotsLeft,
  parseDivisionCaps,
} from "../src/members-app/registration-utils.js";
import {
  computeDivisionPayout,
  formatPayoutText,
  payoutRowsToCsv,
  pdgaPayoutSpots,
} from "../src/admin-app/payout-calculator.js";

test("parseDivisionCaps, capForDivision, and divisionSpotsLeft handle valid, case-insensitive, and unsafe inputs", () => {
  assert.deepEqual(
    parseDivisionCaps('{"MPO":18,"MA3":36,"bad":0,"neg":-2,"float":4.5,"__proto__":10,"huge":999}'),
    { MPO: 18, MA3: 36 },
  );
  assert.deepEqual(parseDivisionCaps("invalid"), {});
  assert.deepEqual(parseDivisionCaps([1, 2]), {});

  const event = {
    division_caps: JSON.stringify({ MPO: 2, MA3: 4 }),
    field: [{ division: "MPO" }, { division: "mpo" }, { division: "MA3" }],
  };
  assert.equal(capForDivision(event, "MPO"), 2);
  assert.equal(capForDivision(event, "mpo"), 2);
  assert.equal(capForDivision(event, "FA1"), null);
  assert.equal(divisionSpotsLeft(event, "MPO"), 0);
  assert.equal(divisionSpotsLeft(event, "MA3"), 3);
  assert.equal(divisionSpotsLeft(event, "FA1"), null);
  assert.equal(divisionSpotsLeft({ division_caps: { MPO: 5 }, divisionCounts: { MPO: 2 } }, "MPO"), 3);
});

test("payout calculator preserves exact net pot cents and formats text + formula-safe CSV", () => {
  assert.equal(pdgaPayoutSpots(0, 40), 0);
  assert.equal(pdgaPayoutSpots(1, 40), 1);
  assert.equal(pdgaPayoutSpots(10, 40), 4);
  assert.equal(pdgaPayoutSpots(10, 45), 5);

  const exact = computeDivisionPayout({
    division: "MPO",
    count: 7,
    entryFeeCents: 3500,
    perPlayerDeductionCents: 300,
    addedCashCents: 1000,
    payoutPercent: 40,
    roundWholeDollars: false,
  });
  assert.equal(exact.grossCents, 24500);
  assert.equal(exact.deductionsCents, 2100);
  assert.equal(exact.netPotCents, 23400);
  assert.equal(exact.spots, 3);
  assert.equal(exact.places.reduce((sum, p) => sum + p.cents, 0), exact.netPotCents);
  assert.ok(exact.places[0].cents > exact.places[1].cents && exact.places[1].cents > exact.places[2].cents);

  const whole = computeDivisionPayout({
    division: "MA40",
    count: 9,
    entryFeeCents: 2500,
    perPlayerDeductionCents: 200,
    addedCashCents: 50,
    payoutPercent: 45,
    roundWholeDollars: true,
  });
  assert.equal(whole.places.reduce((sum, p) => sum + p.cents, 0), whole.netPotCents);
  // 2nd..nth places are exact whole dollars; remainder folds into 1st place.
  for (const place of whole.places.slice(1)) {
    assert.equal(place.cents % 100, 0);
  }

  const text = formatPayoutText([exact], "Hangover Classic", { paidOnly: true, perPlayerDeductionCents: 300, payoutPercent: 40 });
  assert.match(text, /Hangover Classic/);
  assert.match(text, /MPO \(7 @ \$35, pot \$234\.00\)/);

  const csv = payoutRowsToCsv([exact], "=HYPERLINK(\"bad\")");
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /MPO/);
});

test("payout calculator and division cap controls contain no unsafe DOM or forbidden glyphs", () => {
  for (const file of [
    "src/admin-app/payout-calculator.js",
    "src/admin-app/payout-calculator-panel.js",
    "src/admin-app/registration-controls.js",
    "src/admin-app/registration-panel.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, `${file} invariant failed`);
  }
  const css = readFileSync("admin-polish.css", "utf8");
  assert.doesNotMatch(css.slice(css.indexOf(".admin-division-fee-inputs")), /#[0-9a-fA-F]{3,8}\b/, "new payout CSS must use tokens only");
});
