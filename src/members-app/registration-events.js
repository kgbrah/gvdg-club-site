import React from "react";

import { formatLabel } from "../shared/events-model.js";
import { EventScheduleFacts } from "../shared/event-schedule.js";
import { EventFieldRoster } from "../shared/event-field-roster.js";
import { AddToCalendarButton } from "../shared/add-to-calendar.js";
import { calendarEventFromClub } from "../shared/event-calendar.js";
import { PdgaCredit } from "../shared/pdga-credit.js";
import { PdgaRegistrationCard } from "./pdga-registrations.js";
import { request, requestJson } from "./api.js";
import { selectDashboardTab } from "./dashboard-router.js";
import { dollars, formatEventDay } from "./format.js";
import { memberAlert, memberConfirm } from "./member-dialogs.js";
import { PayPalButtons, WalletPayButton } from "./registration-payments.js";
import { clientOwed, divisionSpotsLeft, entryFeeForDivision, eventFromRegistration, eventMeta, formatEntryFeeSummary, hasScaledEntryFees, isDoublesRegistration, isTeamRegistration, parseArray, parseObject, sortRegistrations } from "./registration-utils.js";
import { AutocompleteInput, useMemberNameSuggestions } from "../shared/autocomplete.js";
import { EventPreRoundPack } from "./event-pre-round-pack.js";
import { CourseConditionAlert } from "../shared/course-condition-alert.js";
import { matchEventCourseCondition, useRecentCourseConditions } from "../shared/course-conditions-model.js";
import { resolveApiBase } from "../shared/api-base.js";

const h = React.createElement;

function EventBadge({ status }) {
  if (status === "live") return h("span", { className: "register-live-badge" }, "Live");
  if (status === "final") return h("span", { className: "register-final-badge" }, "Final");
  if (status === "cancelled") return h("span", { className: "register-cancelled-badge" }, "Cancelled");
  return null;
}

/** A finished event's one action; it sits with the card's other actions, below the member's status lines. */
function ResultsLink({ event }) {
  return h("a", { className: "passkey-btn", href: `events.html#event/${encodeURIComponent(event.id)}` }, "View results");
}

function RegisteredEventActions({ event, registration, token, onReload }) {
  const [busy, setBusy] = React.useState(false);
  const manageable = event.status === "scheduled" || event.status === "live";
  const actions = [];

  if (event.status === "final") actions.push(h(ResultsLink, { event, key: "results" }));

  if (event.status === "live") {
    actions.push(h("a", { className: "passkey-btn", href: `score.html?event=${encodeURIComponent(event.id)}`, key: "score" }, "Open scorecard"));
  }
  if (manageable && !registration.checked_in) {
    actions.push(h("button", {
      type: "button",
      className: "passkey-btn",
      disabled: busy,
      key: "checkin",
      onClick: async () => {
        if (busy) return;
        setBusy(true);
        try {
          const response = await request(`/events/${encodeURIComponent(event.id)}/checkin`, { method: "POST", token });
          if (response.ok) onReload();
          else await memberAlert({
            message: "Check-in failed. Please try again or see an admin.",
            title: "Check-in failed",
          });
        } catch {
          await memberAlert({
            message: "Check-in failed. Please try again or see an admin.",
            title: "Check-in failed",
          });
        } finally {
          setBusy(false);
        }
      },
    }, "Check in"));
  }
  if (event.status === "scheduled") {
    actions.push(h("button", {
      type: "button",
      className: "board-link danger",
      disabled: busy,
      key: "withdraw",
      onClick: async () => {
        if (busy) return;
        setBusy(true);
        try {
          const confirmed = await memberConfirm({
            cancelText: "Stay registered",
            confirmText: "Withdraw",
            message: `Withdraw from ${event.name}?`,
            title: "Withdraw from event?",
            tone: "danger",
          });
          if (!confirmed) return;
          const response = await request(`/events/${encodeURIComponent(event.id)}/register`, { method: "DELETE", token });
          if (response.ok) {
            onReload();
            return;
          }
          const data = await response.json().catch(() => ({}));
          await memberAlert({
            message: data.error === "paid_contact_admin"
              ? "You've already paid. Please contact an admin to withdraw and arrange a refund."
              : data.error === "event_started"
                ? "This event has already started. Please see an admin to withdraw."
                : "Withdraw failed. Please try again.",
            title: "Withdraw failed",
          });
        } catch {
          await memberAlert({
            message: "Withdraw failed. Please try again.",
            title: "Withdraw failed",
          });
        } finally {
          setBusy(false);
        }
      },
    }, "Withdraw"));
  }
  return actions.length ? h("div", { className: "register-actions" }, actions) : null;
}

