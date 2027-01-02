import React from "react";

import { useSettledWhileLoading } from "../shared/settled-state.js";

import { eventConfig, isPutting, layoutLabel, normalizeConfig, playableEvents } from "./scoring-model.js";
import { syncPdgaEventResultsAction } from "./pdga-sync-action.js";
import { AdminTdCommandStrip } from "./scoring-td-strip.js";
import { PdgaCredit } from "../shared/pdga-credit.js";

const AdminLiveRounds = React.lazy(() => import("./live-rounds-panel.js").then((m) => ({ default: m.AdminLiveRounds })));
const PdgaResults = React.lazy(() => import("./tournament-panel.js").then((m) => ({ default: m.PdgaResults })));
const AdminScoringLeaderboard = React.lazy(() => import("./scoring-scorecard.js").then((m) => ({ default: m.AdminScoringLeaderboard })));
const AdminScoringOverride = React.lazy(() => import("./scoring-scorecard.js").then((m) => ({ default: m.AdminScoringOverride })));
const AdminScoringScorecard = React.lazy(() => import("./scoring-scorecard.js").then((m) => ({ default: m.AdminScoringScorecard })));
const AdminScoringTeeSigns = React.lazy(() => import("./scoring-tee-signs.js").then((m) => ({ default: m.AdminScoringTeeSigns })));
const AdminLiveTdControls = React.lazy(() => import("./scoring-td-controls.js").then((m) => ({ default: m.AdminLiveTdControls })));
const AdminEventResultsTable = React.lazy(() => import("./scoring-results-editor.js").then((m) => ({ default: m.AdminEventResultsTable })));
const AdminEventWrapUpCard = React.lazy(() => import("./event-wrapup-card.js").then((m) => ({ default: m.AdminEventWrapUpCard })));

const h = React.createElement;
const EMPTY_EVENTS_STATE = { events: [], status: "loading" };
const EMPTY_SCORING_STATE = { eventId: "", layouts: [], status: "idle" };

function dispatchRequest(name, detail = {}) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function normalizeEventsState(state) {
  return {
    events: Array.isArray(state.events) ? state.events : [],
    status: state.status === "error" || state.status === "ready" ? state.status : "loading",
  };
}

function normalizeScoringState(state) {
  return {
    ...EMPTY_SCORING_STATE,
    ...(state && typeof state === "object" ? state : {}),
    eventId: state?.eventId == null ? "" : String(state.eventId),
    layouts: Array.isArray(state?.layouts) ? state.layouts : [],
    status: typeof state?.status === "string" ? state.status : "idle",
  };
}

function FormatButtons({ label, name, onChange, options, value }) {
  return h("div", { className: "sc-start-field" }, [
    h("span", { key: "label" }, label),
    h("input", { id: name, key: "input", readOnly: true, type: "hidden", value }),
    h("div", { className: "fmt-btns", id: `${name}Btns`, key: "buttons" }, options.map((option) => h("button", {
      "aria-pressed": String(option.value === value),
      className: "fmt-btn",
      "data-val": option.value,
      key: option.value,
      onClick: () => onChange(option.value),
      type: "button",
    }, option.label))),
  ]);
}

const PUTT_DISTANCES = [8, 10, 12, 15, 18, 20, 25, 30, 33, 35, 40, 45, 50, 60, 66, 80];
const PUTT_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const PUTT_POINTS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20];

function presetLabel(option, suffix) {
  if (suffix === "pt") return option === 1 ? "1 pt" : `${option} pts`;
  if (suffix === "putt") return option === 1 ? "1 putt" : `${option} putts`;
  return suffix ? `${option} ${suffix}` : String(option);
}

