// Pure, DOM-free helpers for the GVDG public events hub.
//
// No DOM, no network access here so it can run headless under `node --test`.
// These functions normalize the club Worker's REST payloads, bucket events into Live / Upcoming / Past, sort
// each bucket, group a roster by division, and format ISO dates defensively.
//
// Public API: VALID_STATUSES, VALID_TYPES, normalizeEvent, bucketEvents,
// groupPlayersByDivision, formatEventDate, formatClubDateTime, formatClubClock,
// clubCivilInstant, isoToClubWallClock, clubWallClockToIso, eventScheduleFacts,
// typeLabel, statusLabel, courseNameFor.

export const VALID_STATUSES = ['scheduled', 'live', 'final', 'cancelled'];
export const VALID_TYPES = ['tournament', 'league_round', 'fundraiser', 'meeting'];

// Human labels for the enum values the API returns. Anything unrecognized is
// passed through verbatim (still XSS-safe — it only ever lands in textContent).
const TYPE_LABELS = {
  tournament: 'Tournament',
  league_round: 'League Round',
  fundraiser: 'Fundraiser',
  meeting: 'Meeting',
};
const STATUS_LABELS = {
  scheduled: 'Scheduled',
  live: 'Live',
  final: 'Final',
  cancelled: 'Cancelled',
};
const FORMAT_LABELS = {
  stroke: 'Stroke',
  matchplay: 'Match play',
  doubles: 'Doubles',
  singles: 'Singles',
  teams: 'Teams',
  putting: 'Putting',
};

export function typeLabel(type) {
  if (type == null) return 'Event';
  return TYPE_LABELS[type] || String(type);
}

export function formatLabel(format) {
  if (format == null || format === '') return '';
  const key = String(format).toLowerCase();
  return FORMAT_LABELS[key] || String(format);
}

export function statusLabel(status) {
  if (status == null) return '';
  return STATUS_LABELS[status] || String(status);
}

// Parse an event's date defensively. The API may send a full ISO timestamp, a
// bare YYYY-MM-DD, null, or junk. Returns a Date or null (never throws).
// A bare calendar day stays a date-only value. Any timestamp without a zone is
// UTC (SQLite datetime('now')), never the viewer's local clock.
export function parseEventDate(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (DATE_ONLY.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return parseClubInstant(s);
}

// The club runs on Eastern time — show ALL wall-clock times in it regardless of the viewer's timezone.
// (America/New_York tracks EST/EDT automatically.)
export const CLUB_TIME_ZONE = 'America/New_York';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const NAIVE_INSTANT = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)$/;
const HAS_ZONE = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

/** An instant. Naive `YYYY-MM-DD HH:MM:SS` (SQLite) is UTC. A date-only value is not an instant.
 *  Zone detection is anchored at the end so the month in `2026-11-16` is not read as an offset. */
export function parseClubInstant(raw) {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const text = String(raw ?? '').trim();
  if (!text || DATE_ONLY.test(text)) return null;
  let stamp = text;
  if (!HAS_ZONE.test(text)) {
    const naive = NAIVE_INSTANT.exec(text);
    if (!naive) return null;
    stamp = `${naive[1]}T${naive[2]}Z`;
  }
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function clubCalendarDay(raw) {
  if (raw == null || raw === '') return '';
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? '' : raw.toLocaleDateString('en-CA', { timeZone: CLUB_TIME_ZONE });
  }
  const text = String(raw).trim();
  if (DATE_ONLY.test(text)) return text;
  const parsed = parseEventDate(text);
  if (!parsed) return '';
  return parsed.toLocaleDateString('en-CA', { timeZone: CLUB_TIME_ZONE });
}

export function clubToday(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: CLUB_TIME_ZONE });
}

/** YYYY-MM-DD is a Greenville calendar day, not UTC midnight. Noon UTC of that
 *  civil date is still morning in Eastern, so formatting in America/New_York
 *  cannot roll it back a day. */
export function clubCivilInstant(raw) {
  const text = String(raw == null ? '' : raw).trim();
  const match = DATE_ONLY.exec(text);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
}

