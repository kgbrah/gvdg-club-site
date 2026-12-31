export function parseArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseObject(raw) {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function eventFromRegistration(row) {
  return {
    _synth: true,
    id: row.event_id,
    name: row.event_name || "Event",
    date: row.event_date || null,
    status: row.event_status || null,
    course_id: row.course_id ?? null,
    layout_id: row.layout_id ?? null,
    course_name: row.course_name || null,
    layout_name: row.layout_name || null,
    starts_at: row.event_starts_at || null,
    registration_deadline: row.event_registration_deadline || null,
    checkin_deadline: row.event_checkin_deadline || null,
    pdga_event_id: row.pdga_event_id ?? null,
  };
}

export function registrationLiveConfig(event) {
  const raw = event.liveScoringConfig || event.live_scoring_config || null;
  if (raw && typeof raw === "object") {
    return {
      groupFormat: event.play_format === "doubles" || raw.groupFormat === "doubles" ? "doubles" : "singles",
      scoringStyle: raw.scoringStyle === "matchplay" ? "matchplay" : "stroke",
    };
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      return registrationLiveConfig({ ...event, liveScoringConfig: JSON.parse(raw), live_scoring_config: null });
    } catch {
      return { groupFormat: event.play_format === "doubles" ? "doubles" : "singles", scoringStyle: "stroke" };
    }
  }
  if (raw == null && event.play_format === "doubles") return { groupFormat: "doubles", scoringStyle: event.format === "matchplay" ? "matchplay" : "stroke" };
  return { groupFormat: "singles", scoringStyle: event.format === "matchplay" ? "matchplay" : "stroke" };
}

export function isDoublesRegistration(event) {
  return registrationLiveConfig(event).groupFormat === "doubles";
}

export function isTeamRegistration(event) {
  return String(event && event.play_format || "").toLowerCase() === "teams";
}

const BLOCKED_FEE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function parseDivisionEntryFees(raw) {
  let obj = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return {};
    try { obj = JSON.parse(raw); } catch { return {}; }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out = {};
  for (const [rawKey, rawValue] of Object.entries(obj)) {
    const key = String(rawKey || "").trim().slice(0, 40);
    if (!key || BLOCKED_FEE_KEYS.has(key.toLowerCase())) continue;
    const cents = typeof rawValue === "number" ? rawValue : typeof rawValue === "string" && rawValue.trim() !== "" ? Number(rawValue) : NaN;
    if (Number.isInteger(cents) && cents >= 0 && cents <= 10_000_000) out[key] = cents;
  }
  return out;
}

export function entryFeeForDivision(event, division) {
  const defaultFee = Math.max(0, Number(event?.entry_fee_cents) || 0);
  const name = String(division || "").trim();
  if (!name) return defaultFee;
  const fees = parseDivisionEntryFees(event?.division_entry_fees);
  if (Object.prototype.hasOwnProperty.call(fees, name)) return fees[name];
  const lower = name.toLowerCase();
  for (const [key, cents] of Object.entries(fees)) {
    if (key.toLowerCase() === lower) return cents;
  }
  return defaultFee;
}

export function parseDivisionCaps(raw) {
  let obj = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return {};
    try { obj = JSON.parse(raw); } catch { return {}; }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out = {};
  for (const [rawKey, rawValue] of Object.entries(obj)) {
    const key = String(rawKey || "").trim().slice(0, 40);
    if (!key || BLOCKED_FEE_KEYS.has(key.toLowerCase())) continue;
    const cap = typeof rawValue === "number" ? rawValue : typeof rawValue === "string" && rawValue.trim() !== "" ? Number(rawValue) : NaN;
    if (Number.isInteger(cap) && cap >= 1 && cap <= 500) out[key] = cap;
  }
  return out;
}

export function capForDivision(event, division) {
  const name = String(division || "").trim();
  if (!name || !event) return null;
  const caps = parseDivisionCaps(event.division_caps);
  if (Object.prototype.hasOwnProperty.call(caps, name)) return caps[name];
  const lower = name.toLowerCase();
  for (const [key, cap] of Object.entries(caps)) {
    if (key.toLowerCase() === lower) return cap;
  }
  return null;
}

export function divisionSpotsLeft(event, division) {
  const cap = capForDivision(event, division);
  if (cap == null) return null;
  const name = String(division || "").trim().toLowerCase();
  const counts = event?.divisionCounts || event?.division_counts;
  let used = 0;
  if (counts && typeof counts === "object" && !Array.isArray(counts)) {
    for (const [key, val] of Object.entries(counts)) {
      if (String(key || "").trim().toLowerCase() === name) used += Math.max(0, Number(val) || 0);
    }
  } else if (Array.isArray(event?.field)) {
    for (const player of event.field) {
      if (String(player?.division || "").trim().toLowerCase() === name) used += 1;
    }
  }
  return Math.max(0, cap - used);
}

