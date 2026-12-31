import React from "react";
import { Calculator, Copy, Download } from "lucide-react";

import { useAdminRegistrationControlsState } from "./registration-controls.js";
import { computeDivisionPayout, formatPayoutText, payoutRowsToCsv } from "./payout-calculator.js";
import { entryFeeForDivision } from "../members-app/registration-utils.js";

const h = React.createElement;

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
  const [paidOnly, setPaidOnly] = React.useState(true);
  const [deductionEach, setDeductionEach] = React.useState("0");
  const [addedCash, setAddedCash] = React.useState("0");
  const [payoutPercent, setPayoutPercent] = React.useState("40");
  const [roundWhole, setRoundWhole] = React.useState(true);
  const [copied, setCopied] = React.useState("");

  React.useEffect(() => {
    function onRoster(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      setRoster({
        registrations: Array.isArray(detail.registrations) ? detail.registrations : [],
        manualPlayers: Array.isArray(detail.manualPlayers) ? detail.manualPlayers : [],
      });
    }
    window.addEventListener("gvdg:admin-registration-roster", onRoster);
    return () => window.removeEventListener("gvdg:admin-registration-roster", onRoster);
  }, []);

  if (!controls.selectedEventId) return null;

  const selectedEvent = controls.events.find((item) => item.id === controls.selectedEventId);
  const eventName = selectedEvent?.source?.name || selectedEvent?.label || "Event";
  const cfg = controls.config || {};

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

  const perPlayerDeductionCents = dollarsToCents(deductionEach);
  const totalAddedCents = dollarsToCents(addedCash);
  const pct = Math.max(10, Math.min(100, Number.parseFloat(payoutPercent) || 40));

  const entries = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const totalPlayers = entries.reduce((sum, [, n]) => sum + n, 0);
  const rows = entries.map(([division, count]) => {
    const shareAdded = totalPlayers > 0 ? Math.round((totalAddedCents * count) / totalPlayers) : 0;
    return computeDivisionPayout({
      division,
      count,
      entryFeeCents: entryFeeForDivision(cfg, division),
      perPlayerDeductionCents,
      addedCashCents: shareAdded,
      payoutPercent: pct,
      roundWholeDollars: roundWhole,
    });
  });

  const totalGross = rows.reduce((sum, r) => sum + r.grossCents, 0);
  const totalNet = rows.reduce((sum, r) => sum + r.netPotCents, 0);

  async function copySummary() {
    const text = formatPayoutText(rows, eventName, { paidOnly, perPlayerDeductionCents, payoutPercent: pct });
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Copied payout breakdown.");
      window.setTimeout(() => setCopied(""), 2500);
    } catch {
      setCopied("Clipboard blocked — use Download CSV.");
    }
  }

  function downloadCsv() {
    const csv = payoutRowsToCsv(rows, eventName);
    const slug = String(eventName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";
    safeDownloadCsv(`${slug}-payouts.csv`, csv);
  }

  return h("details", { className: "al-section admin-payout-section", "data-admin-payout-calculator": "ready" }, [
    h("summary", { className: "al-h admin-payout-summary", key: "summary" }, [
      h(Calculator, { "aria-hidden": "true", key: "icon", size: 17 }),
      h("span", { key: "label" }, "Division payout calculator"),
      totalNet > 0 ? h("span", { className: "admin-payout-pill", key: "tot" }, `${money(totalNet)} net`) : null,
    ]),
    h("div", { className: "admin-payout-body", key: "body" }, [
      h("p", { className: "al-note", key: "hint" }, "Uses each division's scaled entry fee and current roster counts to calculate gross pot, fee deductions, and payouts."),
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
        ...rows.map((row) => h("div", { className: "admin-payout-card", "data-payout-division": row.division, key: row.division }, [
          h("div", { className: "admin-payout-card-head", key: "head" }, [
            h("strong", { key: "div" }, `${row.division} (${row.count} × ${money(row.entryFeeCents)})`),
            h("span", { key: "net" }, `Pot ${money(row.netPotCents)}`),
          ]),
          row.places.length
            ? h("div", { className: "admin-payout-places", key: "places" }, row.places.map((p) => (
              h("span", { className: "admin-payout-place", key: p.place }, `${ordinal(p.place)}: ${money(p.cents)}`)
            )))
            : h("p", { className: "al-note", key: "zero" }, "No purse to pay out."),
        ])),
      ]) : h("p", { className: "al-note", key: "empty" }, paidOnly
        ? "No paid registrations yet. Uncheck 'Paid entries only' to preview unpaid signups."
        : "No players on the roster yet."),
      rows.length ? h("div", { className: "admin-payout-actions", key: "actions" }, [
        h("button", { className: "admin-btn secondary", key: "copy", onClick: () => { void copySummary(); }, type: "button" }, [
          h(Copy, { "aria-hidden": "true", key: "i", size: 15 }),
          " Copy breakdown",
        ]),
        h("button", { className: "admin-btn secondary", key: "csv", onClick: downloadCsv, type: "button" }, [
          h(Download, { "aria-hidden": "true", key: "i", size: 15 }),
          " Download CSV",
        ]),
        copied ? h("span", { className: "al-note", key: "status", role: "status" }, copied) : null,
      ]) : null,
    ]),
  ]);
}