function PresetOrCustom({ label, max, min, onChange, options, suffix, value }) {
  const numeric = Number(value);
  const listed = Number.isInteger(numeric) && options.includes(numeric);
  const [forcedCustom, setForcedCustom] = React.useState(false);
  const [editingDraft, setEditingDraft] = React.useState(null);
  const custom = forcedCustom || !listed;
  const draft = editingDraft !== null ? editingDraft : (Number.isInteger(numeric) ? String(numeric) : "");

  function commitDraft(nextDraft) {
    const next = Number(nextDraft);
    if (Number.isInteger(next) && next >= min && next <= max) onChange(next);
  }

  return h("label", { className: "putt-field" }, [
    h("span", { key: "label" }, label),
    h("select", {
      "aria-label": label,
      key: "select",
      onChange: (event) => {
        if (event.target.value === "custom") {
          setForcedCustom(true);
          setEditingDraft(null);
          return;
        }
        setForcedCustom(false);
        setEditingDraft(null);
        onChange(Number(event.target.value));
      },
      value: custom ? "custom" : String(numeric),
    }, [
      ...options.map((option) => h("option", { key: option, value: String(option) }, presetLabel(option, suffix))),
      h("option", { key: "custom", value: "custom" }, "Custom"),
    ]),
    custom ? h("input", {
      "aria-label": `${label} custom`,
      inputMode: "numeric",
      key: "custom",
      max: String(max),
      min: String(min),
      onBlur: () => {
        setEditingDraft(null);
      },
      onChange: (event) => {
        setEditingDraft(event.target.value);
        commitDraft(event.target.value);
      },
      placeholder: `${min}-${max}`,
      type: "number",
      value: draft,
    }) : null,
  ]);
}

export function PuttingStations({ onChange, stations }) {
  function update(index, patch) {
    onChange(stations.map((station, stationIndex) => stationIndex === index ? { ...station, ...patch } : station));
  }
  const weighted = stations.some((station) => Number(station.points) > 1);
  return h("div", { className: "putt-stations", key: "stations" }, [
    h("span", { className: "putt-stations-title", key: "label" }, "Putting stations"),
    h("div", { className: "putt-station-list", key: "list" }, stations.map((station, index) => h("div", { className: "putt-station", key: `station-${index}` }, [
      h("div", { className: "putt-station-head", key: "head" }, [
        h("strong", { key: "title" }, `Station ${index + 1}`),
        stations.length > 1 ? h("button", {
          "aria-label": `Remove station ${index + 1}`,
          className: "putt-remove",
          key: "remove",
          onClick: () => onChange(stations.filter((_, stationIndex) => stationIndex !== index)),
          type: "button",
        }, "Remove") : null,
      ]),
      h("div", { className: "putt-station-grid", key: "grid" }, [
        h(PresetOrCustom, {
          key: "distance",
          label: "Distance",
          max: 80,
          min: 8,
          onChange: (distanceFt) => update(index, { distanceFt }),
          options: PUTT_DISTANCES,
          suffix: "ft",
          value: station.distanceFt,
        }),
        h(PresetOrCustom, {
          key: "putts",
          label: "Putts",
          max: 10,
          min: 1,
          onChange: (putts) => update(index, { putts }),
          options: PUTT_COUNTS,
          suffix: "putt",
          value: station.putts,
        }),
        h(PresetOrCustom, {
          key: "points",
          label: "Points",
          max: 20,
          min: 1,
          onChange: (points) => update(index, { points }),
          options: PUTT_POINTS,
          suffix: "pt",
          value: station.points || 1,
        }),
      ]),
    ]))),
    stations.length < 12 ? h("button", {
      className: "admin-btn secondary putt-add",
      key: "add",
      onClick: () => onChange(stations.concat([{ distanceFt: 35, putts: stations[0]?.putts || 5, points: 1 }])),
      type: "button",
    }, "Add station") : null,
    h("p", { className: "al-note", key: "note" }, weighted
      ? "Players still enter makes. Each make is worth that station's points, and the highest point total wins."
      : "Pick a distance, putt count, and points per make. Choose Custom for a value that is not in the list. Leave points at 1 to rank by makes."),
  ]);
}

