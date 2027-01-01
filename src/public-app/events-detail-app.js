import React from "react";
import { KarmaChip } from "../shared/karma.js";
import { ChevronLeft, FileText, Share2 } from "lucide-react";

import {
  formatClubDateTime,
  formatEventDate,
  formatLabel,
  statusLabel,
  typeLabel,
  displayEventTitle,
} from "../shared/events-model.js";
import { liveWatchHref } from "../shared/live-watch.js";
import { unawardedLiveCtps } from "../shared/live-pots-model.js";
import { displayMatchStatus } from "../shared/match-status.js";
import { UDiscExportDetails, udiscDeepLink } from "../shared/udisc-export.js";
import { useEventsEventDetail } from "./events-detail-data.js";
import { EventRegistrationPanel } from "./events-registration-app.js";
import { EventLiveChat } from "./events-live-chat.js";
import { EventFieldRoster } from "../shared/event-field-roster.js";
import { LiveStandings } from "./live-standings.js";
import { EventCalendarButton, EventShareButton } from "./events-actions.js";
import { countdownLabel, countdownParts, relativeEventWhen } from "../shared/events-display.js";
import { SIGNUP_LINK } from "../shared/outside-link.js";
import { DonateDollar } from "../shared/donate-prompt.js";
import { formatEntryFeeLabel } from "../members-app/registration-utils.js";
import { PdgaCredit, PdgaLink, pdgaEventHref } from "../shared/pdga-credit.js";
import { PdgaLivePanel } from "./pdga-live-panel.js";
import { buildEventJsonLd, serializeJsonLd, syncEventJsonLd } from "../shared/seo-jsonld.js";
import { eventResultsSharePost } from "../shared/blog-share-card.js";
import { ShareCardDialog } from "../shared/share-card-dialog.js";
import { CourseConditionAlert } from "../shared/course-condition-alert.js";
import { matchEventCourseCondition, useRecentCourseConditions } from "../shared/course-conditions-model.js";
import { publicApiBase } from "./public-api.js";

const h = React.createElement;
const WeatherStrip = React.lazy(() => import("../score-app/weather-strip.js").then((m) => ({ default: m.WeatherStrip })));
const TeeSignGroup = React.lazy(() => import("./events-tee-signs-grid.js").then((m) => ({ default: m.TeeSignGroup })));

function cleanClassName(value) {
  return String(value || "").replace(/[^a-z0-9_-]/gi, "");
}