const EASTERN_PARTS_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: CLUB_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function easternParts(date) {
  const parts = EASTERN_PARTS_FORMAT.formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

export function isoToClubWallClock(raw) {
  const date = parseClubInstant(raw);
  if (!date) return '';
  const parts = easternParts(date);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function clubWallClockToIso(value) {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (ms) => {
    const shown = easternParts(new Date(ms));
    const shownAsUtc = Date.UTC(
      Number(shown.year),
      Number(shown.month) - 1,
      Number(shown.day),
      Number(shown.hour),
      Number(shown.minute),
    );
    return shownAsUtc - ms;
  };
  const pass1 = targetUtc - offsetAt(targetUtc);
  const pass2 = targetUtc - offsetAt(pass1);
  return new Date(pass2).toISOString();
}

export function eventClubCalendarDay(event) {
  const source = event && typeof event === 'object' ? event : {};
  if (source.starts_at) {
    const fromStart = clubCalendarDay(source.starts_at);
    if (fromStart) return fromStart;
  }
  return clubCalendarDay(source.date);
}

/** True when a scheduled club event is before today in America/New_York.
 *  Date-only `YYYY-MM-DD` values are calendar days, not UTC midnights — comparing those
 *  Date objects to local midnight archived every Eastern "today" event. */
export function isPastClubCalendarEvent(event, now = new Date()) {
  const status = event && event.status;
  if (status === 'live') return false;
  if (status === 'final' || status === 'cancelled') return true;
  const day = eventClubCalendarDay(event);
  if (!day) return false;
  return day < clubToday(now);
}

// A UDisc import sometimes stores "League - League Nov 8th", or prefixes a league name onto an event
// name that already carries it. Show the name once. With `leagueName`, a leading
// "<League> - " is also dropped when the remainder still identifies the event.
function titleKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function stripLeaguePrefix(name, leagueName) {
  const title = String(name || '').trim();
  const league = titleKey(leagueName);
  if (!title || !league) return title;
  const match = title.match(/^(.+?)\s+[–—-]\s+(.+)$/);
  if (!match) return title;
  const lead = titleKey(match[1]);
  const rest = match[2].trim();
  if (!rest || lead !== league) return title;
  return rest;
}

export function displayEventTitle(name, leagueName) {
  const title = String(name || '').trim();
  const parts = title.split(/\s+[–—-]\s+/);
  if (parts.length < 2) return title;
  const first = parts[0].trim();
  const rest = parts.slice(1).join(' – ').trim();
  if (!first || !rest) return title;
  const lead = first.toLowerCase();
  const tail = rest.toLowerCase();
  if (tail === lead || tail.startsWith(`${lead} `)) return rest;
  return stripLeaguePrefix(title, leagueName) || title;
}

// Format a date for display. Tolerates ISO strings, Date objects and nulls.
// A bare YYYY-MM-DD is a club calendar day: pin it to noon UTC of that civil
// date, then render in Eastern so it never shifts a day backward. A full
// timestamp is a wall-clock instant: render it in club (Eastern) time.
export function formatEventDate(raw) {
  const text = raw == null ? '' : String(raw).trim();
  if (!text) return 'Date TBD';
  if (DATE_ONLY.test(text)) {
    const civil = clubCivilInstant(text);
    if (!civil) return 'Date TBD';
    try {
      return civil.toLocaleDateString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: CLUB_TIME_ZONE,
      });
    } catch (_e) {
      return text;
    }
  }
  const d = parseEventDate(raw);
  if (!d) return 'Date TBD';
  const opts = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: CLUB_TIME_ZONE, timeZoneName: 'short' };
  try {
    return d.toLocaleString([], opts);
  } catch (_e) {
    return d.toDateString();
  }
}

// Format a timestamp (ISO instant) as an Eastern-time wall clock, e.g. "Sat, Jul 4, 9:00 AM EDT".
// Used for scheduled start + registration/check-in deadlines. Returns '' for empty/invalid input.
export function formatClubDateTime(raw) {
  const d = parseClubInstant(raw);
  if (!d) return '';
  try {
    return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: CLUB_TIME_ZONE, timeZoneName: 'short' });
  } catch (_e) {
    return d.toISOString();
  }
}

export function formatClubClock(raw) {
  if (raw == null || raw === '') return '';
  const text = raw instanceof Date || typeof raw === 'number' ? '' : String(raw).trim();
  if (text && DATE_ONLY.test(text)) return '';
  const d = parseClubInstant(raw);
  if (!d) return '';
  try {
    return d.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: CLUB_TIME_ZONE, timeZoneName: 'short' });
  } catch (_e) {
    return '';
  }
}