function OpenEventForm({ event, token, onReload }) {
  const divisions = parseArray(event.divisions);
  const teams = parseArray(event.teams);
  const teamEvent = isTeamRegistration(event);
  const [division, setDivision] = React.useState(divisions[0] || "");
  const [team, setTeam] = React.useState("");
  const [addons, setAddons] = React.useState({ ctp: false, ace: false });
  const [busy, setBusy] = React.useState(false);
  // A partner's name autocompletes from club members (doubles events only).
  const partnerNames = useMemberNameSuggestions(team, { token, request: requestJson, enabled: isDoublesRegistration(event) });

  async function submit(eventSubmit) {
    eventSubmit.preventDefault();
    if (busy) return;
    if (teamEvent && teams.length && !team) {
      await memberAlert({ message: "Please pick a team.", title: "Registration failed" });
      return;
    }
    const body = {
      division: division || null,
      addons,
    };
    if (teamEvent && teams.length) body.team = team;
    if (isDoublesRegistration(event)) body.team = team.trim();
    setBusy(true);
    try {
      const response = await request(`/events/${encodeURIComponent(event.id)}/register`, { method: "POST", token, body });
      if (response.ok) onReload();
      else {
        const payload = await response.json().catch(() => ({}));
        await memberAlert({
          message: payload.error === "invalid_team"
            ? "Please pick a team."
            : payload.error === "invalid_division"
              ? "Please pick a division."
              : payload.error === "division_full"
                ? `${payload.division || "That division"} is full${payload.cap ? ` (${payload.cap} max)` : ""}. Pick another division.`
                : payload.error === "membership_lapsed"
                ? "Your membership lapsed on January 1. Ask a club admin to renew it before you register."
                : "Registration could not be completed.",
          title: "Registration failed",
        });
      }
    } catch {
      await memberAlert({
        message: "Registration could not be completed.",
        title: "Registration failed",
      });
    } finally {
      setBusy(false);
    }
  }

  const scaled = hasScaledEntryFees(event);
  return h("form", { className: "register-form", onSubmit: submit }, [
    divisions.length ? h("select", {
      "aria-label": "Division",
      value: division,
      onChange: (change) => setDivision(change.target.value),
      key: "division",
    }, divisions.map((name) => {
      const divFee = scaled ? entryFeeForDivision(event, name) : 0;
      const left = divisionSpotsLeft(event, name);
      const feePart = scaled ? ` — ${divFee ? dollars(divFee) : "Free"}` : "";
      const capPart = left === null ? "" : left === 0 ? " (Full)" : ` (${left} left)`;
      return h("option", { disabled: left === 0, value: name, key: name }, `${name}${feePart}${capPart}`);
    })) : null,
    teamEvent && teams.length ? h("select", {
      "aria-label": "Team",
      value: team,
      onChange: (change) => setTeam(change.target.value),
      key: "team",
    }, [
      h("option", { value: "", key: "empty" }, "Select team"),
      ...teams.map((name) => h("option", { value: name, key: name }, name)),
    ]) : null,
    isDoublesRegistration(event) ? h(AutocompleteInput, {
      suggestions: partnerNames,
      type: "text",
      placeholder: "Pair label or partner",
      "aria-label": "Pair label or partner",
      maxLength: 40,
      value: team,
      "data-register-pair": "team",
      onChange: (change) => setTeam(change.target.value),
      key: "team",
    }) : null,
    event.ctp_fee_cents ? h("label", { className: "register-addon", key: "ctp" }, [
      h("input", { type: "checkbox", checked: addons.ctp, onChange: (change) => setAddons({ ...addons, ctp: change.target.checked }) }),
      ` CTP pot ${dollars(event.ctp_fee_cents)}`,
    ]) : null,
    event.ace_fee_cents ? h("label", { className: "register-addon", key: "ace" }, [
      h("input", { type: "checkbox", checked: addons.ace, onChange: (change) => setAddons({ ...addons, ace: change.target.checked }) }),
      ` Ace pot ${dollars(event.ace_fee_cents)}`,
    ]) : null,
    h("button", { type: "submit", className: "passkey-btn", disabled: busy, key: "submit" }, busy ? "Registering…" : "Register"),
  ]);
}