function EventSelector({ eventsState, selectedId }) {
  const events = playableEvents(eventsState.events);
  const completed = (Array.isArray(eventsState.events) ? eventsState.events : [])
    .filter((ev) => ev && String(ev.status || "").toLowerCase() === "final")
    .slice(0, 40);
  return h("div", { "data-react-admin-scoring-events": eventsState.status }, [
    h("label", { htmlFor: "scEvent", key: "label" }, "Event"),
    h("select", {
      disabled: eventsState.status === "loading",
      id: "scEvent",
      key: "select",
      onChange: (event) => dispatchRequest("gvdg:admin-scoring-select-event-request", { eventId: event.target.value }),
      value: selectedId,
    }, [
      h("option", { key: "none", value: "" }, eventsState.status === "loading" ? "Loading events…" : "select a scheduled, live, or completed event"),
      ...events.map((event) => h("option", { key: event.id, value: event.id }, `${event.name} [${event.status}]${event.date ? ` - ${event.date}` : ""}`)),
      completed.length ? h("optgroup", { key: "final-group", label: "Completed events (results)" }, completed.map((event) => (
        h("option", { key: `f-${event.id}`, value: String(event.id) }, `${event.name} [final]${event.date ? ` - ${event.date}` : ""}`)
      ))) : null,
    ].filter(Boolean)),
  ]);
}

function StartControls({ state }) {
  const initialConfig = normalizeConfig(state.config || eventConfig(state.event || {}));
  const [config, setConfig] = React.useState(initialConfig);
  const [layoutId, setLayoutId] = React.useState(state.layoutId == null ? "" : String(state.layoutId));
  const [pending, setPending] = React.useState(false);
  const propValidation = state.validation || "";
  const [validationOverride, setValidationOverride] = React.useState(null);
  const validation = validationOverride && validationOverride.forProp === propValidation
    ? validationOverride.text
    : propValidation;

  React.useEffect(() => {
    function finish(event) {
      if (event.detail?.kind === "start") setPending(false);
    }
    window.addEventListener("gvdg:admin-scoring-action-result", finish);
    return () => window.removeEventListener("gvdg:admin-scoring-action-result", finish);
  }, []);

  function updateConfig(patch) {
    setConfig((current) => ({ ...current, ...patch }));
    setValidationOverride({ forProp: propValidation, text: "" });
  }

  function start() {
    const liveScoringConfig = normalizeConfig(config);
    if (liveScoringConfig.scoringStyle === "matchplay") {
      setValidationOverride({ forProp: propValidation, text: "Match play requires exactly two score targets per card; start will be blocked if the roster/pairs do not satisfy that." });
    }
    setPending(true);
    dispatchRequest("gvdg:admin-scoring-start-request", {
      eventId: state.eventId,
      layoutId: config.scoringStyle === "putting" ? "" : layoutId,
      liveScoringConfig,
    });
  }

  const putting = config.scoringStyle === "putting";
  const stroke = config.scoringStyle === "stroke";
  return h("div", { "data-react-admin-scoring-start": "ready", id: "scStart", style: { marginTop: "1rem" } }, [
    h("div", { className: "sc-start-grid", key: "grid" }, [
      putting ? null : h("label", { className: "sc-start-field", htmlFor: "scLayout", key: "layout" }, [
        h("span", { key: "label" }, "Layout"),
        h("select", { id: "scLayout", key: "select", onChange: (event) => setLayoutId(event.target.value), value: layoutId }, [
          h("option", { key: "none", value: "" }, "event's current layout"),
          ...state.layouts.map((layout) => h("option", { key: String(layout.id), value: String(layout.id) }, layoutLabel(layout))),
        ]),
      ]),
      h(FormatButtons, {
        key: "style",
        label: "Scoring",
        name: "scScoringStyle",
        onChange: (value) => updateConfig(value === "matchplay"
          ? { scoringStyle: value, handicap: false }
          : value === "putting"
            ? { scoringStyle: "putting", groupFormat: "singles", handicap: false, putting: config.putting || { stations: normalizeConfig({ scoringStyle: "putting" }).putting.stations } }
            : { scoringStyle: value }),
        options: [{ label: "Stroke play", value: "stroke" }, { label: "Match play", value: "matchplay" }, { label: "Putting", value: "putting" }],
        value: config.scoringStyle,
      }),
      putting ? null : h(FormatButtons, {
        key: "group",
        label: "Group",
        name: "scGroupFormat",
        onChange: (value) => updateConfig({ groupFormat: value }),
        options: [{ label: "Singles", value: "singles" }, { label: "Doubles", value: "doubles" }],
        value: config.groupFormat,
      }),
      stroke ? h(FormatButtons, {
        key: "handicap",
        label: "Handicap",
        name: "scHandicap",
        onChange: (value) => updateConfig({ handicap: value === "on" }),
        options: [{ label: "Off", value: "off" }, { label: "On", value: "on" }],
        value: config.handicap === true ? "on" : "off",
      }) : null,
      putting ? h(PuttingStations, {
        key: "stations",
        onChange: (stations) => updateConfig({ putting: { stations } }),
        stations: config.putting?.stations || [],
      }) : null,
      h("div", { className: "sc-start-actions", key: "actions" }, [
        h("button", { className: "admin-btn", disabled: pending, id: "scStartBtn", key: "start", onClick: start, type: "button" }, pending ? "Starting…" : "Start live scoring"),
        h("button", {
          className: "admin-btn secondary",
          id: "scAddPlayersBtn",
          key: "roster",
          onClick: () => {
            dispatchRequest("gvdg:admin-tab-request", { tab: "registration", eventId: state.eventId });
          },
          type: "button",
        }, "Add players"),
      ]),
    ]),
    h("p", { className: "al-note", id: "scStartValidation", key: "validation", role: validation ? "status" : undefined }, validation),
    h("p", { className: "al-note", key: "note" }, putting
      ? "Putting does not use a course, groups, or handicap. Players enter makes at each station."
      : stroke
        ? "Handicap ranks by each player's start plus this round. Leave it off to score the round as shot. The layout still needs pars."
        : "Match play needs exactly two score targets per card. Doubles needs pair labels in Registration."),
  ]);
}