/** Inbox and list clocks: "9:58 AM" on the same Eastern day, otherwise "Nov 16". */
export function formatClubListTime(raw, now = new Date()) {
  const date = parseClubInstant(raw);
  if (!date) return '';
  const sameDay = date.toLocaleDateString('en-US', { timeZone: CLUB_TIME_ZONE }) === now.toLocaleDateString('en-US', { timeZone: CLUB_TIME_ZONE });
  return date.toLocaleString('en-US', sameDay
    ? { hour: 'numeric', minute: '2-digit', timeZone: CLUB_TIME_ZONE }
    : { month: 'short', day: 'numeric', timeZone: CLUB_TIME_ZONE });
}

function firstTimestamp(event, keys) {
  if (!event || typeof event !== 'object') return null;
  for (const key of keys) {
    const value = event[key];
    if (value != null && String(value).trim()) return value;
  }
  return null;
}

export function eventScheduleFacts(event) {
  const day = firstTimestamp(event, ['date', 'event_date', 'starts_at', 'event_starts_at']);
  const rows = [
    { key: 'starts', label: 'Starts', raw: firstTimestamp(event, ['starts_at', 'event_starts_at']) },
    { key: 'register', label: 'Register by', raw: firstTimestamp(event, ['registration_deadline', 'event_registration_deadline']) },
    { key: 'checkin', label: 'Check-in by', raw: firstTimestamp(event, ['checkin_deadline', 'event_checkin_deadline']) },
  ];
  return rows.flatMap((row) => {
    const clock = formatClubClock(row.raw);
    if (!clock) return [];
    const instantDay = clubCalendarDay(row.raw);
    const eventDay = clubCalendarDay(day);
    const value = instantDay && eventDay && instantDay === eventDay ? clock : formatClubDateTime(row.raw);
    return value ? [{ key: row.key, label: row.label, value }] : [];
  });
}

// Normalize one raw API event into a predictable shape with safe defaults.
// Unknown status/type values are preserved (rendered verbatim) but the bucketer
// treats unknown statuses as "upcoming-ish" so nothing silently vanishes.
export function normalizeEvent(raw) {
  const ev = raw && typeof raw === 'object' ? raw : {};
  return {
    id: ev.id != null ? String(ev.id) : '',
    type: ev.type != null ? String(ev.type) : '',
    name: ev.name != null ? String(ev.name) : 'Untitled Event',
    status: ev.status != null ? String(ev.status) : 'scheduled',
    format: ev.format != null ? String(ev.format) : '',
    date: ev.date != null ? String(ev.date) : null,
    starts_at: ev.starts_at != null ? String(ev.starts_at) : null,
    registration_deadline: ev.registration_deadline != null ? String(ev.registration_deadline) : null,
    checkin_deadline: ev.checkin_deadline != null ? String(ev.checkin_deadline) : null,
    course_id: ev.course_id != null ? String(ev.course_id) : '',
    layout_id: ev.layout_id != null ? String(ev.layout_id) : '', // selected scoring layout (T4 tee-sign render)
    league_id: ev.league_id != null ? String(ev.league_id) : '',
    source: ev.source != null ? String(ev.source) : '',
    external_url: ev.external_url != null ? String(ev.external_url) : '',
    // A club-run PDGA-sanctioned event: the event page's PDGA badge (the PDGA E2E found it dropped here).
    pdga_event_id: ev.pdga_event_id != null && Number(ev.pdga_event_id) > 0 ? Number(ev.pdga_event_id) : null,
    notes: ev.notes != null ? String(ev.notes) : '',
    event_courses: normalizeEventCourses(ev.event_courses),
    // Detail payloads carry a players array; hub payloads don't.
    players: Array.isArray(ev.players) ? ev.players : [],
    _date: parseEventDate(ev.date),
  };
}