export function EventRegistrationCard({ conditions = [], event, registration, token, paymentsConfig, onReload }) {
  const addons = registration ? parseObject(registration.addons) : {};
  const owed = registration ? clientOwed(event, addons, registration.division || null) : 0;
  // A club-run PDGA event registers and pays on its event page (PDGA number check, fees, Zelle, waitlist).
  const tournament = Boolean(event.pdga_event_id);
  const conditionAlert = event.status === "scheduled" || event.status === "live"
    ? matchEventCourseCondition(event, conditions)
    : null;
  return h("div", {
    className: `register-card${event.status === "live" ? " live" : ""}`,
    "data-member-event-id": event.id,
    tabIndex: -1,
    "data-event-state": registration && event.status !== "cancelled" ? "in" : "register",
  }, [
    h("div", { className: "register-head member-event-heading", key: "head" }, [
      h("div", { key: "heading" }, [
        event.date ? h("p", { className: "register-date", key: "date" }, formatEventDay(event.date)) : null,
        h("h3", { className: "register-name", key: "name" }, event.name || "Event"),
        tournament ? h("span", { className: "player-chip pdga-badge", key: "pdga" }, "PDGA") : null,
      ]),
      h(EventBadge, { status: event.status, key: "badge" }),
    ]),
    eventMeta(event) ? h("div", { className: "register-fee", key: "meta" }, eventMeta(event)) : null,
    h(EventScheduleFacts, { event, key: "schedule" }),
    conditionAlert ? h(CourseConditionAlert, { compact: true, condition: conditionAlert, key: "condition" }) : null,
    event.status === "final" ? null : h(AddToCalendarButton, { item: calendarEventFromClub(event), key: "cal" }),
    !event._synth ? h(EventFieldRoster, { compact: true, key: "field", players: event.field }) : null,
    !event._synth ? h("div", { className: "register-fee", key: "fee" }, `${formatEntryFeeSummary(event)}${event.play_format ? ` - ${formatLabel(event.play_format)}` : ""}`) : null,
    registration && event.status === "cancelled"
      ? h("div", { className: "register-status cancelled", key: "status" }, `This event was cancelled${registration.division ? ` - you were in ${registration.division}` : ""}`)
      : null,
    registration && event.status !== "cancelled"
      ? h("div", { className: "register-status", "data-event-state": "in", key: "registered" },
        `${tournament ? (Number(registration.waitlisted) === 1 ? "On the waitlist" : Number(registration.paid_entry) === 1 ? "You're in" : "Signed up · payment needed") : "You're in"}${registration.division ? ` · ${registration.division}` : ""}${registration.checked_in ? " · checked in" : ""}`)
      : null,
    registration?.paid_entry ? h("div", { className: "register-status", key: "paid" }, "Paid") : null,
    registration && !registration.paid_entry && owed > 0 && !tournament
      ? h("div", { className: "register-fee", key: "owed" }, `Amount due: ${dollars(owed)}`)
      : null,
    registration && !registration.paid_entry && owed > 0 && !tournament
      ? h(WalletPayButton, { eventId: event.id, eventName: event.name, owed, token, onReload, key: "wallet" })
      : null,
    registration && !registration.paid_entry && owed > 0 && paymentsConfig?.enabled && !tournament
      ? h(PayPalButtons, { eventId: event.id, token, paymentsConfig, onReload, key: "paypal" })
      : null,
    registration && !registration.paid_entry && owed > 0 && !paymentsConfig?.enabled && !tournament
      ? h("div", { className: "register-fee", key: "offline" }, "Or pay at the event (an admin will mark you paid).")
      : null,
    registration && (event.status === "scheduled" || event.status === "live")
      ? h(EventPreRoundPack, { event, key: "pre-round-pack" })
      : null,
    tournament && event.status !== "final"
      ? h("div", { className: "register-actions", key: "actions" }, h("a", { className: "passkey-btn", href: `/events#event/${encodeURIComponent(event.id)}` },
        !registration ? "Register on the event page" : registration.paid_entry ? "Event page" : "Pay on the event page"))
      : registration
      ? h(RegisteredEventActions, { event, registration, token, onReload, key: "actions" })
      : event.status === "final"
        ? h("div", { className: "register-actions", key: "actions" }, h(ResultsLink, { event }))
        : h(OpenEventForm, { event, token, onReload, key: "form" }),
  ]);
}

function isFinishedRegistration(row, openById) {
  const event = openById.get(row.event_id) || eventFromRegistration(row);
  return event.status === "final";
}

const COMPLETED_PREVIEW = 5;

/** The member's finished (final) registered events, newest first; shown on the Event results tab. */
export function CompletedEventSection({ events, registrations, token, paymentsConfig, onReload }) {
  const [showAll, setShowAll] = React.useState(false);
  const openById = new Map(events.map((event) => [event.id, event]));
  const finished = sortRegistrations(registrations.filter((row) => isFinishedRegistration(row, openById)));
  if (!finished.length) return null;
  const shown = showAll ? finished : finished.slice(0, COMPLETED_PREVIEW);
  return h("section", { className: "member-event-section member-completed-events", "aria-label": "Your completed events" }, [
    h("h2", { className: "register-subhead", key: "title" }, "Your completed events"),
    h("div", { className: "member-event-list", key: "events" }, shown.map((row) => h(EventRegistrationCard, {
      event: openById.get(row.event_id) || eventFromRegistration(row),
      registration: row,
      token,
      paymentsConfig,
      onReload,
      key: `done-${row.event_id}`,
    }))),
    finished.length > COMPLETED_PREVIEW ? h("button", {
      type: "button", className: "dashboard-action", key: "more", "aria-expanded": showAll,
      onClick: () => setShowAll((value) => !value),
    }, showAll ? "Show fewer" : `Show all ${finished.length}`) : null,
  ]);
}

