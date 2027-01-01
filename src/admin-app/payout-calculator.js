// Pure disc golf division payout / purse calculator (zero DOM or network dependencies).

function clampInt(value, min, max, fallback = min) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function dollars(cents) {
  const n = Math.round(Number(cents) || 0);
  const abs = Math.abs(n) / 100;
  const formatted = Number.isInteger(abs) ? String(abs) : abs.toFixed(2);
  return `${n < 0 ? "-" : ""}$${formatted}`;
}

function dollarsExact(cents) {
  const n = Math.round(Number(cents) || 0);
  return `${n < 0 ? "-" : ""}$${(Math.abs(n) / 100).toFixed(2)}`;
}

// Smooth PDGA-inspired payout curve weights for top 1..N places (descending).
const PRESET_CURVES = {
  1: [100],
  2: [65, 35],
  3: [50, 30, 20],
  4: [40, 27, 19, 14],
  5: [35, 24, 17, 13, 11],
};

function placeWeights(spots) {
  if (spots <= 0) return [];
  if (PRESET_CURVES[spots]) return PRESET_CURVES[spots];
  // Exponential/harmonic blend matching typical disc golf top-heavy ladders.
  const raw = [];
  for (let i = 1; i <= spots; i++) {
    raw.push(1 / Math.pow(i, 0.72));
  }
  const sum = raw.reduce((acc, w) => acc + w, 0);
  return raw.map((w) => (w / sum) * 100);
}

/** Number of paid places for a division field size using standard PDGA 40% (Pro) or 45% (Am) percentages. */
export function pdgaPayoutSpots(fieldSize, percent = 40) {
  const count = clampInt(fieldSize, 0, 1000, 0);
  if (count === 0) return 0;
  const pct = Math.max(10, Math.min(100, Number(percent) || 40));
  return Math.max(1, Math.min(count, Math.ceil((count * pct) / 100)));
}

/**
 * Compute gross pot, deductions, net pot, and exact per-place payouts summing to netPotCents.
 * When roundWholeDollars is true, places are rounded to $1 increments with remainder folded into 1st place.
 */
export function computeDivisionPayout({
  division,
  count,
  entryFeeCents = 0,
  perPlayerDeductionCents = 0,
  addedCashCents = 0,
  payoutPercent = 40,
  spotsOverride = null,
  roundWholeDollars = false,
}) {
  const safeCount = clampInt(count, 0, 1000, 0);
  const fee = clampInt(entryFeeCents, 0, 10_000_000, 0);
  const deductionEach = clampInt(perPlayerDeductionCents, 0, 10_000_000, 0);
  const added = clampInt(addedCashCents, 0, 100_000_000, 0);
  const grossCents = safeCount * fee;
  const deductionsCents = safeCount * deductionEach;
  const netPotCents = Math.max(0, grossCents - deductionsCents) + (safeCount > 0 ? added : 0);
  const spots = safeCount === 0
    ? 0
    : spotsOverride != null && Number.isFinite(Number(spotsOverride)) && Number(spotsOverride) >= 1
      ? Math.min(safeCount, Math.round(Number(spotsOverride)))
      : pdgaPayoutSpots(safeCount, payoutPercent);

  if (spots === 0 || netPotCents === 0) {
    return { division: division || "Open", count: safeCount, entryFeeCents: fee, grossCents, deductionsCents, addedCashCents: safeCount > 0 ? added : 0, netPotCents, spots, places: [] };
  }

  const weights = placeWeights(spots);
  const unit = roundWholeDollars && netPotCents >= spots * 100 ? 100 : 1;
  const places = weights.map((weight, idx) => {
    const raw = (netPotCents * weight) / 100;
    return { place: idx + 1, percent: Number(weight.toFixed(1)), cents: Math.floor(raw / unit) * unit };
  });
  const assigned = places.reduce((acc, row) => acc + row.cents, 0);
  const remainder = netPotCents - assigned;
  if (remainder > 0 && places.length) {
    if (unit === 100) {
      const wholeDollars = Math.floor(remainder / 100) * 100;
      const oddCents = remainder - wholeDollars;
      places[0].cents += wholeDollars + oddCents;
    } else {
      places[0].cents += remainder;
    }
  }

  return {
    division: division || "Open",
    count: safeCount,
    entryFeeCents: fee,
    grossCents,
    deductionsCents,
    addedCashCents: added,
    netPotCents,
    spots,
    places,
  };
}

