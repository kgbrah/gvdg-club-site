import React from "react";

import { TOKEN_KEY, requestJson, storageGet } from "./api.js";
import { applyOfficialRyderTally } from "../public-app/ryder-board-merge.js";
import { RYDER_CUP_LEAGUE_ID, fetchMergedRyderData } from "../shared/ryder-cup-data.js";
import { ActiveStandingsPanel } from "./active-standings-panel.js";
import { ClubRatings } from "./club-ratings.js";
import { CoursePersonalBestsCard } from "./course-records.js";
import { MoreLink } from "./more-link.js";
import { selectDashboardTab } from "./dashboard-shell.js";
import { formatEventDay, formatToPar } from "./format.js";
import { useMemberContext } from "./member-context.js";
import { PdgaDashboard, usePdgaStats } from "./pdga-dashboard.js";
import { PlayStatsPanel } from "./play-stats-panel.js";
import { JumpBar, RatingTrend, SkeletonBlocks, downloadCsv, seasonCsv } from "./season-charts.js";
import { buildSeasonPage } from "./season-page-model.js";
import { liveWatchHref } from "../shared/live-watch.js";
import { relClass, roundRatingOf } from "./play-page-model.js";
import { historyLocked, MembershipNeeded } from "./membership-needed.js";
import { PdgaCredit } from "../shared/pdga-credit.js";
import { lazyPanel } from "./lazy-panel.js";

const h = React.createElement;
const ScoutingReportCard = lazyPanel(() => import("./scouting-report-card.js"), "ScoutingReportCard");
const SeasonWrappedCard = lazyPanel(() => import("./season-wrapped-card.js"), "SeasonWrappedCard");

const JUMPS = [
  ["stats-tiles", "Overview"], ["stats-trend", "Trend"], ["stats-history", "History"], ["stats-scoring", "Scoring"],
  ["stats-courses", "Courses"], ["stats-leagues", "Leagues"], ["stats-results", "Results"], ["stats-ratings", "Ratings"],
];

function emptyPayload() {
  return { results: [], casual: [], ratings: null, registrations: [], leagues: [], ryderTally: undefined };
}

function fallbackUnlessAborted(error, fallback) {
  if (error?.name === "AbortError") throw error;
  return fallback;
}

// The club's own data. The Ryder Cup tally (a Google Sheets download, often the slowest call) is applied when it
// arrives, so Stats shows as soon as this is in instead of waiting on Google.
async function loadSeasonPayload(token, signal, { resultsOnly = false } = {}) {
  if (resultsOnly) {
    const resultsData = await requestJson("/my-results?all=1", { token, signal })
      .catch((error) => fallbackUnlessAborted(error, { results: [] }));
    return {
      results: Array.isArray(resultsData?.results) ? resultsData.results : [],
      casual: Array.isArray(resultsData?.casual) ? resultsData.casual : [],
      ratings: null,
      registrations: [],
      rawLeagues: [],
    };
  }
  const [resultsData, ratings, registrationData, leagueData] = await Promise.all([
    requestJson("/my-results?all=1", { token, signal }).catch((error) => fallbackUnlessAborted(error, { results: [] })),
    requestJson("/my-ratings?competitiveLimit=250&casualLimit=250&competitiveOffset=0&casualOffset=0", { token, signal }).catch((error) => fallbackUnlessAborted(error, null)),
    requestJson("/my-registrations", { token, signal }).catch((error) => fallbackUnlessAborted(error, { registrations: [] })),
    requestJson("/leagues/active", { signal }).catch((error) => fallbackUnlessAborted(error, { leagues: [] })),
  ]);
  return {
    results: Array.isArray(resultsData?.results) ? resultsData.results : [],
    casual: Array.isArray(resultsData?.casual) ? resultsData.casual : [],
    ratings,
    registrations: Array.isArray(registrationData?.registrations) ? registrationData.registrations : [],
    rawLeagues: Array.isArray(leagueData?.leagues) ? leagueData.leagues : [],
  };
}

function withRyder(payload, ryderTally) {
  return { ...payload, leagues: applyOfficialRyderTally(payload.rawLeagues, ryderTally), ryderTally };
}

function StatTile({ label, value }) {
  return h("div", { className: "doubles-quick-stat" }, [
    h("div", { className: "doubles-quick-stat-val", key: "value" }, value),
    h("div", { className: "doubles-quick-stat-label", key: "label" }, label),
  ]);
}

function placeLabel(place) {
  if (place == null) return "-";
  const value = Number(place);
  const remainder = value % 10;
  const suffix = value % 100 >= 11 && value % 100 <= 13
    ? "th"
    : remainder === 1 ? "st" : remainder === 2 ? "nd" : remainder === 3 ? "rd" : "th";
  return `${value}${suffix}`;
}