export function hasScaledEntryFees(event) {
  const divisions = parseArray(event?.divisions);
  const fees = parseDivisionEntryFees(event?.division_entry_fees);
  if (!Object.keys(fees).length) return false;
  const values = divisions.length
    ? divisions.map((div) => entryFeeForDivision(event, div))
    : [Math.max(0, Number(event?.entry_fee_cents) || 0), ...Object.values(fees)];
  return new Set(values).size > 1;
}

function formatCentsCompact(cents) {
  const n = Math.max(0, Math.round(Number(cents) || 0));
  return `$${n % 100 === 0 ? n / 100 : (n / 100).toFixed(2)}`;
}

export function formatEntryFeeLabel(event) {
  const divisions = parseArray(event?.divisions);
  const fees = parseDivisionEntryFees(event?.division_entry_fees);
  if (!Object.keys(fees).length) {
    const base = Math.max(0, Number(event?.entry_fee_cents) || 0);
    return base ? formatCentsCompact(base) : "Free";
  }
  const values = divisions.length
    ? divisions.map((div) => entryFeeForDivision(event, div))
    : [Math.max(0, Number(event?.entry_fee_cents) || 0), ...Object.values(fees)];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return min === 0 ? "Free" : formatCentsCompact(min);
  return `${min === 0 ? "Free" : formatCentsCompact(min)}–${formatCentsCompact(max)}`;
}

export function formatEntryFeeSummary(event) {
  const label = formatEntryFeeLabel(event);
  return label === "Free" ? "Free entry" : `${label} entry`;
}

export function clientOwed(event, addons, division = null) {
  let total = entryFeeForDivision(event, division);
  if (addons?.ctp && event.ctp_fee_cents) total += event.ctp_fee_cents;
  if (addons?.ace && event.ace_fee_cents) total += event.ace_fee_cents;
  return total;
}

export function pickUnpaidJobs(events, registrations) {
  const byId = new Map((Array.isArray(events) ? events : []).map((event) => [String(event.id), event]));
  return sortRegistrations(Array.isArray(registrations) ? registrations : [])
    .filter((row) => row && (row.event_status === "live" || row.event_status === "scheduled") && !row.paid_entry)
    .map((row) => {
      const event = byId.get(String(row.event_id)) || eventFromRegistration(row);
      return { event, registration: row, owed: clientOwed(event, parseObject(row.addons), row.division || null) };
    })
    .filter((job) => job.owed > 0);
}

export function eventMeta(event) {
  const layout = event.layout_name ? `${event.layout_name}${event.total_par != null ? ` - par ${event.total_par}` : ""}` : null;
  return [event.course_name, layout].filter(Boolean).join(" - ");
}

export function sortRegistrations(rows) {
  const statusRank = (status) => (status === "live" ? 0 : status === "scheduled" ? 1 : 2);
  return rows.slice().sort((a, b) => {
    const rankA = statusRank(a.event_status);
    const rankB = statusRank(b.event_status);
    if (rankA !== rankB) return rankA - rankB;
    const dateA = a.event_date || "";
    const dateB = b.event_date || "";
    return rankA === 1 ? dateA.localeCompare(dateB) : dateB.localeCompare(dateA);
  });
}

export function pickUpNext(events, registrations) {
  const open = Array.isArray(events) ? events : [];
  const rows = Array.isArray(registrations) ? registrations : [];
  const byId = new Map(open.map((event) => [String(event.id), event]));
  const upcoming = sortRegistrations(rows).filter((row) => row.event_status === "live" || row.event_status === "scheduled");
  if (upcoming[0]) {
    const row = upcoming[0];
    return { event: byId.get(String(row.event_id)) || eventFromRegistration(row), registration: row };
  }
  const event = open[0] || null;
  if (!event) return { event: null, registration: null };
  return { event, registration: rows.find((row) => String(row.event_id) === String(event.id)) || null };
}

export function localDateTimeValue(ms) {
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const EVENT_DAY_WINDOW_MS = 24 * 60 * 60 * 1000;
let easternDayFmt = null;

function easternCalendarDay(ms) {
  easternDayFmt ??= new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return easternDayFmt.format(new Date(ms));
}

export function isEventDayReady(event, now = Date.now()) {
  if (!event || event.status === "final" || event.status === "cancelled") return false;
  if (event.status === "live") return true;
  const raw = String(event.starts_at || event.date || "").trim();
  if (!raw) return false;
  const today = easternCalendarDay(now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw === today;
  const startMs = Date.parse(raw);
  if (!Number.isFinite(startMs)) return false;
  if (easternCalendarDay(startMs) === today) return true;
  const diff = startMs - now;
  return diff >= 0 && diff <= EVENT_DAY_WINDOW_MS;
}