export function normalizeEventCourses(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const row = item && typeof item === 'object' ? item : {};
    return {
      course_id: row.course_id != null ? String(row.course_id) : '',
      layout_id: row.layout_id != null ? String(row.layout_id) : '',
      course_name: row.course_name != null ? String(row.course_name) : '',
      course_location: row.course_location != null ? String(row.course_location) : '',
      course_udisc_url: row.course_udisc_url != null ? String(row.course_udisc_url) : '',
      course_udisc_course_id: row.course_udisc_course_id != null ? String(row.course_udisc_course_id) : '',
      layout_name: row.layout_name != null ? String(row.layout_name) : '',
      sort_order: Number.isFinite(Number(row.sort_order)) ? Number(row.sort_order) : 0,
      total_par: Number.isFinite(Number(row.total_par)) ? Number(row.total_par) : null,
    };
  }).filter((row) => row.course_id || row.course_name);
}

// Bucket a list of raw events into { live, upcoming, past, cancelled }.
//   - live      : status === 'live'                       (highlighted in UI)
//   - upcoming  : status === 'scheduled' (or unknown)     (soonest first)
//   - past      : status === 'final'                      (most recent first)
//   - cancelled : status === 'cancelled'                  (kept out of the way)
// Events with no parseable date sort to the end of their bucket.
export function bucketEvents(rawEvents, now = new Date()) {
  const list = Array.isArray(rawEvents) ? rawEvents.map(normalizeEvent) : [];
  const live = [];
  const upcoming = [];
  const past = [];
  const cancelled = [];

  for (const ev of list) {
    if (ev.status === 'live') live.push(ev);
    else if (ev.status === 'final') past.push(ev);
    else if (ev.status === 'cancelled') cancelled.push(ev);
    else if (isPastClubCalendarEvent(ev, now)) past.push(ev);
    else upcoming.push(ev); // 'scheduled' + any unrecognized status
  }

  // Soonest-first; missing dates last.
  const ascending = (a, b) => dateRank(a, +1) - dateRank(b, +1);
  // Most-recent-first; missing dates last.
  const descending = (a, b) => dateRank(b, -1) - dateRank(a, -1);

  upcoming.sort(ascending);
  live.sort(ascending);
  past.sort(descending);
  cancelled.sort(descending);

  return { live, upcoming, past, cancelled };
}

// Sort key that always pushes date-less events to the end of their bucket,
// regardless of sort direction. `dir` is +1 for ascending, -1 for descending.
function dateRank(ev, dir) {
  if (!ev._date) return dir === +1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  return ev._date.getTime();
}

// Group an event's player roster by division, preserving first-seen order of
// both divisions and players. Players with no division fall under 'Open'.
// Returns an array of { division, players: [...] } so the caller can render
// stable, ordered sections. Non-array input yields [].
export function groupPlayersByDivision(players) {
  if (!Array.isArray(players)) return [];
  const order = [];
  const byDivision = new Map();
  for (const p of players) {
    const player = p && typeof p === 'object' ? p : {};
    const division = (player.division != null && String(player.division).trim()) || 'Open';
    if (!byDivision.has(division)) {
      byDivision.set(division, []);
      order.push(division);
    }
    byDivision.get(division).push(player);
  }
  return order.map((division) => ({ division, players: byDivision.get(division) }));
}

// Build a course_id -> course-name lookup from the /courses payload, then a
// resolver. Falls back to a friendly placeholder when the id is unknown/blank.
export function buildCourseIndex(rawCourses) {
  const index = new Map();
  if (Array.isArray(rawCourses)) {
    for (const c of rawCourses) {
      if (c && c.id != null) index.set(String(c.id), c);
    }
  }
  return index;
}

export function courseNameFor(courseIndex, courseId) {
  if (!courseId) return '';
  const course = courseIndex instanceof Map ? courseIndex.get(String(courseId)) : null;
  return course && course.name ? String(course.name) : '';
}

export function eventCourseSummary(courseIndex, event, includeLayouts = false) {
  const rows = Array.isArray(event?.event_courses) ? event.event_courses : [];
  const labels = rows.map((row) => {
    const courseName = row.course_name || courseNameFor(courseIndex, row.course_id);
    if (!courseName) return '';
    const layoutName = includeLayouts && row.layout_name ? ` (${row.layout_name})` : '';
    return `${courseName}${layoutName}`;
  }).filter(Boolean);
  if (!labels.length) return courseNameFor(courseIndex, event?.course_id);
  if (labels.length <= 2) return labels.join(' · ');
  return `${labels.slice(0, 2).join(' · ')} + ${labels.length - 2} more`;
}
