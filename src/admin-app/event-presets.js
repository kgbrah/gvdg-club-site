// Pure event creation presets, cloning helpers, and safe config cloning for Admin › New event.
import { courseRowsFromEvent, formFromEvent } from "./event-form-model.js";
import {
  addCalendarDays,
  calendarDaysBetween,
  nextWeeklyDate,
  renameForDate,
  shiftWallByDays,
} from "./repeat-draft.js";
import { parseDivisionCaps, parseDivisionEntryFees } from "../members-app/registration-utils.js";

export const EVENT_PRESETS = [
  { key: "sunday_baggers", label: "Sunday Baggers" },
  { key: "pdga_tournament", label: "PDGA Tournament" },
  { key: "putting_league", label: "Putting League" },
];

export function buildPresetDraft(presetKey, todayStr, leagues = []) {
  const safeLeagues = Array.isArray(leagues) ? leagues : [];
  const baggers = safeLeagues.find((l) => /baggers|sunday/i.test(String(l?.label || l?.name || "")));
  const putting = safeLeagues.find((l) => /putt/i.test(String(l?.label || l?.name || "")));

  if (presetKey === "sunday_baggers") {
    return {
      openPdga: false,
      patch: {
        type: "league_round",
        format: "doubles-stroke",
        handicap: false,
        status: "scheduled",
        leagueId: baggers?.id != null ? String(baggers.id) : "",
        name: "Sunday Baggers",
        date: todayStr || "",
      },
    };
  }
  if (presetKey === "pdga_tournament") {
    return {
      openPdga: true,
      patch: {
        type: "tournament",
        format: "singles-stroke",
        handicap: false,
        status: "scheduled",
        leagueId: "",
      },
    };
  }
  if (presetKey === "putting_league") {
    return {
      openPdga: false,
      patch: {
        type: "league_round",
        format: "putting",
        handicap: false,
        status: "scheduled",
        leagueId: putting?.id != null ? String(putting.id) : "",
        name: "Putting League",
        date: todayStr || "",
      },
    };
  }
  return { openPdga: false, patch: {} };
}

export function buildCloneDraft(sourceEvent, todayStr) {
  if (!sourceEvent || typeof sourceEvent !== "object") return null;
  const base = formFromEvent(sourceEvent);
  const anchor = base.date || String(base.startsAt || "").slice(0, 10);
  const rawNext = anchor ? nextWeeklyDate(anchor, todayStr) : "";
  const nextDate = rawNext && rawNext >= (todayStr || "")
    ? rawNext
    : (todayStr ? addCalendarDays(todayStr, 7) : anchor);
  const days = anchor && nextDate ? calendarDaysBetween(anchor, nextDate) : 0;
  const courseRows = courseRowsFromEvent(sourceEvent);
  return {
    sourceEventId: sourceEvent.id != null ? String(sourceEvent.id) : "",
    courseRows,
    form: {
      ...base,
      name: renameForDate(base.name, anchor, nextDate) || base.name,
      date: nextDate || base.date,
      startsAt: days ? shiftWallByDays(base.startsAt, days) : base.startsAt,
      registrationDeadline: days ? shiftWallByDays(base.registrationDeadline, days) : base.registrationDeadline,
      checkinDeadline: days ? shiftWallByDays(base.checkinDeadline, days) : base.checkinDeadline,
      status: "scheduled",
    },
  };
}

function safeJsonArray(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item || "").trim()).filter(Boolean) : [];
  } catch {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
}

/**
 * Produce a safe PUT /admin/events/:id/config payload copied from a past event.
 * Always forces registration_open: false so cloned drafts never open signup prematurely.
 */
export function sanitizeClonedConfig(rawConfig) {
  const cfg = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
  let liveScoringConfig = cfg.liveScoringConfig;
  if (!liveScoringConfig && typeof cfg.live_scoring_config === "string" && cfg.live_scoring_config.trim()) {
    try { liveScoringConfig = JSON.parse(cfg.live_scoring_config); } catch { liveScoringConfig = undefined; }
  }
  const intOrNull = (val) => {
    if (val == null || val === "") return null;
    const n = Math.round(Number(val));
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  return {
    entry_fee_cents: intOrNull(cfg.entry_fee_cents),
    ctp_fee_cents: intOrNull(cfg.ctp_fee_cents),
    ace_fee_cents: intOrNull(cfg.ace_fee_cents),
    play_format: typeof cfg.play_format === "string" && cfg.play_format.trim() ? cfg.play_format.trim() : null,
    divisions: safeJsonArray(cfg.divisions),
    division_entry_fees: parseDivisionEntryFees(cfg.division_entry_fees),
    division_caps: parseDivisionCaps(cfg.division_caps),
    teams: safeJsonArray(cfg.teams),
    ...(liveScoringConfig && typeof liveScoringConfig === "object" ? { liveScoringConfig } : {}),
    registration_open: false,
  };
}