function LiveControls({ state }) {
  const snap = state.snap || {};
  const submitted = Array.isArray(snap.lockedCardIds) ? snap.lockedCardIds.length : 0;
  const [actionBusy, setActionBusy] = React.useState("");
  const [tdFocus, setTdFocus] = React.useState(null);
  const tdFocusSeq = React.useRef(0);
  React.useEffect(() => {
    function finish(event) {
      const kind = event.detail?.kind;
      if (kind === "finalize" || kind === "cancel" || kind === "reopen" || kind === "unlock") setActionBusy("");
    }
    window.addEventListener("gvdg:admin-scoring-action-result", finish);
    return () => window.removeEventListener("gvdg:admin-scoring-action-result", finish);
  }, []);
  function onJumpTd(kind) {
    tdFocusSeq.current += 1;
    setTdFocus({ kind, seq: tdFocusSeq.current });
  }
  return h("div", { "data-react-admin-scoring-live": snap.status || "ready", id: "scLive", style: { marginTop: "1rem" } }, [
    h(AdminTdCommandStrip, { key: "td-strip", onJumpTd, state }),
    h("h2", { className: "al-h", key: "score-title" }, "Scorecard"),
    snap.status === "live" ? h("p", { className: "al-note", key: "score-note" },
      isPutting(snap) ? "Putt counts save as you enter them." : "Scores save as you enter them.") : null,
    h(AdminScoringScorecard, { key: "grid", snapshot: snap }),
    h(AdminScoringOverride, { canOverride: state.canOverride === true, key: "override", snapshot: snap }),
    h("h4", { className: "al-h", key: "tee-title", style: { marginTop: "1rem" } }, [
      "Tee signs ",
      h("span", { className: "al-note", key: "note" }, "(official, or unverified candidates awaiting review)"),
    ]),
    h(AdminScoringTeeSigns, { key: "tee-signs", state }),
    h("h4", { className: "al-h", key: "board-title", style: { marginTop: "1rem" } }, "Live leaderboard"),
    h(AdminScoringLeaderboard, { key: "board", snapshot: snap }),
    h(AdminLiveTdControls, { focusRequest: tdFocus, key: "td-controls", state }),
    h("div", { className: "al-row", key: "actions", style: { marginTop: "0.75rem" } }, [
      snap.status !== "final" ? h("button", {
        className: "admin-btn danger",
        disabled: Boolean(actionBusy),
        id: "scFinalizeBtn",
        key: "finalize",
        onClick: () => {
          if (actionBusy) return;
          setActionBusy("finalize");
          dispatchRequest("gvdg:admin-scoring-finalize-request");
        },
        type: "button",
      }, actionBusy === "finalize" ? "Finalizing…" : "Finalize results") : null,
      snap.status === "final" ? h("button", {
        className: "admin-btn secondary",
        disabled: Boolean(actionBusy),
        id: "scReopenBtn",
        key: "reopen",
        onClick: () => {
          if (actionBusy) return;
          setActionBusy("reopen");
          dispatchRequest("gvdg:admin-scoring-reopen-request");
        },
        type: "button",
      }, actionBusy === "reopen" ? "Reopening…" : "Reopen round") : null,
      snap.status === "live" && submitted > 0 ? h("button", {
        className: "admin-btn secondary",
        disabled: Boolean(actionBusy),
        id: "scUnlockBtn",
        key: "unlock",
        onClick: () => {
          if (actionBusy) return;
          setActionBusy("unlock");
          dispatchRequest("gvdg:admin-scoring-unlock-request");
        },
        type: "button",
      }, actionBusy === "unlock" ? "Unlocking…" : "Unlock submitted cards") : null,
      state.canCancel === true ? h("button", {
        className: "admin-btn secondary",
        disabled: Boolean(actionBusy),
        id: "scCancelBtn",
        key: "cancel",
        onClick: () => {
          if (actionBusy) return;
          setActionBusy("cancel");
          dispatchRequest("gvdg:admin-scoring-cancel-request");
        },
        type: "button",
      }, actionBusy === "cancel" ? "Cancelling…" : "Cancel scoring") : null,
      h("span", { className: "al-note", key: "note" }, snap.status === "final"
        ? "Round is finalized. Reopen round to fix a mis-scored hole and re-finalize."
        : submitted
          ? submitted + " card" + (submitted === 1 ? "" : "s") + " submitted. Finalize writes results and closes the event. Cancel scraps a mis-started round and returns the event to Scheduled."
          : "Finalize writes results and closes the event. Cancel scraps a mis-started round and returns the event to Scheduled."),
    ]),
  ]);
}

