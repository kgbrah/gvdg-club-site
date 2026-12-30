import { playersMatch } from "../shared/player-identity.js";

const EASTERN = "America/New_York";
const EASTERN_YEAR_FORMAT = new Intl.DateTimeFormat("en-US", { timeZone: EASTERN, year: "numeric" });
const EASTERN_DATE_FORMAT = new Intl.DateTimeFormat("en-CA", { timeZone: EASTERN });

export function easternYear(now = new Date()) {
  const parts = EASTERN_YEAR_FORMAT.formatToParts(now);
  return Number(parts.find((part) => part.type === "year")?.value) || now.getFullYear();
}

export function easternDateOnly(now = new Date()) {
  return EASTERN_DATE_FORMAT.format(now);
}

export function dateYear(value) {
  const raw = String(value || "").trim();
  const match = raw.match(/^(\d{4})/);
  if (match) return Number(match[1]);
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.getUTCFullYear();
}

export function namesMatch(left, right) {
  return playersMatch(left, right);
}

function numberOrNull(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function inYear(value, year) {
  return dateYear(value) === year;
}

function seasonResultRows(results, casual, year) {
  const events = (Array.isArray(results) ? results : []).filter((row) => inYear(row.event_date || row.created_at, year)).map((row) => ({
    ...row,
    kind: "event",
    sort: Date.parse(row.event_date || row.created_at || "") || 0,
  }));
  const casualRows = (Array.isArray(casual) ? casual : []).filter((row) => inYear(row.finalized_at || row.created_at, year)).map((row) => ({
    ...row,
    kind: "casual",
    event_name: row.course_name || ("Casual round " + (row.round_code || "")),
    event_date: row.finalized_at || row.created_at || "",
    sort: Date.parse(row.finalized_at || row.created_at || "") || 0,
  }));
  return events.concat(casualRows).sort((a, b) => (b.sort || 0) - (a.sort || 0));
}

function seasonRounds(ratings, year, kind = "competitive") {
  const group = kind === "casual" ? ratings?.casual : ratings?.competitive;
  const rounds = Array.isArray(group?.rounds) ? group.rounds : [];
  return rounds.filter((round) => inYear(round.date, year));
}

function upcomingRegistrations(registrations, today) {
  return (Array.isArray(registrations) ? registrations : []).filter((row) => {
    const status = String(row.event_status || "").toLowerCase();
    if (status === "final" || status === "cancelled") return false;
    const date = String(row.event_date || "").slice(0, 10);
    return !date || date >= today;
  });
}

function playerStandings(leagues, memberName) {
  return (Array.isArray(leagues) ? leagues : []).map((item) => {
    const players = Array.isArray(item.standings) ? item.standings : [];
    const matches = players.flatMap((player, index) => namesMatch(player.name, memberName) ? [{ index, player }] : []);
    if (matches.length !== 1) return null;
    const { index, player } = matches[0];
    const league = item.league || {};
    return {
      leagueId: league.id ?? null,
      leagueName: league.name || "League",
      season: league.season || null,
      officialSheet: item.officialSheet === true,
      place: index + 1,
      points: numberOrNull(player.points),
      events: numberOrNull(player.events),
      wins: numberOrNull(player.wins),
      field: players.length,
    };
  }).filter(Boolean);
}

export function buildSeasonPage({
  results = [],
  casual = [],
  ratings = null,
  registrations = [],
  leagues = [],
  memberName = "",
  now = new Date(),
} = {}) {
  const year = easternYear(now);
  const today = easternDateOnly(now);
  const seasonResults = seasonResultRows(results, casual, year);
  const competitiveResults = seasonResults.filter((row) => row.kind !== "casual");
  const stroke = competitiveResults
    .map((row) => numberOrNull(row.to_par))
    .filter((value) => value != null);
  const places = competitiveResults
    .map((row) => numberOrNull(row.place))
    .filter((value) => value != null)
    .sort((a, b) => a - b);
  const rated = seasonRounds(ratings, year, "competitive").filter((round) => numberOrNull(round.rating) != null);
  const ratingValues = rated.map((round) => numberOrNull(round.rating)).filter((value) => value != null);

  return {
    year,
    rounds: competitiveResults.length,
    avgToPar: stroke.length
      ? Math.round((stroke.reduce((sum, value) => sum + value, 0) / stroke.length) * 10) / 10
      : null,
    bestFinish: places[0] ?? null,
    clubRating: ratingValues.length
      ? Math.round(ratingValues.reduce((sum, value) => sum + value, 0) / ratingValues.length)
      : null,
    ratedRounds: rated.length,
    results: seasonResults,
    upcoming: upcomingRegistrations(registrations, today),
    standings: playerStandings(leagues, memberName),
  };
}
