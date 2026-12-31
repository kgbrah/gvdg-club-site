import { displayEventTitle, formatEventDate, groupPlayersByDivision } from "../shared/events-model.js";
import { toPar } from "./scoring-model.js";

function money(cents) {
  const value = Number(cents) || 0;
  return `$${(value / 100).toLocaleString("en-US", {
    maximumFractionDigits: 2,
    minimumFractionDigits: value % 100 ? 2 : 0,
  })}`;
}

function cleanOrigin(siteUrl) {
  const raw = String(siteUrl || "https://gvdgclub.com").trim();
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
  } catch {
    /* fallback below */
  }
  return "https://gvdgclub.com";
}

function sortResults(rows) {
  return [...(Array.isArray(rows) ? rows : [])].sort((a, b) => {
    const pa = Number.isFinite(Number(a?.place)) ? Number(a.place) : Infinity;
    const pb = Number.isFinite(Number(b?.place)) ? Number(b.place) : Infinity;
    if (pa !== pb) return pa - pb;
    const ta = Number.isFinite(Number(a?.total)) ? Number(a.total) : Infinity;
    const tb = Number.isFinite(Number(b?.total)) ? Number(b.total) : Infinity;
    if (ta !== tb) return ta - tb;
    return String(a?.name || "").localeCompare(String(b?.name || ""));
  });
}

function formatResultLine(row, fallbackPlace) {
  const place = Number.isFinite(Number(row?.place)) && Number(row.place) > 0 ? Number(row.place) : fallbackPlace;
  const name = String(row?.name || "Player").trim() || "Player";
  const hasTotal = row?.total != null && row.total !== "" && Number.isFinite(Number(row.total));
  const hasToPar = row?.to_par != null && row.to_par !== "" && Number.isFinite(Number(row.to_par));
  const scorePart = hasTotal
    ? `${Number(row.total)}${hasToPar ? ` (${toPar(Number(row.to_par))})` : ""}`
    : (hasToPar ? toPar(Number(row.to_par)) : "");
  return scorePart ? `#${place} ${name} - ${scorePart}` : `#${place} ${name}`;
}

/**
 * Build a plain-text post-event recap ready to paste into Facebook, Discord, or group text.
 */
export function formatEventRecap({
  event = {},
  results = [],
  ctps = [],
  acePot = null,
  siteUrl = "https://gvdgclub.com",
  maxPerDivision = 3,
} = {}) {
  const title = displayEventTitle(event?.name || "Club Event", event?.league_name);
  const dateText = event?.date ? formatEventDate(event.date) : "";
  const courseText = String(event?.course_name || event?.courseName || "").trim();
  const meta = [dateText, courseText].filter(Boolean).join(" | ");

  const lines = [title];
  if (meta) lines.push(meta);

  const sorted = sortResults(results);
  if (sorted.length) {
    lines.push("");
    const hasNamedDivision = sorted.some((row) => String(row?.division || "").trim());
    const groups = groupPlayersByDivision(sorted);
    const cap = Math.max(1, Number(maxPerDivision) || 3);
    if (groups.length === 1 && !hasNamedDivision) {
      lines.push("Top finishers:");
      groups[0].players.slice(0, cap).forEach((row, index) => {
        lines.push(`  ${formatResultLine(row, index + 1)}`);
      });
    } else {
      for (const group of groups) {
        lines.push(`${group.division}:`);
        group.players.slice(0, cap).forEach((row, index) => {
          lines.push(`  ${formatResultLine(row, index + 1)}`);
        });
      }
    }
  }

  const ctpWinners = (Array.isArray(ctps) ? ctps : []).filter((ctp) => String(ctp?.winner_name || "").trim());
  if (ctpWinners.length) {
    lines.push("");
    lines.push("CTPs:");
    for (const ctp of ctpWinners) {
      const hole = ctp.hole != null && ctp.hole !== "" ? `Hole ${ctp.hole}` : "CTP";
      const div = String(ctp.division || "").trim();
      const prize = String(ctp.prize || "").trim();
      const head = div ? `${hole} (${div})` : hole;
      const tail = prize ? `${ctp.winner_name.trim()} (${prize})` : ctp.winner_name.trim();
      lines.push(`  ${head}: ${tail}`);
    }
  }

  if (acePot && typeof acePot === "object") {
    const total = Number(acePot.total_cents) || 0;
    const status = String(acePot.status || "").trim();
    if (status === "paid_out") {
      const who = String(acePot.winner_name || "").trim();
      const amount = total > 0 ? ` (${money(total)})` : "";
      lines.push("");
      lines.push(`Ace Pot: Paid out${amount}${who ? ` to ${who}` : ""}`);
    } else if (status === "carried" && total > 0) {
      lines.push("");
      lines.push(`Ace Pot: ${money(total)} carried to next event`);
    } else if (total > 0) {
      lines.push("");
      lines.push(`Ace Pot: ${money(total)}`);
    }
  }

  if (event?.id != null && String(event.id).trim()) {
    lines.push("");
    lines.push(`Full results: ${cleanOrigin(siteUrl)}/events.html#event/${encodeURIComponent(String(event.id))}`);
  }

  return lines.join("\n");
}