function Section({ title, children }) {
  return h("section", { className: "member-event-section", "aria-label": title }, [
    h("h2", { className: "register-subhead", key: "title" }, title),
    h("div", { className: "member-event-list", key: "events" }, children),
  ]);
}

export function EventRegistrationSections({ events, scheduledEvents = [], registrations, token, paymentsConfig, onReload, pdgaMine = [] }) {
  const conditions = useRecentCourseConditions(resolveApiBase(), { enabled: events.length > 0 || registrations.length > 0 });
  const byEvent = new Map(registrations.map((row) => [row.event_id, row]));
  const openById = new Map(events.map((event) => [event.id, event]));
  const openToJoin = events.filter((event) => !byEvent.has(event.id));
  const liveToJoin = openToJoin.filter((event) => event.status === "live");
  const scheduledToJoin = openToJoin.filter((event) => event.status !== "live");
  const upcomingNoReg = (Array.isArray(scheduledEvents) ? scheduledEvents : []).filter((event) => event && !byEvent.has(event.id) && !openById.has(event.id));
  const sections = [];

  // Finished (final) events live on the Event results tab so upcoming ones stay at the top here.
  const upcoming = registrations.filter((row) => !isFinishedRegistration(row, openById));
  const finishedCount = registrations.length - upcoming.length;
  // PDGA events the member is registered for (found via PDGA Live hourly) join their club events.
  const pdgaCards = pdgaMine.map((event) => h(PdgaRegistrationCard, { event, mine: true, key: `pdga-${event.eventId}` }));
  if (upcoming.length || pdgaCards.length) {
    sections.push(h(Section, { title: "My events", key: "mine" }, [...sortRegistrations(upcoming).map((row) => h(EventRegistrationCard, {
      conditions,
      event: openById.get(row.event_id) || eventFromRegistration(row),
      registration: row,
      token,
      paymentsConfig,
      onReload,
      key: `registered-${row.event_id}`,
    })), ...pdgaCards, pdgaCards.length ? h(PdgaCredit, { key: "pdga-credit" }) : null]));
  } else if (finishedCount) {
    sections.push(h("section", { className: "member-event-section", "aria-label": "My events", key: "mine" }, [
      h("h2", { className: "register-subhead", key: "title" }, "My events"),
      h("p", { className: "dash-note", key: "note" }, [
        "No upcoming events. Your finished events are in ",
        h("button", { type: "button", className: "board-link", key: "link", onClick: () => selectDashboardTab("results") }, "Event results"),
        ".",
      ]),
    ]));
  }
  if (liveToJoin.length) {
    sections.push(h(Section, { title: "Live now", key: "live" }, liveToJoin.map((event) => h(EventRegistrationCard, { conditions, event, token, paymentsConfig, onReload, key: `live-${event.id}` }))));
  }
  if (scheduledToJoin.length) {
    sections.push(h(Section, { title: "Open for registration", key: "open" }, scheduledToJoin.map((event) => h(EventRegistrationCard, { conditions, event, token, paymentsConfig, onReload, key: `open-${event.id}` }))));
  }
  if (upcomingNoReg.length) {
    sections.push(h(Section, { title: "Upcoming club events", key: "upcoming-club" }, upcomingNoReg.map((event) => h("div", {
      className: "register-card",
      "data-member-event-id": event.id,
      key: `sched-${event.id}`,
    }, [
      h("div", { className: "register-head member-event-heading", key: "head" }, [
        h("div", { key: "heading" }, [
          event.date ? h("p", { className: "register-date", key: "date" }, formatEventDay(event.date)) : null,
          h("h3", { className: "register-name", key: "name" }, event.name || "Event"),
        ]),
        h(EventBadge, { status: event.status, key: "badge" }),
      ]),
      eventMeta(event) ? h("div", { className: "register-fee", key: "meta" }, eventMeta(event)) : null,
      h(EventScheduleFacts, { event, key: "schedule" }),
      h("p", { className: "dash-note", key: "note" }, "Registration is not open yet."),
      h("div", { className: "register-actions", key: "actions" }, [
        h("a", { className: "passkey-btn", href: `events.html#event/${encodeURIComponent(event.id)}`, key: "details" }, "Event details"),
        h(AddToCalendarButton, { item: calendarEventFromClub(event), key: "cal" }),
      ]),
    ]))));
  }
  return sections;
}