function safeHref(raw) {
  if (!raw) return "";
  const value = String(raw);
  if (value.startsWith("#")) return value;
  try {
    const url = new URL(value, window.location.href);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function cellText(value, fallback = "0") {
  return value == null || value === "" ? fallback : String(value);
}

function fmtToPar(value) {
  const n = Number(value) || 0;
  return n === 0 ? "E" : n > 0 ? `+${n}` : String(n);
}

function parseJson(raw, fallback = null) {
  if (raw == null || raw === "") return fallback;
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function parseMatchResult(raw) {
  const match = parseJson(raw, null);
  return match && match.status ? match : null;
}

function Badge({ className = "", text }) {
  return h("span", { className: `badge ${className}`.trim() }, text || "");
}

function BackButton() {
  function backToHub() {
    window.location.hash = "";
  }

  return h("button", { className: "back-link", onClick: backToHub, type: "button" }, [h(ChevronLeft, { "aria-hidden": "true", className: "back-link-icon", key: "icon", size: 16 }), "All events"]);
}

function DetailFact({ label, value }) {
  if (value == null || value === "") return null;
  return h("div", { className: "detail-fact" }, [
    h("div", { className: "label", key: "label" }, label),
    h("div", { className: "value", key: "value" }, value),
  ]);
}

function ExternalLink({ href, text, signup = false }) {
  const clean = safeHref(href);
  if (!clean) return null;
  return h("a", { href: clean, ...(signup ? SIGNUP_LINK : { rel: "noopener noreferrer", target: "_blank" }) }, text);
}

function fee(cents) {
  return `$${((Number(cents) || 0) / 100).toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: Number(cents) % 100 ? 2 : 0 })}`;
}

function DetailFacts({ course, courseSummary, event }) {
  const udiscHref = course && safeHref(course.udisc_url);
  const courseName = course && course.name ? String(course.name) : "";
  const venueText = courseSummary || courseName;
  const hasMultipleVenues = Array.isArray(event.event_courses) && event.event_courses.length > 1;
  const externalHref = safeHref(event.external_url);

  return h("div", { className: "detail-facts" }, [
    h(DetailFact, { key: "when", label: "When", value: event.starts_at ? formatClubDateTime(event.starts_at) : formatEventDate(event.date) }),
    event.registration_deadline
      ? h(DetailFact, {
        key: "registration",
        label: "Registration closes",
        value: formatClubDateTime(event.registration_deadline),
      })
      : null,
    event.checkin_deadline
      ? h(DetailFact, {
        key: "checkin",
        label: "Check-in closes",
        value: formatClubDateTime(event.checkin_deadline),
      })
      : null,
    event.format ? h(DetailFact, { key: "format", label: "Format", value: [formatLabel(event.format), event.play_format ? formatLabel(event.play_format) : ""].filter(Boolean).join(" · ") }) : null,
    Array.isArray(event.divisions) && event.divisions.length
      ? h(DetailFact, { key: "divisions", label: "Divisions", value: event.divisions.join(" · ") })
      : null,
    event.status === "scheduled" || event.status === "live"
      ? h(DetailFact, { key: "fee", label: "Entry", value: [formatEntryFeeLabel(event), event.ctp_fee_cents ? `CTP ${fee(event.ctp_fee_cents)}` : ""].filter(Boolean).join(" + ") })
      : null,
    event.status === "scheduled" && Array.isArray(event.field) && event.field.length
      ? h(DetailFact, { key: "field", label: "Field", value: `${event.field.length} registered` })
      : null,
    venueText
      ? h(DetailFact, {
        key: "course",
        label: hasMultipleVenues ? "Courses / layouts" : "Course",
        value: udiscHref && !hasMultipleVenues
          ? h(React.Fragment, null, [
            `${venueText} `,
            h(ExternalLink, { href: udiscHref, key: "link", text: "(UDisc)" }),
          ])
          : venueText,
      })
      : null,
    externalHref
      ? h(DetailFact, {
        key: "external",
        label: "More info",
        value: h(ExternalLink, { href: externalHref, text: "External link", signup: true }),
      })
      : null,
    // A PDGA-sanctioned event: its pdga.com page, and PDGA's attribution (their data: the event's name and details).
    event.pdga_event_id
      ? h(DetailFact, {
        key: "pdga",
        label: "PDGA",
        value: h(PdgaLink, { href: pdgaEventHref(event.pdga_event_id) }, `Event #${event.pdga_event_id} on pdga.com`),
      })
      : null,
    event.pdga_event_id ? h(PdgaCredit, { key: "pdga-credit" }) : null,
  ]);
}

function keepScoreHref(data) {
  const event = data.event || {};
  let href = `score.html?event=${encodeURIComponent(event.id || "")}`;
  if (!data.memberToken && data.guestReg && data.guestReg.guestToken) {
    href += `&gt=${encodeURIComponent(data.guestReg.guestToken)}`;
  }
  return href;
}

function LivePanel({ data }) {
  const snapshot = data.liveSnapshot || null;
  const liveCtps = unawardedLiveCtps(snapshot && snapshot.liveCtps, data.extras && data.extras.ctps);
  const canScore = Boolean(data.memberToken || (data.guestReg && data.guestReg.guestToken));
  return h(React.Fragment, null, [
    h("div", { className: "live-banner", key: "banner" }, [
      h("span", { className: "live-dot", key: "dot" }),
      h("span", { key: "label" }, "Live scoring in progress"),
      h("span", { className: "lb-conn", key: "connection" }, data.liveConnection || "Connecting"),
    ]),
    h("div", { className: "event-actions", key: "actions" }, [
      h("a", { className: "btn-watch-live", href: liveWatchHref({ eventId: data.event && data.event.id }), key: "watch" }, "Watch live"),
      canScore
        ? h("a", { className: "btn-keep-score", href: keepScoreHref(data), key: "score" }, "Keep score for my card")
        : null,
    ]),
    snapshot && snapshot.weather
      ? h("div", { className: "live-weather", key: "weather" }, h(React.Suspense, { fallback: null }, h(WeatherStrip, { title: "Round weather", weather: snapshot.weather })))
      : null,
    liveCtps.length
      ? h("ul", { className: "extras-list", key: "live-ctps" }, liveCtps.map((ctp) => {
        const leaderPlayer = ctp.leaderPlayerIndex != null
          ? snapshot?.players?.find((player) => player.index === ctp.leaderPlayerIndex)
          : null;
        const leaderKarmaKey = ctp.karmaKey || leaderPlayer?.karmaKey || "";
        return h("li", { key: ctp.id || ctp.hole }, [
          `CTP hole ${ctp.hole}${ctp.division ? ` (${ctp.division})` : ""} · Leader: ${ctp.leaderName}`,
          h(KarmaChip, { karmaKey: leaderKarmaKey, key: "karma" }),
        ]);
      }))
      : null,
    h(LiveStandings, { key: "standings", snapshot }),
    h(EventLiveChat, {
      apiBase: data.apiBase || "",
      eventId: data.event && data.event.id,
      key: "chat",
      memberName: data.memberName || "",
      memberToken: data.memberToken || "",
    }),
  ]);
}

function scorecardUsesPoints(results) {
  return results.some((result) => {
    const card = parseJson(result && result.scorecard, []);
    return Array.isArray(card) && card.some((hole) => Number(hole && hole.points) > 1);
  });
}

function fmtBreakdown(raw) {
  const breakdown = parseJson(raw, {}) || {};
  const parts = [];
  const add = (key, label) => {
    const value = Number(breakdown[key]) || 0;
    if (value) parts.push(`${value} ${label}${value > 1 ? "s" : ""}`);
  };
  add("aces", "ace");
  add("eagles", "eagle");
  add("birdies", "birdie");
  add("pars", "par");
  add("bogeys", "bogey");
  add("doubles_plus", "dbl+");
  return parts.join(" · ");
}

function FinalResults({ course, data, event }) {
  const [shareOpen, setShareOpen] = React.useState(false);
  const [recapSlug, setRecapSlug] = React.useState("");
  const rawResults = data.finalResults;
  const results = Array.isArray(rawResults) ? rawResults : [];
  const loaded = data.finalResultsLoaded === true;
  const eventId = event && event.id != null ? event.id : null;
  const apiBase = data?.apiBase || publicApiBase();

  React.useEffect(() => {
    setRecapSlug("");
    if (!loaded || !results.length || eventId == null || !apiBase) return undefined;
    const controller = new AbortController();
    fetch(`${apiBase}/blog/posts?event_id=${encodeURIComponent(String(eventId))}&limit=1`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (controller.signal.aborted) return;
        const first = Array.isArray(body?.posts) ? body.posts[0] : null;
        if (first && first.slug && first.visibility !== "card") setRecapSlug(String(first.slug));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiBase, eventId, loaded, results.length]);

  const matchplay = results.some((result) => parseMatchResult(result && result.match_result));
  const putting = event && event.format === "putting";
  const weighted = putting && scorecardUsesPoints(results);
  const columns = matchplay ? ["Pos", "Player", "Match", "Scoring"] : putting ? ["Pos", "Player", weighted ? "Points" : "Makes"] : ["Pos", "Player", "Total", "To Par", "Scoring"];
  const udiscCourseId = course && course.udisc_course_id;
  const addable = results.filter((result) => result && result.scorecard);
  const canExportToUdisc = Boolean(udiscDeepLink(udiscCourseId) && addable.length);
  const sharePost = React.useMemo(() => {
    if (!loaded || !Array.isArray(rawResults) || !rawResults.length || !event) return null;
    const shareRows = rawResults.map((row) => {
      const match = parseMatchResult(row && row.match_result);
      return match ? { ...row, matchLabel: displayMatchStatus(match) } : row;
    });
    return eventResultsSharePost(
      { ...event, displayName: displayEventTitle(event.name || "Event", event.league_name), weightedPutting: weighted },
      course,
      shareRows,
    );
  }, [course, event, loaded, rawResults, weighted]);

  return h("section", { "data-react-events-final-results": "true" }, [
    h("div", { className: "final-results-head", key: "head" }, [
      h("h3", { className: "roster-title", key: "title" }, "Final results"),
      recapSlug || sharePost ? h("div", { className: "final-results-actions", key: "actions" }, [
        recapSlug ? h("a", {
          className: "event-action-btn",
          "data-results-recap-link": recapSlug,
          href: `gvdg-blog.html#story/${encodeURIComponent(recapSlug)}`,
          key: "recap",
        }, [
          h(FileText, { "aria-hidden": "true", key: "i", size: 15 }),
          " Read recap",
        ]) : null,
        sharePost ? h("button", {
          className: "event-action-btn",
          "data-results-share-open": "true",
          key: "share",
          onClick: () => setShareOpen(true),
          type: "button",
        }, [
          h(Share2, { "aria-hidden": "true", key: "i", size: 15 }),
          " Share results",
        ]) : null,
      ]) : null,
    ]),
    !loaded
      ? h("p", { className: "lb-empty", key: "loading" }, "Loading results.")
      : !results.length
        ? h("p", { className: "lb-empty", key: "empty" }, "Results not posted yet.")
        : h("div", { className: "lb-wrap", key: "table" }, h("table", { className: "lb-table" }, [
          h("thead", { key: "head" }, h("tr", null, columns.map((label) => h("th", { key: label }, label)))),
          h("tbody", { key: "body" }, results.map((result, index) => {
            const match = parseMatchResult(result && result.match_result);
            const toPar = Number(result && result.to_par) || 0;
            const scoringGroup = parseJson(result && result.scoring_group, null);
            const scoringLabel = scoringGroup && scoringGroup.label ? String(scoringGroup.label) : "";
            const name = cellText(result && result.name, "Player");
            return h("tr", { key: `${result && result.place}|${name}|${index}` }, [
              h("td", { className: "lb-pos", key: "pos" }, result && result.place != null ? String(result.place) : "-"),
              h("td", { className: "lb-name", key: "name" }, [
                name,
                h(KarmaChip, { key: "karma", memberId: result && result.member_id }),
                scoringLabel ? h("span", { className: "lb-members", key: "group" }, ` · ${scoringLabel}`) : null,
              ]),
              matchplay
                ? h("td", { className: "lb-match", key: "match" }, match ? displayMatchStatus(match) : "-")
                : h("td", { key: "total" }, result && result.total != null ? String(result.total) : "-"),
              matchplay || putting ? null : h("td", {
                className: `lb-topar${toPar < 0 ? " under" : toPar > 0 ? " over" : ""}`,
                key: "to-par",
              }, result && result.to_par != null ? fmtToPar(result.to_par) : "-"),
              putting ? null : h("td", { className: "res-chips", key: "breakdown" }, fmtBreakdown(result && result.breakdown)),
            ]);
          })),
        ])),
    canExportToUdisc && !putting
      ? h("div", { className: "udisc-export-section", key: "udisc" }, [
        h("h4", { className: "roster-title", key: "title" }, "Add your round to UDisc"),
        addable.map((result, index) => h(UDiscExportDetails, {
          courseId: udiscCourseId,
          key: `${result.name}|${index}`,
          label: result && result.name ? `Add ${result.name} to UDisc` : "Add to UDisc",
          scorecard: result && result.scorecard,
        })),
      ])
      : null,
    sharePost ? h(ShareCardDialog, {
      dialogTitle: "Share results card",
      imageAltPrefix: "Results card for",
      key: "share-dialog",
      onClose: () => setShareOpen(false),
      open: shareOpen,
      post: sharePost,
    }) : null,
  ]);
}

function EventExtras({ extras }) {
  const ctps = extras && Array.isArray(extras.ctps) ? extras.ctps : [];
  const acePot = extras && extras.acePot ? extras.acePot : null;
  const money = (cents) => `$${((Number(cents) || 0) / 100).toLocaleString()}`;
  const blocks = [];

  if (ctps.length) {
    blocks.push(h("h3", { className: "roster-title", key: "ctps-title" }, "CTPs (closest to pin)"));
    blocks.push(h("ul", { className: "extras-list", key: "ctps" }, ctps.map((ctp, index) => {
      const bits = [
        `Hole ${cellText(ctp.hole, "-")}`,
        ctp.division ? `(${ctp.division})` : "",
        ctp.prize ? String(ctp.prize) : "",
        ctp.winner_name ? `Winner: ${ctp.winner_name}` : "",
      ].filter(Boolean);
      return h("li", { key: `${ctp.hole}|${index}` }, [bits.join(" · "), ctp.winner_name ? h(KarmaChip, { key: "karma", memberId: ctp.winner_member_id }) : null]);
    })));
  }

  if (acePot && ((Number(acePot.total_cents) || 0) > 0 || (acePot.status && acePot.status !== "active"))) {
    let text;
    if (acePot.status === "paid_out") text = `Paid out${acePot.winner_name ? ` to ${acePot.winner_name}` : ""}`;
    else if (acePot.status === "carried") text = `${money(acePot.total_cents)} carried to the next event`;
    else text = `${money(acePot.total_cents)} in the pot${acePot.contributors ? ` (${acePot.contributors} in)` : ""}`;
    blocks.push(h("h3", { className: "roster-title", key: "ace-title" }, "Ace pot"));
    blocks.push(h("p", { className: "detail-notes", key: "ace" }, [text,
      acePot.status === "paid_out" && acePot.winner_name ? h(KarmaChip, { key: "karma", memberId: acePot.winner_member_id }) : null]));
  }

  return blocks.length ? h(React.Fragment, null, blocks) : null;
}

function TeeSigns({ apiBase, teeSigns }) {
  const [expanded, setExpanded] = React.useState(false);
  const holes = teeSigns && Array.isArray(teeSigns.holes) ? teeSigns.holes : [];
  if (!holes.length) return null;
  const layout = teeSigns.layout || null;
  const courseName = teeSigns.courseName || "";

  const groups = [];
  for (let start = 0; start < holes.length; start += 6) groups.push(holes.slice(start, start + 6));
  return h("details", {
    className: "event-tee-signs", open: expanded, onToggle: (event) => setExpanded(event.currentTarget.open),
  }, [
    h("summary", { key: "summary" }, [
      h("span", { key: "title" }, "Tee signs and hole maps"),
      h("small", { key: "count" }, [layout?.name, holes.length + (holes.length === 1 ? " hole" : " holes")].filter(Boolean).join(" · ")),
    ]),
    expanded
      ? h(React.Suspense, { fallback: h("p", { className: "detail-notes", role: "status" }, "Loading hole maps…"), key: "groups" },
        groups.map((group, index) => h(TeeSignGroup, {
          apiBase, courseName, layout, holes: group, first: index === 0, key: group[0].hole,
        })))
      : null,
  ]);
}

function DetailWhen({ course, event }) {
  const scheduled = event.status === "scheduled";
  const relative = scheduled ? relativeEventWhen(event) : "";
  const count = scheduled ? countdownLabel(countdownParts(event)) : "";
  const calendarEvent = { ...event, course_name: course && course.name ? course.name : "" };
  const externalHref = safeHref(event.external_url);
  const line = [relative, count ? `starts in ${count}` : ""].filter(Boolean).join(" \u00b7 ");
  return h("div", { className: "detail-when" }, [
    line ? h("p", { className: "detail-when-line", key: "when" }, line) : null,
    h("div", { className: "detail-actions", key: "actions" }, [
      scheduled ? h(EventCalendarButton, { event: calendarEvent, key: "ics" }) : null,
      h(EventShareButton, { event, key: "share" }),
      externalHref ? h("a", { className: "event-action-btn", href: externalHref, key: "ext", ...SIGNUP_LINK }, "Event page") : null,
    ]),
  ]);
}

function PlayerRoster({ event }) {
  const field = Array.isArray(event.field) && event.field.length ? event.field : (Array.isArray(event.players) ? event.players : []);
  return h(EventFieldRoster, { players: field });
}

export function EventsEventDetailApp() {
  const data = useEventsEventDetail();
  const detailEvent = data?.event || null;
  const detailCourse = data?.course || null;
  const activeConditionEvent = Boolean(detailEvent && (detailEvent.status === "scheduled" || detailEvent.status === "live"));
  const conditions = useRecentCourseConditions(data?.apiBase || publicApiBase(), { enabled: activeConditionEvent });
  const conditionAlert = activeConditionEvent ? matchEventCourseCondition(detailEvent, conditions, detailCourse) : null;
  const jsonLdText = React.useMemo(() => {
    const payload = buildEventJsonLd(detailEvent, detailCourse);
    return payload ? serializeJsonLd(payload) : "";
  }, [detailEvent, detailCourse]);
  React.useEffect(() => syncEventJsonLd(jsonLdText), [jsonLdText]);
  if (!data) return null;
  const event = data.event || {};
  const course = data.course || null;
  const typeClass = cleanClassName(event.type);
  const statusClass = cleanClassName(event.status);

  return h(React.Fragment, null, [
    h(BackButton, { key: "back" }),
    h("article", { className: "detail-card", key: "card", "data-react-events-event-detail": "true" }, [
      h("div", { className: "detail-head", key: "head" }, [
        event.type ? h(Badge, { className: `type-badge ${typeClass}`, key: "type", text: typeLabel(event.type) }) : null,
        event.pdga_event_id ? h(Badge, { className: "type-badge pdga-badge", key: "pdga", text: "PDGA" }) : null,
        event.status === "live"
          ? h("span", { className: "detail-live-pill", key: "status" }, [h("span", { className: "live-dot", key: "dot" }), "Live"])
          : event.status ? h(Badge, { className: `status-badge ${statusClass}`, key: "status", text: statusLabel(event.status) }) : null,
        h("h1", { className: "detail-title", key: "title" },
          event.pdga_event_id
            ? h(PdgaLink, { href: pdgaEventHref(event.pdga_event_id) }, displayEventTitle(event.name || "Event", event.league_name))
            : displayEventTitle(event.name || "Event", event.league_name)),
      ]),
      conditionAlert ? h(CourseConditionAlert, { condition: conditionAlert, key: "condition" }) : null,
      h(DetailWhen, { course, event, key: "when" }),
      event.status === "live" ? h(LivePanel, { data, key: "live" }) : null,
      event.status === "final" ? h(FinalResults, { course, data, event, key: "final" }) : null,
      // A finished club event's results: $1 for the club, or No thanks (remembered for this event).
      event.status === "final" ? h(DonateDollar, { key: "donate", promptKey: "event:" + event.id, className: "event-donate",
        text: "Thanks for playing! Chip in $1 to help the club run events like this one?" }) : null,
      event.pdga_event_id && event.status !== "live"
        ? h(PdgaLivePanel, { apiBase: data.apiBase || "", key: `pdga-live-${event.pdga_event_id}`, pdgaEventId: event.pdga_event_id })
        : null,
      h(DetailFacts, { course, courseSummary: data.courseSummary, event, key: "facts" }),
      event.notes ? h("div", { className: "detail-notes", key: "notes" }, String(event.notes)) : null,
      event.status === "scheduled" || (event.pdga_event_id && event.status === "live")
        ? h(EventRegistrationPanel, { eventId: event.id, event, key: "register" })
        : null,
      h(PlayerRoster, { event, key: "players" }),
      h(EventExtras, { extras: data.extras, key: "extras" }),
      h(TeeSigns, { apiBase: data.apiBase || "", key: "tee-signs", teeSigns: data.teeSigns }),
    ]),
  ]);
}
