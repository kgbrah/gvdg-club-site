import React from "react";
import { ManualPlayerRow, RegistrationRow } from "./registration-roster-rows.js";
import { configuredNames, useAdminRegistrationControlsState } from "./registration-controls.js";
import { downloadCsvFile, rosterToCsv, slugifyFilename } from "./event-exports.js";

const h = React.createElement;
const CheckinToolsDialog = React.lazy(() => import("./checkin-tools-dialog.js").then((m) => ({ default: m.CheckinToolsDialog })));

const EMPTY_ROSTER_STATE = { status: "loading", registrations: [], manualPlayers: [] };

function objectOrEmpty(value) {
  return value && typeof value === "object" ? value : {};
}

function normalizeText(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function normalizeStatus(value) {
  return value === "loading" || value === "error" ? value : "ready";
}

function normalizeRegistration(registration) {
  const source = objectOrEmpty(registration);
  const id = source.id == null ? "" : String(source.id);
  return {
    checkedIn: Boolean(source.checked_in),
    division: normalizeText(source.division),
    id,
    memberId: normalizeText(source.member_id),
    name: normalizeText(source.name, "Player") || "Player",
    paidEntry: Boolean(source.paid_entry),
    source,
    startingHole: source.starting_hole == null ? "" : String(source.starting_hole),
    team: normalizeText(source.team),
  };
}

function normalizeManualPlayer(player) {
  const source = objectOrEmpty(player);
  const id = source.id == null ? "" : String(source.id);
  return {
    division: normalizeText(source.division),
    id,
    name: normalizeText(source.name, "Player") || "Player",
    source,
    team: normalizeText(source.team),
  };
}

function normalizeRosterState(state) {
  return {
    manualPlayers: Array.isArray(state.manualPlayers) ? state.manualPlayers.map(normalizeManualPlayer) : [],
    registrations: Array.isArray(state.registrations) ? state.registrations.map(normalizeRegistration) : [],
    status: normalizeStatus(state.status),
  };
}

function RosterList({ divisions, state, teams }) {
  const rows = state.registrations.concat(state.manualPlayers);

  return h("div", {
    className: "admin-roster",
    "data-react-admin-registration-roster": "ready",
  }, rows.length ? [
    ...state.registrations.map((registration, index) => h(RegistrationRow, {
      divisions,
      key: registration.id || `registration-${index}`,
      registration,
      teams,
    })),
    ...state.manualPlayers.map((player, index) => h(ManualPlayerRow, {
      key: player.id || `manual-${index}`,
      player,
    })),
  ] : h("p", { className: "al-note", key: "empty" }, "No players yet."));
}

export function AdminRegistrationRoster() {
  const [state, setState] = React.useState(() => normalizeRosterState(EMPTY_ROSTER_STATE));
  const [qrOpen, setQrOpen] = React.useState(false);
  const controls = useAdminRegistrationControlsState();
  const divisions = configuredNames(controls.config && controls.config.divisions);
  const teams = configuredNames(controls.config && controls.config.teams);

  React.useEffect(() => {
    function update(event) {
      setState(normalizeRosterState(event.detail && typeof event.detail === "object" ? event.detail : EMPTY_ROSTER_STATE));
    }
    window.addEventListener("gvdg:admin-registration-roster", update);
    return () => window.removeEventListener("gvdg:admin-registration-roster", update);
  }, []);

  const count = state.registrations.length + state.manualPlayers.length;
  const selectedEvent = controls.events.find((item) => item.id === controls.selectedEventId);
  const eventName = selectedEvent?.source?.name || selectedEvent?.label || "Event";
  const uncheckedCount = state.registrations.filter((reg) => !reg.checkedIn && Number(reg.source?.waitlisted) !== 1).length;

  function exportRoster() {
    const csv = rosterToCsv({
      eventName,
      registrations: state.registrations.map((r) => r.source),
      manualPlayers: state.manualPlayers.map((p) => p.source),
      config: controls.config || {},
    });
    downloadCsvFile(`${slugifyFilename(eventName)}-roster.csv`, csv);
  }

  const title = h("h4", { className: "al-h", key: "title" }, [
    "Registered players (",
    h("span", { key: "count" }, String(count)),
    ") ",
    h("span", { className: "al-note", key: "note" }, "- tap Check in on the tee; open Details to edit division, team, hole, or paid"),
  ]);

  const tools = h("div", { className: "admin-roster-tools", key: "tools" }, [
    controls.selectedEventId ? h("button", {
      className: "admin-btn secondary",
      "data-admin-roster-checkin-qr": "true",
      key: "qr",
      onClick: () => setQrOpen(true),
      type: "button",
    }, "Check-in QR & Nudge") : null,
    h("button", {
      className: "admin-btn secondary",
      "data-admin-export-roster-csv": "true",
      disabled: count === 0,
      key: "csv",
      onClick: exportRoster,
      type: "button",
    }, "Export Roster CSV"),
  ]);

  const dialog = qrOpen && controls.selectedEventId ? h(React.Suspense, { fallback: null, key: `qr-dialog-${controls.selectedEventId}` }, h(CheckinToolsDialog, {
    eventId: controls.selectedEventId,
    eventName,
    key: `qr-${controls.selectedEventId}`,
    onClose: () => setQrOpen(false),
    open: qrOpen,
    uncheckedCount,
  })) : null;

  if (state.status === "loading") {
    return h(React.Fragment, null, [
      title,
      tools,
      h("p", { className: "al-note", "data-react-admin-registration-roster": "loading", key: "state", role: "status" }, "Loading registered players…"),
      dialog,
    ]);
  }

  if (state.status === "error") {
    return h(React.Fragment, null, [
      title,
      tools,
      h("p", { className: "al-note err", "data-react-admin-registration-roster": "error", key: "state", role: "alert" }, "Unable to load registered players."),
      dialog,
    ]);
  }

  return h(React.Fragment, null, [
    title,
    tools,
    h(RosterList, { divisions, key: "list", state, teams }),
    dialog,
  ]);
}