function ResultRow({ row }) {
  const casual = row.kind === "casual" || row.round_code;
  const title = casual
    ? (row.course_name || row.event_name || "Casual round")
    : (row.event_name || "Club event");
  const when = formatEventDay(row.event_date || row.finalized_at);
  const score = row.to_par != null ? formatToPar(row.to_par) : row.total != null ? String(row.total) : "-";
  const rating = roundRatingOf(row);
  const href = casual
    ? liveWatchHref({ roundCode: row.round_code })
    : (row.event_id != null ? liveWatchHref({ eventId: row.event_id }) : "events.html");
  return h("a", {
    className: "dash-event season-result",
    href,
  }, [
    h("div", { className: "dash-event-copy", key: "copy" }, [
      h("div", { className: "dash-event-name", key: "name" }, title),
      when ? h("div", { className: "dash-event-date", key: "date" }, [when, casual ? "Casual" : "", row.layout_name].filter(Boolean).join(" · ")) : null,
    ]),
    h("div", { className: "season-result-score", key: "score" }, [
      h("div", { className: "season-result-place", key: "place" }, row.place != null ? `#${row.place}` : "—"),
      h("div", { className: "season-result-par " + relClass(row.to_par), key: "par" }, score),
      rating != null ? h("div", { className: "round-rating", key: "rating", "aria-label": `Round rating ${rating}` }, String(rating)) : null,
    ]),
  ]);
}

function UpcomingRow({ row }) {
  const title = row.event_name || "Registered event";
  const when = formatEventDay(row.event_date);
  const href = row.event_id != null ? `events.html#event/${encodeURIComponent(row.event_id)}` : "events.html";
  return h("a", { className: "dash-event", href }, [
    h("div", { className: "dash-event-copy", key: "copy" }, [
      h("div", { className: "dash-event-name", key: "name" }, title),
      h("div", { className: "dash-event-date", key: "date" }, [when, row.course_name, row.division].filter(Boolean).join(" · ")),
    ]),
  ]);
}

function StandingCard({ item }) {
  const label = [item.leagueName, item.season].filter(Boolean).join(" · ");
  return h("div", { className: "dash-standings-card season-standing" }, [
    h("h4", { className: "dash-subtitle", key: "title" }, label),
    h("p", { className: "season-standing-place", key: "place" }, [
      placeLabel(item.place),
      ` of ${item.field}`,
      item.points != null ? ` · ${item.points} pts` : "",
      item.officialSheet ? " · official sheet" : "",
    ].join("")),
  ]);
}

export function MemberSeasonPage(props = {}) {
  const context = useMemberContext();
  if (historyLocked(context)) return h(MembershipNeeded, { what: props.resultsOnly ? "Your results" : "Season stats" });
  return h(SeasonPageBody, props);
}

