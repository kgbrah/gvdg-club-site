import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { DIVISION_GROUPS } from "../src/shared/pdga-divisions.js";
import {
  clientOwed,
  entryFeeForDivision,
  formatEntryFeeLabel,
  formatEntryFeeSummary,
  hasScaledEntryFees,
  parseDivisionEntryFees,
  pickUnpaidJobs,
} from "../src/members-app/registration-utils.js";

test("parseDivisionEntryFees safely parses valid maps and rejects unsafe or invalid entries", () => {
  assert.deepEqual(parseDivisionEntryFees('{"MPO":6000,"MA3":3500,"MJ18":0,"bad":-5,"__proto__":100,"float":12.5}'), {
    MPO: 6000,
    MA3: 3500,
    MJ18: 0,
  });
  assert.deepEqual(parseDivisionEntryFees("not-json"), {});
  assert.deepEqual(parseDivisionEntryFees([1, 2, 3]), {});
});

test("scaled entry fees resolve per division with $0 override and default fallback", () => {
  const event = {
    id: 42,
    entry_fee_cents: 4000,
    ctp_fee_cents: 500,
    ace_fee_cents: 500,
    divisions: JSON.stringify(["MPO", "MA2", "MA3", "MJ18"]),
    division_entry_fees: JSON.stringify({ MPO: 6000, MA3: 3500, MJ18: 0 }),
  };

  assert.equal(hasScaledEntryFees(event), true);
  assert.equal(entryFeeForDivision(event, "MPO"), 6000);
  assert.equal(entryFeeForDivision(event, "mpo"), 6000);
  assert.equal(entryFeeForDivision(event, "MA2"), 4000); // inherits default
  assert.equal(entryFeeForDivision(event, "MA3"), 3500);
  assert.equal(entryFeeForDivision(event, "MJ18"), 0); // explicit $0 overrides default
  assert.equal(clientOwed(event, { ctp: true, ace: true }, "MPO"), 7000);
  assert.equal(clientOwed(event, { ctp: true }, "MJ18"), 500);
  assert.equal(clientOwed(event, {}, "MJ18"), 0);
  assert.equal(formatEntryFeeLabel(event), "Free–$60");
  assert.equal(formatEntryFeeSummary(event), "Free–$60 entry");

  const unpaid = pickUnpaidJobs(
    [event],
    [
      { event_id: 42, event_status: "scheduled", division: "MPO", addons: "{}", paid_entry: 0 },
      { event_id: 42, event_status: "scheduled", division: "MJ18", addons: "{}", paid_entry: 0 },
    ],
  );
  assert.equal(unpaid.length, 1);
  assert.equal(unpaid[0].owed, 6000);

  const flat = {
    entry_fee_cents: 2500,
    divisions: ["MA1", "MA2"],
    division_entry_fees: { MA1: 2500, MA2: 2500 },
  };
  assert.equal(hasScaledEntryFees(flat), false);
  assert.equal(formatEntryFeeSummary(flat), "$25 entry");
});

test("admin division dropdown catalog and controls wiring are clean", () => {
  const codes = DIVISION_GROUPS.flatMap((group) => group.options.map(([code]) => code));
  for (const expected of ["MPO", "FPO", "MA1", "MA2", "MA3", "MA4", "FA1", "MJ18", "Open", "Doubles"]) {
    assert.ok(codes.includes(expected), `expected ${expected} in DIVISION_GROUPS`);
  }

  const controls = readFileSync("src/admin-app/registration-controls.js", "utf8");
  assert.match(controls, /DIVISION_GROUPS/);
  assert.match(controls, /DivisionListEditor/);
  assert.match(controls, /division_entry_fees/);
  assert.match(controls, /Entry fee by division/);
  assert.match(controls, /Custom division…/);
  assert.doesNotMatch(controls, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/);
});
