import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { encodeQrMatrix, eventCheckinUrl, qrFormatBits, qrSvgData } from "../src/shared/qr-svg.js";
import { rosterToCsv, sentPayoutsToCsv, slugifyFilename } from "../src/admin-app/event-exports.js";

function verifyFinder(modules, r0, c0) {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      const onRing = r === 0 || r === 6 || c === 0 || c === 6;
      const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const expected = onRing || inCore ? 1 : 0;
      assert.equal(modules[r0 + r][c0 + c], expected, `finder mismatch at (${r0 + r},${c0 + c})`);
    }
  }
}

test("qrFormatBits satisfies ISO/IEC 18004 BCH(15,5) EC-M parity check for all 8 masks", () => {
  for (let mask = 0; mask < 8; mask++) {
    const bits = qrFormatBits(mask);
    const raw = bits ^ 0x5412;
    assert.equal((raw >>> 13) & 0b11, 0b00, "EC level M indicator must be 00");
    assert.equal((raw >>> 10) & 0b111, mask, "mask bits must match");
    let rem = raw;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
    }
    assert.equal(rem, 0, "BCH remainder must be 0");
  }
});

test("encodeQrMatrix and qrSvgData produce valid V1-M and V4-M matrices with finders, timing, alignment, and dark module", () => {
  const short = encodeQrMatrix("HELLO");
  assert.equal(short.version, 1);
  assert.equal(short.size, 21);
  verifyFinder(short.modules, 0, 0);
  verifyFinder(short.modules, 0, 14);
  verifyFinder(short.modules, 14, 0);
  assert.equal(short.modules[4 * 1 + 9][8], 1);

  const url = eventCheckinUrl(1053, "https://gvdgclub.com/");
  assert.equal(url, "https://gvdgclub.com/gvdg-members.html#events?event=1053");
  const qr = encodeQrMatrix(url);
  assert.equal(qr.version, 4);
  assert.equal(qr.size, 33);
  verifyFinder(qr.modules, 0, 0);
  verifyFinder(qr.modules, 0, 26);
  verifyFinder(qr.modules, 26, 0);
  // Timing patterns along row 6 / col 6.
  for (let i = 8; i < 25; i++) {
    assert.equal(qr.modules[6][i], i % 2 === 0 ? 1 : 0);
    assert.equal(qr.modules[i][6], i % 2 === 0 ? 1 : 0);
  }
  // V4 alignment pattern center at (26, 26).
  assert.equal(qr.modules[26][26], 1);
  assert.equal(qr.modules[25][26], 0);
  assert.equal(qr.modules[24][26], 1);
  // Dark module at (4*version + 9, 8).
  assert.equal(qr.modules[4 * 4 + 9][8], 1);

  const svg = qrSvgData(url);
  assert.equal(svg.viewBox, "0 0 41 41");
  assert.match(svg.pathD, /^M\d+,\d+h1v1h-1z/);

  assert.throws(() => encodeQrMatrix("x".repeat(120)), RangeError);
});

test("rosterToCsv and sentPayoutsToCsv neutralize formulas and follow RFC 4180 quoting", () => {
  const rosterCsv = rosterToCsv({
    eventName: 'Hangover, "8th"',
    config: { entry_fee_cents: 2500, division_entry_fees: { MPO: 3500 } },
    registrations: [
      { member_id: "m_1", name: "=CMD|' /C calc'!A0", division: "MPO", paid_entry: 1, amount_paid_cents: 3500, checked_in: 1, starting_hole: 1, pdga_no: "12345" },
      { member_id: "g_abc", name: "Guest, Player", division: "MA40", waitlisted: 1, paid_entry: 0, checked_in: 0 },
    ],
    manualPlayers: [
      { name: "+Manual Name", division: "MA3", team: "Blue" },
    ],
  });
  const lines = rosterCsv.trimEnd().split("\r\n");
  assert.equal(lines.length, 4);
  assert.ok(lines[1].includes('"Hangover, ""8th"""'));
  assert.ok(lines[1].includes("'=CMD|' /C calc'!A0"));
  assert.ok(lines[1].includes("35.00"));
  assert.ok(lines[2].includes("Guest"));
  assert.ok(lines[2].includes("Waitlisted"));
  assert.ok(lines[2].includes("25.00"));
  assert.ok(lines[3].includes("'+Manual Name"));

  const ledgerCsv = sentPayoutsToCsv({
    eventName: "Spring Open",
    payouts: [
      { createdAt: "2027-01-01 12:00:00", memberName: "@Alice", amountCents: 2000, sourceName: "event_payout", note: "1st place", idempotencyKey: "event:1:payout:mpo:1" },
    ],
  });
  assert.ok(ledgerCsv.includes("'@Alice"));
  assert.ok(ledgerCsv.includes("20.00"));
  assert.ok(ledgerCsv.includes("event:1:payout:mpo:1"));
  assert.equal(slugifyFilename("8th Annual Hangover Classic!"), "8th-annual-hangover-classic");
});

test("PR 4 admin CSS stays token-only without hardcoded hex colors", () => {
  const css = readFileSync(new URL("../admin-polish.css", import.meta.url), "utf8");
  const idx = css.indexOf("/* Event-day check-in QR dialog");
  assert.ok(idx > 0);
  const section = css.slice(idx);
  assert.equal(/#[0-9a-f]{3,8}/i.test(section), false);
});
