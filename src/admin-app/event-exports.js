// Pure RFC 4180 CSV builders for event rosters and sent store-credit payouts (with formula neutralization).
import { entryFeeForDivision } from "../members-app/registration-utils.js";

function csvCell(value) {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function centsToDollars(cents) {
  const n = Number(cents);
  if (!Number.isFinite(n)) return "";
  return (n / 100).toFixed(2);
}

export function rosterToCsv({ eventName = "Event", registrations = [], manualPlayers = [], config = null } = {}) {
  const header = [
    "Event",
    "Type",
    "Name",
    "Division",
    "Team",
    "Status",
    "Paid",
    "Entry Fee ($)",
    "Amount Paid ($)",
    "Checked In",
    "Starting Hole",
    "PDGA #",
    "Notes",
  ];
  const rows = [header.map(csvCell).join(",")];
  const regs = Array.isArray(registrations) ? registrations : [];
  const orderedRegs = [
    ...regs.filter((r) => Number(r?.waitlisted) !== 1),
    ...regs.filter((r) => Number(r?.waitlisted) === 1),
  ];
  for (const r of orderedRegs) {
    const division = String(r?.division || "").trim();
    const feeCents = config ? entryFeeForDivision(config, division) : null;
    const paid = Number(r?.paid_entry) === 1;
    const waitlisted = Number(r?.waitlisted) === 1;
    const memberId = String(r?.member_id || "");
    const type = memberId.startsWith("g_") ? "Guest" : "Member";
    rows.push([
      eventName,
      type,
      r?.name || "Player",
      division,
      r?.team || "",
      waitlisted ? "Waitlisted" : "Registered",
      paid ? "Yes" : "No",
      feeCents != null ? centsToDollars(feeCents) : "",
      r?.amount_paid_cents != null ? centsToDollars(r.amount_paid_cents) : "",
      Number(r?.checked_in) === 1 ? "Yes" : "No",
      r?.starting_hole ?? "",
      r?.pdga_number || r?.pdga_no || "",
      r?.notes || "",
    ].map(csvCell).join(","));
  }
  const manuals = Array.isArray(manualPlayers) ? manualPlayers : [];
  for (const p of manuals) {
    rows.push([
      eventName,
      "Manual",
      p?.name || "Player",
      p?.division || "",
      p?.team || "",
      "Manual",
      "",
      "",
      "",
      "",
      "",
      p?.pdga_no || "",
      "",
    ].map(csvCell).join(","));
  }
  return rows.join("\r\n") + "\r\n";
}

export function sentPayoutsToCsv({ eventName = "Event", payouts = [] } = {}) {
  const header = ["Event", "Date", "Member", "Amount ($)", "Source", "Note", "Idempotency Key"];
  const rows = [header.map(csvCell).join(",")];
  for (const row of Array.isArray(payouts) ? payouts : []) {
    const cents = row?.amountCents ?? row?.amount_cents ?? 0;
    rows.push([
      eventName,
      row?.createdAt ?? row?.created_at ?? "",
      row?.memberName ?? row?.member_name ?? row?.memberId ?? row?.member_id ?? "Member",
      centsToDollars(cents),
      row?.sourceName ?? row?.source ?? "wallet",
      row?.note ?? "",
      row?.idempotencyKey ?? row?.idempotency_key ?? "",
    ].map(csvCell).join(","));
  }
  return rows.join("\r\n") + "\r\n";
}

export function slugifyFilename(name, fallback = "event") {
  return String(name || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || fallback;
}

export function downloadCsvFile(filename, csv) {
  if (typeof document === "undefined") return;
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
