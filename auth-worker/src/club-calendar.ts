// Public RFC 5545 subscribable club calendar feed (GET /events/calendar.ics).
// Strictly public fields only: zero emails, phones, member IDs, or GPS coordinates.

import { easternMonthDay } from "./membership-year.js";

const MAX_VEVENTS = 200;
const LOOKBACK_DAYS = 30;
const DEFAULT_SITE_ORIGIN = "https://gvdgclub.com";
const UTF8_ENCODER = new TextEncoder();

export interface CalendarEventCourseRow {
  course_name?: string | null;
  layout_name?: string | null;
}

export interface CalendarEventRow {
  id?: number | string | null;
  name?: string | null;
  type?: string | null;
  status?: string | null;
  date?: string | null;
  starts_at?: string | null;
  course_name?: string | null;
  layout_name?: string | null;
  event_courses?: readonly CalendarEventCourseRow[] | null;
  notes?: string | null;
}

export interface CalendarWorkdayRow {
  id?: number | string | null;
  title?: string | null;
  description?: string | null;
  location_name?: string | null;
  workday_date?: string | null;
  start_time?: string | null;
  karma_reward?: number | null;
  status?: string | null;
}

export interface CalendarMeetingRow {
  id?: number | string | null;
  date?: string | null;
  title?: string | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatIsoDay(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

function compactDay(isoDay: string): string {
  return isoDay.replace(/-/g, "");
}

function addDaysToIso(isoDay: string, days: number): string {
  const year = Number(isoDay.slice(0, 4));
  const month = Number(isoDay.slice(5, 7));
  const day = Number(isoDay.slice(8, 10));
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return formatIsoDay(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function easternDateOffset(now: Date, offsetDays: number): string {
  const { year, month, day } = easternMonthDay(now);
  return addDaysToIso(formatIsoDay(year, month, day), offsetDays);
}

function icsTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function icsEscape(value: unknown): string {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** Fold any RFC 5545 content line exceeding 75 UTF-8 octets without splitting multi-byte code points. */
export function foldIcsLine(line: string): string {
  if (UTF8_ENCODER.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const chBytes = UTF8_ENCODER.encode(ch).length;
    if (bytes + chBytes > limit && current) {
      parts.push(current);
      current = ` ${ch}`;
      bytes = 1 + chBytes;
      limit = 75;
    } else {
      current += ch;
      bytes += chBytes;
    }
  }
  if (current) parts.push(current);
  return parts.join("\r\n");
}

function validIsoDay(raw: unknown): string | null {
  const text = String(raw ?? "").trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return text;
}

function parseTimedInstant(raw: unknown): Date | null {
  const text = String(raw ?? "").trim();
  if (!text || /^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const dt = new Date(text);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function cleanOrigin(raw: string): string {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : DEFAULT_SITE_ORIGIN;
}

function pushEventLines(
  lines: string[],
  stamp: string,
  ev: { uid: string; summary: string; startLine: string; endLine: string; location?: string; description?: string; url?: string },
) {
  lines.push("BEGIN:VEVENT");
  lines.push(`UID:${icsEscape(ev.uid)}`);
  lines.push(`DTSTAMP:${stamp}`);
  lines.push(ev.startLine);
  lines.push(ev.endLine);
  lines.push(`SUMMARY:${icsEscape(ev.summary)}`);
  if (ev.location) lines.push(`LOCATION:${icsEscape(ev.location)}`);
  if (ev.description) lines.push(`DESCRIPTION:${icsEscape(ev.description)}`);
  if (ev.url) lines.push(`URL:${icsEscape(ev.url)}`);
  lines.push("END:VEVENT");
}

function eventLocation(ev: CalendarEventRow): string {
  const directCourse = String(ev.course_name ?? "").trim();
  const directLayout = String(ev.layout_name ?? "").trim();
  if (directCourse || directLayout) {
    return [directCourse, directLayout].filter(Boolean).join(" - ");
  }
  const rows = Array.isArray(ev.event_courses) ? ev.event_courses : [];
  const populated = rows
    .map((row) => ({
      course: String(row?.course_name ?? "").trim(),
      layout: String(row?.layout_name ?? "").trim(),
    }))
    .filter((row) => row.course || row.layout);
  if (!populated.length) return "";
  if (populated.length === 1) {
    return [populated[0]!.course, populated[0]!.layout].filter(Boolean).join(" - ");
  }
  const uniqueCourses: string[] = [];
  for (const row of populated) {
    if (row.course && !uniqueCourses.includes(row.course)) uniqueCourses.push(row.course);
  }
  if (uniqueCourses.length > 1) return uniqueCourses.join(" / ");
  return [populated[0]!.course, populated[0]!.layout].filter(Boolean).join(" - ");
}

function eventTypeLabel(raw: unknown): string {
  const text = String(raw ?? "").trim().toLowerCase();
  if (text === "tournament") return "Tournament";
  if (text === "league_round") return "League round";
  if (text === "fundraiser") return "Fundraiser";
  if (text === "meeting") return "Club meeting";
  return "Club event";
}

export function buildClubCalendarIcs({
  events = [],
  workdays = [],
  meetings = [],
  now = new Date(),
  siteOrigin = DEFAULT_SITE_ORIGIN,
}: {
  events?: readonly CalendarEventRow[];
  workdays?: readonly CalendarWorkdayRow[];
  meetings?: readonly CalendarMeetingRow[];
  now?: Date;
  siteOrigin?: string;
} = {}): string {
  const origin = cleanOrigin(siteOrigin);
  const cutoff = easternDateOffset(now, -LOOKBACK_DAYS);
  const stamp = icsTimestamp(now);

  type Entry = {
    sortKey: string;
    uid: string;
    summary: string;
    startLine: string;
    endLine: string;
    location?: string;
    description?: string;
    url?: string;
  };
  const entries: Entry[] = [];

  for (const ev of events) {
    if (!ev || ev.id == null) continue;
    const status = String(ev.status ?? "").toLowerCase();
    if (status === "cancelled") continue;
    const name = String(ev.name ?? "").trim();
    if (!name) continue;
    const day = validIsoDay(ev.date) ?? validIsoDay(ev.starts_at);
    if (!day || day < cutoff) continue;
    const timed = parseTimedInstant(ev.starts_at);
    const location = eventLocation(ev);
    const url = `${origin}/events.html#event/${encodeURIComponent(String(ev.id))}`;
    const note = String(ev.notes ?? "").trim().slice(0, 300);
    const description = [eventTypeLabel(ev.type), note, url].filter(Boolean).join("\n");
    if (timed) {
      const end = new Date(timed.getTime() + 4 * 60 * 60 * 1000);
      entries.push({
        sortKey: timed.toISOString(),
        uid: `gvdg-event-${String(ev.id)}@gvdgclub.com`,
        summary: name,
        startLine: `DTSTART:${icsTimestamp(timed)}`,
        endLine: `DTEND:${icsTimestamp(end)}`,
        location,
        description,
        url,
      });
    } else {
      const start = compactDay(day);
      const end = compactDay(addDaysToIso(day, 1));
      entries.push({
        sortKey: `${day}T00:00:00Z`,
        uid: `gvdg-event-${String(ev.id)}@gvdgclub.com`,
        summary: name,
        startLine: `DTSTART;VALUE=DATE:${start}`,
        endLine: `DTEND;VALUE=DATE:${end}`,
        location,
        description,
        url,
      });
    }
  }

  for (const wd of workdays) {
    if (!wd || wd.id == null) continue;
    const status = String(wd.status ?? "").toLowerCase();
    if (status !== "open" && status !== "active") continue;
    const title = String(wd.title ?? "").trim();
    const day = validIsoDay(wd.workday_date);
    if (!title || !day || day < cutoff) continue;
    const url = `${origin}/gvdg-members.html#home`;
    const descParts = [
      wd.start_time ? `Start: ${String(wd.start_time).trim()}` : "",
      Number(wd.karma_reward) > 0 ? `Reward: +${Number(wd.karma_reward)} karma` : "",
      wd.description ? String(wd.description).trim().slice(0, 300) : "",
      url,
    ].filter(Boolean);
    entries.push({
      sortKey: `${day}T01:00:00Z`,
      uid: `gvdg-workday-${String(wd.id)}@gvdgclub.com`,
      summary: `Workday: ${title}`,
      startLine: `DTSTART;VALUE=DATE:${compactDay(day)}`,
      endLine: `DTEND;VALUE=DATE:${compactDay(addDaysToIso(day, 1))}`,
      location: String(wd.location_name ?? "").trim(),
      description: descParts.join("\n"),
      url,
    });
  }

  for (const mt of meetings) {
    if (!mt || mt.id == null) continue;
    const title = String(mt.title ?? "").trim();
    const day = validIsoDay(mt.date);
    if (!title || !day || day < cutoff) continue;
    const url = `${origin}/events.html`;
    entries.push({
      sortKey: `${day}T02:00:00Z`,
      uid: `gvdg-meeting-${String(mt.id)}@gvdgclub.com`,
      summary: `Club Meeting: ${title}`,
      startLine: `DTSTART;VALUE=DATE:${compactDay(day)}`,
      endLine: `DTEND;VALUE=DATE:${compactDay(addDaysToIso(day, 1))}`,
      description: `Greenville Disc Golf Club meeting\n${url}`,
      url,
    });
  }

  entries.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || a.uid.localeCompare(b.uid));
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Greenville Disc Golf Club//Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Greenville Disc Golf Club",
    "X-WR-TIMEZONE:America/New_York",
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-PUBLISHED-TTL:PT6H",
  ];
  for (const entry of entries.slice(0, MAX_VEVENTS)) {
    pushEventLines(lines, stamp, entry);
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
