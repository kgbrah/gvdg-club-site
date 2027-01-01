import React from "react";
import { Calculator, Check, Copy, Download, Send } from "lucide-react";

import { resolveApiBase } from "../shared/api-base.js";
import { adminConfirm } from "./admin-dialogs.js";
import { useAdminRegistrationControlsState } from "./registration-controls.js";
import {
  collectPendingPayouts,
  computeDivisionPayout,
  eligiblePayoutMembers,
  formatPayoutText,
  indexSentPayouts,
  payoutPlaceIdempotencyKey,
  payoutRowsToCsv,
  suggestPayoutWinners,
} from "./payout-calculator.js";
import { entryFeeForDivision } from "../members-app/registration-utils.js";

const h = React.createElement;
let nextPayoutReqId = 1;

function money(cents) {
  return `$${((Math.round(Number(cents) || 0)) / 100).toFixed(2)}`;
}

function dollarsToCents(raw) {
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function safeDownloadCsv(filename, csv) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1000);
}

export function AdminPayoutCalculatorPanel() {
  const controls = useAdminRegistrationControlsState();
  const [roster, setRoster] = React.useState({ registrations: [], manualPlayers: [] });
  const [credits, setCredits] = React.useState([]);
  const [paidOnly, setPaidOnly] = React.useState(true);
  const [deductionEach, setDeductionEach] = React.useState("0");
  const [addedCash, setAddedCash] = React.useState("0");
  const [payoutPercent, setPayoutPercent] = React.useState("40");
  const [roundWhole, setRoundWhole] = React.useState(true);
  const [copied, setCopied] = React.useState("");
  const [selectedWinners, setSelectedWinners] = React.useState({});
  const [touchedKeys, setTouchedKeys] = React.useState({});
  const [eventResults, setEventResults] = React.useState([]);
  const [panelOpen, setPanelOpen] = React.useState(false);
  const [localSent, setLocalSent] = React.useState({});
  const [busyKey, setBusyKey] = React.useState("");
  const [batchStatus, setBatchStatus] = React.useState("");
  const [batchBusy, setBatchBusy] = React.useState(false);
  const pendingRef = React.useRef(new Map());
  const copiedTimerRef = React.useRef(0);

  React.useEffect(() => () => {
    window.clearTimeout(copiedTimerRef.current);
  }, []);

  React.useEffect(() => {
    function onRoster(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      setRoster({
        registrations: Array.isArray(detail.registrations) ? detail.registrations : [],
        manualPlayers: Array.isArray(detail.manualPlayers) ? detail.manualPlayers : [],
      });
    }
    function onCredits(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      setCredits(Array.isArray(detail.payouts) ? detail.payouts : []);
    }
    function onCreditResult(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      const pending = pendingRef.current.get(detail.requestId);
      if (!pending) return;
      pendingRef.current.delete(detail.requestId);
      setBusyKey((curr) => (curr === pending.idemKey ? "" : curr));
      if (detail.ok) {
        setLocalSent((curr) => ({
          ...curr,
          [pending.idemKey]: { memberName: pending.memberName, amountCents: pending.amountCents },
        }));
      }
      if (typeof pending.resolve === "function") pending.resolve(Boolean(detail.ok));
    }
    window.addEventListener("gvdg:admin-registration-roster", onRoster);
    window.addEventListener("gvdg:admin-registration-credits-list", onCredits);
    window.addEventListener("gvdg:admin-registration-credit-result", onCreditResult);
    return () => {
      window.removeEventListener("gvdg:admin-registration-roster", onRoster);
      window.removeEventListener("gvdg:admin-registration-credits-list", onCredits);
      window.removeEventListener("gvdg:admin-registration-credit-result", onCreditResult);
    };
  }, []);

  React.useEffect(() => {
    setSelectedWinners({});
    setTouchedKeys({});
    setEventResults([]);
    setLocalSent({});
    setBusyKey("");
    setBatchBusy(false);
    setBatchStatus("");
    pendingRef.current.forEach((entry) => {
      if (typeof entry?.resolve === "function") entry.resolve(false);
    });
    pendingRef.current.clear();
  }, [controls.selectedEventId]);

  React.useEffect(() => {
    const eventId = controls.selectedEventId;
    if (!panelOpen || !eventId) return undefined;
    const base = resolveApiBase({ datasetKeys: ["authBase"] });
    if (!base) return undefined;
    const controller = new AbortController();
    fetch(`${base}/events/${encodeURIComponent(eventId)}/results`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (controller.signal.aborted) return;
        setEventResults(Array.isArray(data?.results) ? data.results : []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setEventResults([]);
      });
    return () => controller.abort();
  }, [controls.selectedEventId, panelOpen]);

  const rawEventId = controls.selectedEventId;
  const rawEvents = controls.events;
  const rawConfig = controls.config;
  const cfg = rawConfig || {};
  const perPlayerDeductionCents = dollarsToCents(deductionEach);
  const totalAddedCents = dollarsToCents(addedCash);
  const pct = Math.max(10, Math.min(100, Number.parseFloat(payoutPercent) || 40));

  const { entries, totalPlayers, rows } = React.useMemo(() => {
    const counts = new Map();
    for (const reg of roster.registrations) {
      if (Number(reg?.waitlisted) === 1) continue;
      if (paidOnly && Number(reg?.paid_entry) !== 1) continue;
      const div = String(reg?.division || "Open").trim() || "Open";
      counts.set(div, (counts.get(div) || 0) + 1);
    }
    if (!paidOnly) {
      for (const player of roster.manualPlayers) {
        const div = String(player?.division || "Open").trim() || "Open";
        counts.set(div, (counts.get(div) || 0) + 1);
      }
    }
    const sorted = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const total = sorted.reduce((sum, [, n]) => sum + n, 0);
    const computed = sorted.map(([division, count]) => {
      const shareAdded = total > 0 ? Math.round((totalAddedCents * count) / total) : 0;
      return computeDivisionPayout({
        division,
        count,
        entryFeeCents: entryFeeForDivision(rawConfig || {}, division),
        perPlayerDeductionCents,
        addedCashCents: shareAdded,
        payoutPercent: pct,
        roundWholeDollars: roundWhole,
      });
    });
    return { entries: sorted, totalPlayers: total, rows: computed };
  }, [paidOnly, pct, perPlayerDeductionCents, rawConfig, roster.manualPlayers, roster.registrations, roundWhole, totalAddedCents]);

  const suggestions = React.useMemo(() => (
    suggestPayoutWinners({
      eventId: rawEventId,
      rows,
      registrations: roster.registrations,
      results: eventResults,
    })
  ), [eventResults, rawEventId, roster.registrations, rows]);

  if (!rawEventId) return null;

  const selectedEvent = rawEvents.find((item) => item.id === rawEventId);
  const eventName = selectedEvent?.source?.name || selectedEvent?.label || "Event";
  const sentMap = indexSentPayouts(credits, rawEventId);
  const autoFilledCount = Object.entries(suggestions.winners).filter(([key, memberId]) => (
    Boolean(memberId) && !sentMap.has(key) && !localSent[key] && !touchedKeys[key] && !(selectedWinners[key] != null)
  )).length;

  function effectiveWinnerId(idemKey) {
    if (Object.prototype.hasOwnProperty.call(selectedWinners, idemKey)) return selectedWinners[idemKey];
    if (touchedKeys[idemKey]) return "";
    return suggestions.winners[idemKey] || "";
  }

  const pendingBatch = collectPendingPayouts({
    eventId: rawEventId,
    rows,
    registrations: roster.registrations,
    sentMap,
    localSent,
    getWinnerId: effectiveWinnerId,
  });

  const totalGross = rows.reduce((sum, r) => sum + r.grossCents, 0);
  const totalNet = rows.reduce((sum, r) => sum + r.netPotCents, 0);

  async function copySummary() {
    const text = formatPayoutText(rows, eventName, { paidOnly, perPlayerDeductionCents, payoutPercent: pct });
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Copied payout breakdown.");
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopied(""), 2500);
    } catch {
      setCopied("Clipboard blocked — use Download CSV.");
    }
  }

  function downloadCsv() {
    const csv = payoutRowsToCsv(rows, eventName);
    const slug = String(eventName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";
    safeDownloadCsv(`${slug}-payouts.csv`, csv);
  }

  function dispatchOneCredit(item) {
    return new Promise((resolve) => {
      const requestId = `payout-credit-${nextPayoutReqId++}`;
      pendingRef.current.set(requestId, {
        idemKey: item.idemKey,
        memberName: item.memberName,
        amountCents: item.cents,
        resolve,
      });
      setBusyKey(item.idemKey);
      window.dispatchEvent(new CustomEvent("gvdg:admin-registration-roster-credit-request", {
        detail: {
          memberId: item.memberId,
          memberName: item.memberName,
          amountValue: (item.cents / 100).toFixed(2),
          idempotencyKey: item.idemKey,
          requestId,
        },
      }));
    });
  }

  async function sendPayoutCredit(division, place, cents, members) {
    const idemKey = payoutPlaceIdempotencyKey(controls.selectedEventId, division, place);
    const memberId = effectiveWinnerId(idemKey);
    const member = members.find((item) => item.memberId === memberId);
    if (!member || cents <= 0 || busyKey || batchBusy || sentMap.has(idemKey) || localSent[idemKey]) return;
    const confirmed = await adminConfirm({
      title: `Send ${money(cents)} store credit?`,
      message: `Award ${money(cents)} to ${member.name} for ${division} ${ordinal(place)} place in ${eventName}. Each division place can only be paid once.`,
      confirmText: `Send ${money(cents)}`,
      cancelText: "Cancel",
    });
    if (!confirmed) return;
    await dispatchOneCredit({
      idemKey,
      division,
      place,
      cents,
      memberId: member.memberId,
      memberName: member.name,
    });
  }

  async function sendAllPayoutCredits() {
    const items = pendingBatch.items;
    if (!items.length || busyKey || batchBusy) return;
    const receipt = items
      .map((item) => `${item.division} ${ordinal(item.place)}: ${item.memberName} (${money(item.cents)})`)
      .join(", ");
    const confirmed = await adminConfirm({
      title: `Send all ${items.length} payout${items.length === 1 ? "" : "s"} (${money(pendingBatch.totalCents)})?`,
      message: `Itemized payouts for ${eventName}: ${receipt}. Each division place is idempotent and can only be paid once.`,
      confirmText: `Send ${money(pendingBatch.totalCents)}`,
      cancelText: "Cancel",
    });
    if (!confirmed) return;
    setBatchBusy(true);
    let sentCount = 0;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      setBatchStatus(`Sending ${i + 1} of ${items.length} (${item.memberName})…`);
      const ok = await dispatchOneCredit(item);
      if (!ok) {
        setBatchStatus(`Stopped after ${sentCount} of ${items.length} — fix error and retry remaining.`);
        setBatchBusy(false);
        return;
      }
      sentCount += 1;
    }
    setBatchStatus(`Sent all ${sentCount} payout${sentCount === 1 ? "" : "s"} (${money(pendingBatch.totalCents)}).`);
    setBatchBusy(false);
  }

  return h("details", {
    className: "al-section admin-payout-section",
    "data-admin-payout-calculator": "ready",
    onToggle: (event) => setPanelOpen(Boolean(event.currentTarget.open)),
    open: panelOpen,
  }, [
    h("summary", { className: "al-h admin-payout-summary", key: "summary" }, [
      h(Calculator, { "aria-hidden": "true", key: "icon", size: 17 }),
      h("span", { key: "label" }, "Division payout calculator"),
      totalNet > 0 ? h("span", { className: "admin-payout-pill", key: "tot" }, `${money(totalNet)} net`) : null,
    ]),
    h("div", { className: "admin-payout-body", key: "body" }, [
      h("p", { className: "al-note", key: "hint" }, "Uses each division's scaled entry fee and current roster counts to calculate gross pot, fee deductions, and one-tap store credit payouts."),
      h("div", { className: "admin-payout-controls", key: "controls" }, [
        h("label", { key: "ded" }, [
          "Deduction / player ($)",
          h("input", {
            "data-payout-input": "deduction",
            key: "input",
            min: "0",
            onChange: (event) => setDeductionEach(event.target.value),
            step: "0.01",
            type: "number",
            value: deductionEach,
          }),
        ]),
        h("label", { key: "add" }, [
          "Added cash ($)",
          h("input", {
            "data-payout-input": "added",
            key: "input",
            min: "0",
            onChange: (event) => setAddedCash(event.target.value),
            step: "0.01",
            type: "number",
            value: addedCash,
          }),
        ]),
        h("label", { key: "pct" }, [
          "Field paid (%)",
          h("select", {
            "data-payout-input": "percent",
            key: "select",
            onChange: (event) => setPayoutPercent(event.target.value),
            value: payoutPercent,
          }, [
            h("option", { key: "40", value: "40" }, "40% (Pro standard)"),
            h("option", { key: "45", value: "45" }, "45% (Am standard)"),
            h("option", { key: "50", value: "50" }, "50% (Casual / league)"),
          ]),
        ]),
      ]),
      h("div", { className: "admin-payout-toggles", key: "toggles" }, [
        h("label", { className: "register-addon", key: "paid" }, [
          h("input", { checked: paidOnly, key: "input", onChange: (event) => setPaidOnly(event.target.checked), type: "checkbox" }),
          " Paid entries only",
        ]),
        h("label", { className: "register-addon", key: "round" }, [
          h("input", { checked: roundWhole, key: "input", onChange: (event) => setRoundWhole(event.target.checked), type: "checkbox" }),
          " Round to whole dollars",
        ]),
      ]),
      rows.length ? h("div", { className: "admin-payout-list", key: "rows" }, [
        h("p", { className: "admin-payout-totals", key: "tot" }, `${totalPlayers} player${totalPlayers === 1 ? "" : "s"} · Gross ${money(totalGross)} · Net purse ${money(totalNet)}`),
        autoFilledCount > 0 ? h("p", { className: "al-note", "data-payout-autofilled": String(autoFilledCount), key: "autofill", role: "status" },
          `Auto-filled ${autoFilledCount} winner${autoFilledCount === 1 ? "" : "s"} from event results — confirm each payout before sending.`) : null,
        ...rows.map((row) => {
          const members = eligiblePayoutMembers(roster.registrations, row.division);
          return h("div", { className: "admin-payout-card", "data-payout-division": row.division, key: row.division }, [
            h("div", { className: "admin-payout-card-head", key: "head" }, [
              h("strong", { key: "div" }, `${row.division} (${row.count} × ${money(row.entryFeeCents)})`),
              h("span", { key: "net" }, `Pot ${money(row.netPotCents)}`),
            ]),
            row.places.length
              ? h("div", { className: "admin-payout-place-list", key: "places" }, row.places.map((p) => {
                const idemKey = payoutPlaceIdempotencyKey(controls.selectedEventId, row.division, p.place);
                const sent = sentMap.get(idemKey) || localSent[idemKey] || null;
                const winnerId = effectiveWinnerId(idemKey);
                const isBusy = busyKey === idemKey;
                return h("div", { className: "admin-payout-place-row", "data-payout-place": String(p.place), key: idemKey }, [
                  h("span", { className: "admin-payout-place", key: "amt" }, `${ordinal(p.place)}: ${money(p.cents)}`),
                  sent
                    ? h("span", { className: "admin-payout-sent", "data-payout-sent": idemKey, key: "sent" }, [
                      h(Check, { "aria-hidden": "true", key: "i", size: 14 }),
                      ` Sent ${money(sent.amountCents)} to ${sent.memberName}`,
                    ])
                    : members.length
                      ? h("div", { className: "admin-payout-dispatch", key: "dispatch" }, [
                        h("select", {
                          "aria-label": `${row.division} ${ordinal(p.place)} place winner`,
                          "data-payout-winner": idemKey,
                          disabled: isBusy || batchBusy,
                          key: "sel",
                          onChange: (event) => {
                            const value = event.target.value;
                            setTouchedKeys((curr) => ({ ...curr, [idemKey]: true }));
                            setSelectedWinners((curr) => ({ ...curr, [idemKey]: value }));
                          },
                          value: winnerId,
                        }, [
                          h("option", { key: "blank", value: "" }, "Select member…"),
                          ...members.map((m) => h("option", { key: m.memberId, value: m.memberId }, m.name)),
                        ]),
                        h("button", {
                          className: "admin-btn secondary admin-payout-send-btn",
                          "data-payout-send": idemKey,
                          disabled: !winnerId || Boolean(busyKey) || batchBusy,
                          key: "btn",
                          onClick: () => { void sendPayoutCredit(row.division, p.place, p.cents, members); },
                          type: "button",
                        }, [
                          h(Send, { "aria-hidden": "true", key: "i", size: 14 }),
                          isBusy ? " Sending…" : " Send credit",
                        ]),
                      ])
                      : h("span", { className: "al-note", key: "none" }, "No club members in division"),
                ]);
              }))
              : h("p", { className: "al-note", key: "zero" }, "No purse to pay out."),
          ]);
        }),
      ]) : h("p", { className: "al-note", key: "empty" }, paidOnly
        ? "No paid registrations yet. Uncheck 'Paid entries only' to preview unpaid signups."
        : "No players on the roster yet."),
      rows.length ? h("div", { className: "admin-payout-actions", key: "actions" }, [
        pendingBatch.items.length >= 2 ? h("button", {
          className: "admin-btn admin-payout-send-btn",
          "data-payout-send-all": "true",
          disabled: Boolean(busyKey) || batchBusy,
          key: "send-all",
          onClick: () => { void sendAllPayoutCredits(); },
          type: "button",
        }, [
          h(Send, { "aria-hidden": "true", key: "i", size: 15 }),
          batchBusy ? " Sending…" : ` Send all ${pendingBatch.items.length} payouts (${money(pendingBatch.totalCents)})`,
        ]) : null,
        h("button", { className: "admin-btn secondary", key: "copy", onClick: () => { void copySummary(); }, type: "button" }, [
          h(Copy, { "aria-hidden": "true", key: "i", size: 15 }),
          " Copy breakdown",
        ]),
        h("button", { className: "admin-btn secondary", key: "csv", onClick: downloadCsv, type: "button" }, [
          h(Download, { "aria-hidden": "true", key: "i", size: 15 }),
          " Download CSV",
        ]),
        batchStatus ? h("span", { className: "al-note", "data-payout-batch-status": "true", key: "batch-status", role: "status" }, batchStatus) : null,
        copied ? h("span", { className: "al-note", key: "status", role: "status" }, copied) : null,
      ]) : null,
    ]),
  ]);
}