function csvSafeCell(value) {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export function formatPayoutText(rows, eventName, { paidOnly = true, perPlayerDeductionCents = 0, payoutPercent = 40 } = {}) {
  const list = Array.isArray(rows) ? rows.filter((row) => row.count > 0) : [];
  if (!list.length) return "";
  const totalNet = list.reduce((sum, row) => sum + row.netPotCents, 0);
  const lines = [
    `${eventName || "Event"} — Payout Breakdown`,
    `${paidOnly ? "Paid players" : "All registered players"} | ${payoutPercent}% paid${perPlayerDeductionCents ? ` | ${dollars(perPlayerDeductionCents)}/player fee deduction` : ""} | Total purse: ${dollarsExact(totalNet)}`,
    "",
  ];
  for (const row of list) {
    const placeText = row.places.length
      ? row.places.map((p) => `#${p.place}: ${dollars(p.cents)}`).join(", ")
      : "No payout pot";
    lines.push(`${row.division} (${row.count} @ ${dollars(row.entryFeeCents)}, pot ${dollarsExact(row.netPotCents)}): ${placeText}`);
  }
  return lines.join("\n");
}

export function payoutRowsToCsv(rows, eventName) {
  const header = ["Event", "Division", "Players", "Entry Fee", "Gross Pot", "Deductions", "Added Cash", "Net Pot", "Place", "Percent", "Payout"];
  const lines = [header.map(csvSafeCell).join(",")];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row.places.length) {
      lines.push([
        eventName || "Event",
        row.division,
        row.count,
        dollarsExact(row.entryFeeCents),
        dollarsExact(row.grossCents),
        dollarsExact(row.deductionsCents),
        dollarsExact(row.addedCashCents),
        dollarsExact(row.netPotCents),
        "",
        "",
        "",
      ].map(csvSafeCell).join(","));
      continue;
    }
    for (const p of row.places) {
      lines.push([
        eventName || "Event",
        row.division,
        row.count,
        dollarsExact(row.entryFeeCents),
        dollarsExact(row.grossCents),
        dollarsExact(row.deductionsCents),
        dollarsExact(row.addedCashCents),
        dollarsExact(row.netPotCents),
        p.place,
        `${p.percent}%`,
        dollarsExact(p.cents),
      ].map(csvSafeCell).join(","));
    }
  }
  return lines.join("\n");
}

/** Deterministic idempotency key for a division/place store credit payout. */
export function payoutPlaceIdempotencyKey(eventId, division, place) {
  const slug = String(division || "open").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "open";
  const spot = Math.max(1, Math.round(Number(place) || 1));
  return `payout:${String(eventId || "").trim()}:${slug}:place-${spot}`;
}