function SeasonPageBody({ resultsOnly = false } = {}) {
  const context = useMemberContext();
  const token = storageGet(TOKEN_KEY);
  const pdgaState = usePdgaStats(resultsOnly ? null : context.pdgaNo);
  const [state, setState] = React.useState({ status: token ? "loading" : "idle", page: null, ratings: null, allResults: [], allCasual: [] });

  React.useEffect(() => {
    if (!token) {
      setState({ status: "idle", page: null, ratings: null, allResults: [], allCasual: [] });
      return undefined;
    }
    const controller = new AbortController();
    setState({ status: "loading", page: null, ratings: null, allResults: [], allCasual: [] });
    let core = null;
    let ryder;
    const show = () => {
      if (!core || controller.signal.aborted) return;
      setState({
        status: "ready",
        ratings: core.ratings,
        allResults: core.results,
        allCasual: core.casual,
        page: buildSeasonPage({ ...withRyder(core, ryder), memberName: context.name }),
      });
    };
    if (resultsOnly) {
      ryder = null;
    }
    loadSeasonPayload(token, controller.signal, { resultsOnly })
      .then((payload) => {
        core = payload;
        const hasRyder = !resultsOnly && payload.rawLeagues.some((item) => Number(item?.league?.id ?? item?.id) === RYDER_CUP_LEAGUE_ID);
        if (hasRyder) {
          fetchMergedRyderData().then((tally) => { ryder = tally; show(); }, () => { ryder = null; show(); });
        } else {
          ryder = null;
        }
        show();
      })
      .catch((error) => {
        if (error.name !== "AbortError") {
          setState({
            status: "error",
            ratings: null,
            allResults: [],
            allCasual: [],
            page: buildSeasonPage({ ...emptyPayload(), memberName: context.name }),
          });
        }
      });
    return () => controller.abort();
  }, [token, context.name, resultsOnly]);

  if (!token) return null;

  const page = state.page;
  const results = page ? h("section", { className: "player-card member-result-list", id: resultsOnly ? undefined : "stats-results", "aria-label": "Club results", key: "results" }, [
      h("h2", { className: "dash-subtitle", key: "title" }, "Club results"),
      page.results.length
        ? page.results.map((row, index) => h(ResultRow, { row, key: row.id || `${row.event_id}-${index}` }))
        : h("p", { className: "dash-note", key: "empty" }, "No rounds this season yet."),
    ]) : null;
  if (resultsOnly) return results || h("p", { className: "dash-note", role: "status" }, "Loading event results…");

  return h("div", { className: "react-season-page member-subpage member-stats", "data-react-season-page": state.status }, [
    h("div", { className: "member-section-heading", key: "top" }, [
      h("h2", { className: "my-dashboard-title", key: "title" }, page ? `${page.year} Season` : "Your season"),
      h("div", { className: "stats-actions", key: "actions" }, [
        page && page.results.length ? h("button", {
          type: "button", className: "dashboard-action", key: "export",
          onClick: () => downloadCsv(seasonCsv(page.results, roundRatingOf), `gvdg-${page.year}-rounds.csv`),
        }, "Export rounds (CSV)") : null,
        h(MoreLink, { tab: "imports", label: "Import UDisc history", className: "dashboard-action", key: "imports" }),
      ]),
    ]),
    state.status === "loading" ? h("p", { className: "dash-note", key: "loading" }, "Loading your season…") : null,
    state.status === "loading" ? h(SkeletonBlocks, { heights: [72, 72], label: "Loading season numbers", key: "tile-skel" }) : null,
    page ? h(JumpBar, { sections: JUMPS, key: "jump" }) : null,
    state.status === "ready" && !resultsOnly ? h(React.Suspense, { fallback: null, key: "wrapped" }, h(SeasonWrappedCard, {
      casual: state.allCasual,
      memberName: context.name,
      pdgaNo: context.pdgaNo,
      ratings: state.ratings,
      results: state.allResults,
    })) : null,
    state.status === "error" ? h("p", { className: "dash-note", key: "error" }, "Could not load every season number. Showing what we have.") : null,
    page ? h("div", { className: "doubles-quick-stats", id: "stats-tiles", key: "stats" }, [
      h(StatTile, { label: "Event rounds", value: String(page.rounds), key: "rounds" }),
      h(StatTile, { label: "Event avg", value: page.avgToPar == null ? "-" : formatToPar(page.avgToPar), key: "avg" }),
      h(StatTile, { label: "Best finish", value: page.bestFinish == null ? "-" : placeLabel(page.bestFinish), key: "best" }),
      h(StatTile, { label: "Avg round rating", value: page.clubRating == null ? "-" : String(page.clubRating), key: "rating" }),
    ]) : null,
    h(RatingTrend, { ratings: state.ratings, status: state.status, pdgaStats: pdgaState.stats, key: "trend" }),
    h(PlayStatsPanel, { key: "play-stats", pdgaStats: pdgaState.stats, onPdgaReload: pdgaState.reload }),
    h(CoursePersonalBestsCard, { results: state.allResults, casual: state.allCasual, key: "course-records" }),
    h("div", { className: "stats-leagues", id: "stats-leagues", key: "leagues" }, [
      h(ActiveStandingsPanel, { key: "active-standings" }),
      page?.standings.length
        ? h("div", { key: "standings" }, [
          h("h4", { className: "dash-subtitle", key: "title" }, "Your leagues"),
          page.standings.map((item, index) => h(StandingCard, { item, key: `${item.leagueId || item.leagueName}-${index}` })),
        ])
        : null,
    ]),
    page ? h("section", { className: "player-card member-result-list", "aria-label": "Coming up", key: "upcoming" }, [
      h("h2", { className: "dash-subtitle", key: "title" }, "Coming up"),
      page.upcoming.length
        ? page.upcoming.map((row, index) => h(UpcomingRow, { row, key: row.id || `${row.event_id}-${index}` }))
        : h("p", { className: "dash-note", key: "empty" }, "No upcoming registrations."),
      h("button", {
        type: "button",
        className: "dashboard-action",
        onClick: () => selectDashboardTab("events"),
        key: "register",
      }, "Register for an event"),
    ]) : null,
    results,
    h("div", { className: "stats-ratings", id: "stats-ratings", key: "ratings-wrap" }, [
      h(PdgaDashboard, { pdgaNo: context.pdgaNo, state: pdgaState, key: "pdga" }),
      h(ClubRatings, { token, key: "ratings" }),
    ]),
    !resultsOnly ? h(React.Suspense, { fallback: null, key: "scouting" }, h(ScoutingReportCard, { token })) : null,
    // Official PDGA rating, PDGA Live round ratings, event history, and Live throw/putting stats are on this page.
    h(PdgaCredit, { key: "pdga-credit" }),
  ]);
}