export function AdminScoringPanel() {
  const [eventsState, setEventsState] = React.useState(() => normalizeEventsState(EMPTY_EVENTS_STATE));
  const [state, setState] = React.useState(() => normalizeScoringState(EMPTY_SCORING_STATE));
  const [pdgaSyncBusy, setPdgaSyncBusy] = React.useState(false);
  const [pdgaSyncNote, setPdgaSyncNote] = React.useState("");

  React.useEffect(() => {
    setPdgaSyncNote("");
  }, [state.eventId]);

  React.useEffect(() => {
    function updateEvents(event) {
      setEventsState(normalizeEventsState(event.detail && typeof event.detail === "object" ? event.detail : EMPTY_EVENTS_STATE));
    }
    function updateScoring(event) {
      setState(normalizeScoringState(event.detail && typeof event.detail === "object" ? event.detail : EMPTY_SCORING_STATE));
    }
    window.addEventListener("gvdg:admin-scoring-events-state", updateEvents);
    window.addEventListener("gvdg:admin-scoring-state", updateScoring);
    dispatchRequest("gvdg:admin-scoring-load-events-request");
    return () => {
      window.removeEventListener("gvdg:admin-scoring-events-state", updateEvents);
      window.removeEventListener("gvdg:admin-scoring-state", updateScoring);
    };
  }, []);

  const eventsView = useSettledWhileLoading(eventsState);
  // A finished PDGA event: Results for PDGA right here, where the TD looks after the round (owner: "add the results
  // for pdga to the events results screen").
  const selected = eventsView.events.find((event) => String(event.id) === String(state.eventId));
  const isFinal = Boolean(state.eventId) && (selected?.status === "final" || state.status === "final");
  const pdgaResults = selected && selected.pdga_event_id && isFinal;

  async function syncPdgaResults() {
    if (pdgaSyncBusy || !state.eventId) return;
    setPdgaSyncBusy(true);
    setPdgaSyncNote("Syncing results from PDGA Live…");
    try {
      const res = await syncPdgaEventResultsAction(state.eventId);
      setPdgaSyncNote(res.text);
    } finally {
      setPdgaSyncBusy(false);
    }
  }

  return h("div", { className: "admin-scoring-card", "data-react-admin-scoring": state.status }, [
    h(React.Suspense, { fallback: null, key: "casual-rounds" }, h(AdminLiveRounds)),
    h("div", { className: "admin-scoring-card-block", key: "events" }, h(EventSelector, { eventsState: eventsView, selectedId: state.eventId })),
    state.eventId && selected?.pdga_event_id && !isFinal ? h("div", {
      className: "admin-surface admin-pdga-sync-banner",
      "data-admin-scoring-pdga-sync": "ready",
      key: `pdga-sync-${state.eventId}`,
    }, [
      h("div", { className: "admin-pdga-sync-copy", key: "copy" }, [
        h("strong", { className: "al-h", key: "title" }, "PDGA tournament linked"),
        h("p", { className: "al-note", key: "desc" }, "Pull completed rounds from PDGA Live to populate results and finalize this event."),
        pdgaSyncNote ? h("p", { className: "al-note", key: "note", role: "status" }, pdgaSyncNote) : null,
      ].filter(Boolean)),
      h("button", {
        className: "admin-btn",
        disabled: pdgaSyncBusy,
        key: "sync",
        onClick: () => { void syncPdgaResults(); },
        type: "button",
      }, pdgaSyncBusy ? "Syncing PDGA…" : "Sync PDGA results"),
    ]) : null,
    state.status === "loading" ? h("p", { className: "al-note", key: "loading", role: "status" }, "Loading live scoring…") : null,
    state.status === "error" ? h("p", { className: "al-note err", key: "error", role: "alert" }, state.message || "Unable to load live scoring.") : null,
    state.status === "start" ? h("div", { className: "admin-scoring-card-block", key: `start-${state.eventId}` }, h(StartControls, { key: JSON.stringify([state.eventId, state.layoutId ?? "", state.config ?? null]), state })) : null,
    (state.status === "live" || state.status === "final") && state.snap
      ? h(React.Suspense, { fallback: h("p", { className: "al-note", role: "status" }, "Loading live scorecard…"), key: `live-${state.eventId}` }, h(LiveControls, { state }))
      : null,
    isFinal
      ? h(React.Suspense, { fallback: null, key: `wrapup-${state.eventId}` }, h(AdminEventWrapUpCard, { event: selected, eventId: state.eventId }))
      : null,
    isFinal
      ? h(React.Suspense, { fallback: null, key: `d1-results-${state.eventId}` }, h(AdminEventResultsTable, { event: selected, eventId: state.eventId }))
      : null,
    pdgaResults ? h("div", { className: "admin-scoring-card-block", key: `pdga-results-${state.eventId}`, "data-admin-results-pdga": "" }, [
      h(React.Suspense, { fallback: null, key: "rows" }, h(PdgaResults, { eventId: state.eventId })),
      h(PdgaCredit, { key: "credit" }),
    ]) : null,
  ]);
}