/** Non-guest, non-waitlisted club members registered in a specific division, deduped and sorted by name. */
export function eligiblePayoutMembers(registrations, division) {
  const target = String(division || "Open").trim().toLowerCase() || "open";
  const seen = new Map();
  for (const reg of Array.isArray(registrations) ? registrations : []) {
    if (Number(reg?.waitlisted) === 1) continue;
    const memberId = String(reg?.member_id || "").trim();
    if (!memberId || memberId.startsWith("g_")) continue;
    const regDiv = String(reg?.division || "Open").trim().toLowerCase() || "open";
    if (regDiv !== target) continue;
    if (!seen.has(memberId)) {
      const name = String(reg?.name || reg?.member_name || memberId).trim() || memberId;
      seen.set(memberId, { memberId, name });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Map local payout idempotency keys (without `event_payout:<id>:` prefix) to recorded ledger entries. */
export function indexSentPayouts(payouts, eventId) {
  const prefix = `event_payout:${String(eventId || "").trim()}:`;
  const sent = new Map();
  for (const tx of Array.isArray(payouts) ? payouts : []) {
    const rawKey = String(tx?.idempotency_key || "").trim();
    if (!rawKey.startsWith(prefix)) continue;
    const key = rawKey.slice(prefix.length);
    if (!key) continue;
    sent.set(key, {
      memberId: String(tx?.member_id || "").trim(),
      memberName: String(tx?.member_name || tx?.member_id || "Member").trim(),
      amountCents: Math.round(Number(tx?.amount_cents) || 0),
    });
  }
  return sent;
}

function normalizeNameKey(raw) {
  return String(raw || "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Suggest division payout winners from ordered event results, matching strictly to non-guest,
 * non-waitlisted club members registered in each division.
 */
export function suggestPayoutWinners({ eventId, rows, registrations, results }) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const safeRegs = Array.isArray(registrations) ? registrations : [];
  const safeResults = Array.isArray(results) ? results : [];
  if (!safeRows.length || !safeRegs.length || !safeResults.length) {
    return { winners: {}, matchedCount: 0 };
  }

  const eligibleByDiv = new Map();
  const memberToDiv = new Map();
  const nameToDivMember = new Map();
  for (const row of safeRows) {
    const divKey = String(row?.division || "Open").trim().toLowerCase() || "open";
    const members = eligiblePayoutMembers(safeRegs, row?.division);
    const idSet = new Set();
    const byName = new Map();
    for (const m of members) {
      idSet.add(m.memberId);
      if (!memberToDiv.has(m.memberId)) memberToDiv.set(m.memberId, divKey);
      const nk = normalizeNameKey(m.name);
      if (nk && !byName.has(nk)) byName.set(nk, m.memberId);
      if (nk && !nameToDivMember.has(nk)) nameToDivMember.set(nk, { divKey, memberId: m.memberId });
    }
    eligibleByDiv.set(divKey, { idSet, byName });
  }

  const ordered = [...safeResults].sort((a, b) => {
    const pa = Number.isFinite(Number(a?.place)) ? Number(a.place) : Number.MAX_SAFE_INTEGER;
    const pb = Number.isFinite(Number(b?.place)) ? Number(b.place) : Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    const ta = Number.isFinite(Number(a?.total)) ? Number(a.total) : Number.MAX_SAFE_INTEGER;
    const tb = Number.isFinite(Number(b?.total)) ? Number(b.total) : Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });

  const rankedByDiv = new Map();
  const seenByDiv = new Map();
  for (const res of ordered) {
    const explicitDiv = String(res?.division || "").trim().toLowerCase();
    const rawId = String(res?.member_id || "").trim();
    const nk = normalizeNameKey(res?.name);

    let divKey = explicitDiv && eligibleByDiv.has(explicitDiv) ? explicitDiv : "";
    let memberId = "";

    if (divKey) {
      const bucket = eligibleByDiv.get(divKey);
      if (rawId && bucket.idSet.has(rawId)) memberId = rawId;
      else if (nk && bucket.byName.has(nk)) memberId = bucket.byName.get(nk);
    } else if (rawId && memberToDiv.has(rawId)) {
      divKey = memberToDiv.get(rawId);
      memberId = rawId;
    } else if (nk && nameToDivMember.has(nk)) {
      const match = nameToDivMember.get(nk);
      divKey = match.divKey;
      memberId = match.memberId;
    }

    if (!divKey || !memberId) continue;
    if (!seenByDiv.has(divKey)) seenByDiv.set(divKey, new Set());
    if (!rankedByDiv.has(divKey)) rankedByDiv.set(divKey, []);
    const seen = seenByDiv.get(divKey);
    if (seen.has(memberId)) continue;
    seen.add(memberId);
    rankedByDiv.get(divKey).push(memberId);
  }

  const winners = {};
  let matchedCount = 0;
  for (const row of safeRows) {
    const divKey = String(row?.division || "Open").trim().toLowerCase() || "open";
    const ranked = rankedByDiv.get(divKey) || [];
    for (const p of Array.isArray(row?.places) ? row.places : []) {
      const candidate = ranked[Number(p.place) - 1];
      if (!candidate) continue;
      const idemKey = payoutPlaceIdempotencyKey(eventId, row.division, p.place);
      winners[idemKey] = candidate;
      matchedCount++;
    }
  }
  return { winners, matchedCount };
}

/** Collect all unsent, eligible division/place payouts ready for sequential batch dispatch. */
export function collectPendingPayouts({ eventId, rows, registrations, sentMap, localSent, getWinnerId }) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const safeRegs = Array.isArray(registrations) ? registrations : [];
  const sent = sentMap instanceof Map ? sentMap : new Map();
  const local = localSent && typeof localSent === "object" ? localSent : {};
  const resolveWinner = typeof getWinnerId === "function" ? getWinnerId : () => "";

  const items = [];
  let totalCents = 0;
  for (const row of safeRows) {
    const members = eligiblePayoutMembers(safeRegs, row?.division);
    const byId = new Map(members.map((m) => [m.memberId, m]));
    for (const p of Array.isArray(row?.places) ? row.places : []) {
      const cents = Math.round(Number(p?.cents) || 0);
      if (cents <= 0) continue;
      const idemKey = payoutPlaceIdempotencyKey(eventId, row.division, p.place);
      if (sent.has(idemKey) || Object.prototype.hasOwnProperty.call(local, idemKey)) continue;
      const memberId = String(resolveWinner(idemKey) || "").trim();
      const member = byId.get(memberId);
      if (!member) continue;
      items.push({
        idemKey,
        division: row.division,
        place: p.place,
        cents,
        memberId: member.memberId,
        memberName: member.name,
      });
      totalCents += cents;
    }
  }
  return { items, totalCents };
}
