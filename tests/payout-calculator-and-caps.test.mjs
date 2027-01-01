import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  capForDivision,
  divisionSpotsLeft,
  parseDivisionCaps,
} from "../src/members-app/registration-utils.js";
import {
  collectPendingPayouts,
  computeDivisionPayout,
  eligiblePayoutMembers,
  formatPayoutText,
  indexSentPayouts,
  payoutPlaceIdempotencyKey,
  payoutRowsToCsv,
  pdgaPayoutSpots,
  suggestPayoutWinners,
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

test("payout store credit helpers generate deterministic keys, filter club members, and index sent payouts", () => {
  assert.equal(payoutPlaceIdempotencyKey(42, "MPO", 1), "payout:42:mpo:place-1");
  assert.equal(payoutPlaceIdempotencyKey(42, "Rec / MA3", 2), "payout:42:rec-ma3:place-2");

  const members = eligiblePayoutMembers([
    { member_id: "m_zoe", name: "Zoe Park", division: "MPO", waitlisted: 0 },
    { member_id: "m_alex", name: "Alex Kim", division: "mpo", waitlisted: 0 },
    { member_id: "m_alex", name: "Alex Kim", division: "MPO", waitlisted: 0 },
    { member_id: "g_guest1", name: "Guest One", division: "MPO", waitlisted: 0 },
    { member_id: "m_wait", name: "Wait Player", division: "MPO", waitlisted: 1 },
    { member_id: "m_other", name: "Other Div", division: "MA3", waitlisted: 0 },
  ], "MPO");
  assert.deepEqual(members, [
    { memberId: "m_alex", name: "Alex Kim" },
    { memberId: "m_zoe", name: "Zoe Park" },
  ]);

  const sent = indexSentPayouts([
    { idempotency_key: "event_payout:42:payout:42:mpo:place-1", member_id: "m_alex", member_name: "Alex Kim", amount_cents: 4500 },
    { idempotency_key: "event_payout:99:payout:99:mpo:place-1", member_id: "m_other", member_name: "Other", amount_cents: 1000 },
    { idempotency_key: null, member_id: "m_zoe", member_name: "Zoe Park", amount_cents: 500 },
  ], 42);
  assert.equal(sent.size, 1);
  assert.deepEqual(sent.get("payout:42:mpo:place-1"), {
    memberId: "m_alex",
    memberName: "Alex Kim",
    amountCents: 4500,
  });
});

test("suggestPayoutWinners maps ordered event results strictly to eligible division club members", () => {
  const { winners, matchedCount } = suggestPayoutWinners({
    eventId: 42,
    rows: [
      { division: "MPO", places: [{ place: 1 }, { place: 2 }] },
      { division: "MA3", places: [{ place: 1 }] },
    ],
    registrations: [
      { member_id: "m_alice", name: "Alice Kim", division: "MPO", waitlisted: 0 },
      { member_id: "m_bob", name: "Bob Ray", division: "MPO", waitlisted: 0 },
      { member_id: "g_guest", name: "Guest Player", division: "MPO", waitlisted: 0 },
      { member_id: "m_cara", name: "Cara Lee", division: "MA3", waitlisted: 0 },
    ],
    results: [
      { place: 1, member_id: "m_alice", name: "Alice Kim", total: 48 },
      { place: 2, member_id: "g_guest", name: "Guest Player", total: 49 },
      { place: 3, member_id: "m_alice", name: "Alice Kim", total: 50 },
      { place: 4, member_id: null, name: "  bob ray ", division: "mpo", total: 51 },
      { place: 5, member_id: "m_cara", name: "Cara Lee", total: 55 },
    ],
  });
  assert.equal(matchedCount, 3);
  assert.deepEqual(winners, {
    "payout:42:mpo:place-1": "m_alice",
    "payout:42:mpo:place-2": "m_bob",
    "payout:42:ma3:place-1": "m_cara",
  });
});

test("collectPendingPayouts gathers only unsent, positive, eligible division/place payouts", () => {
  const sentMap = new Map([["payout:42:mpo:place-1", { memberId: "m_alice", memberName: "Alice", amountCents: 4500 }]]);
  const localSent = { "payout:42:ma3:place-1": { memberName: "Cara", amountCents: 2000 } };
  const winners = {
    "payout:42:mpo:place-1": "m_alice",
    "payout:42:mpo:place-2": "m_bob",
    "payout:42:mpo:place-3": "g_guest",
    "payout:42:ma3:place-1": "m_cara",
    "payout:42:ma3:place-2": "m_dan",
  };
  const batch = collectPendingPayouts({
    eventId: 42,
    rows: [
      { division: "MPO", places: [{ place: 1, cents: 4500 }, { place: 2, cents: 2500 }, { place: 3, cents: 1500 }] },
      { division: "MA3", places: [{ place: 1, cents: 2000 }, { place: 2, cents: 1000 }] },
    ],
    registrations: [
      { member_id: "m_alice", name: "Alice", division: "MPO", waitlisted: 0 },
      { member_id: "m_bob", name: "Bob", division: "MPO", waitlisted: 0 },
      { member_id: "g_guest", name: "Guest", division: "MPO", waitlisted: 0 },
      { member_id: "m_cara", name: "Cara", division: "MA3", waitlisted: 0 },
      { member_id: "m_dan", name: "Dan", division: "MA3", waitlisted: 0 },
    ],
    sentMap,
    localSent,
    getWinnerId: (key) => winners[key] || "",
  });
  assert.equal(batch.totalCents, 3500);
  assert.deepEqual(batch.items.map((i) => i.idemKey), ["payout:42:mpo:place-2", "payout:42:ma3:place-2"]);
});

test("payout calculator and division cap controls contain no unsafe DOM or forbidden glyphs", () => {
  for (const file of [
    "src/admin-app/payout-calculator.js",
    "src/admin-app/payout-calculator-panel.js",
    "src/admin-app/event-wrapup-card.js",
    "src/admin-app/registration-controls.js",
    "src/admin-app/registration-panel.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, `${file} invariant failed`);
  }
  const css = readFileSync("admin-polish.css", "utf8");
  assert.doesNotMatch(css.slice(css.indexOf(".admin-division-fee-inputs")), /#[0-9a-fA-F]{3,8}\b/, "new payout CSS must use tokens only");
});
