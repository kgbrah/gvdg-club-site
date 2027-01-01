import React from "react";

import { normalizeConfig } from "./scoring-model.js";
import { DIVISION_GROUPS } from "../shared/pdga-divisions.js";
import { parseDivisionCaps, parseDivisionEntryFees } from "../members-app/registration-utils.js";

const h = React.createElement;
const CUSTOM_DIVISION_VALUE = "__custom__";

const EMPTY_STATE = {
  config: null,
  configStatus: "idle",
  events: [],
  notice: "",
  selectedEventId: null,
  status: "loading",
};

const FORMATS = [
  ["", "format…"],
  ["singles", "Singles"],
  ["doubles", "Doubles"],
  ["teams", "Teams"],
];

let registrationControlsStateSnapshot = EMPTY_STATE;

function objectOrEmpty(value) {
  return value && typeof value === "object" ? value : {};
}

function normalizeText(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function normalizeStatus(value, fallback = "ready") {
  return value === "loading" || value === "error" || value === "idle" || value === "ready" ? value : fallback;
}

function selectedIdValue(value) {
  return value == null || value === "" ? "" : String(value);
}

function currentControlsState() {
  const state = registrationControlsStateSnapshot;
  return state && typeof state === "object" ? state : EMPTY_STATE;
}

function setCurrentControlsState(state) {
  registrationControlsStateSnapshot = state && typeof state === "object" ? state : EMPTY_STATE;
}

function normalizeEvent(event) {
  const source = objectOrEmpty(event);
  const id = selectedIdValue(source.id);
  const name = normalizeText(source.name, "Event") || "Event";
  const status = normalizeText(source.status);
  return {
    id,
    label: status ? `${name} [${status}]` : name,
    source,
    status,
  };
}

function normalizeControlsState(state) {
  return {
    config: state.config && typeof state.config === "object" ? state.config : null,
    configStatus: normalizeStatus(state.configStatus, "idle"),
    events: Array.isArray(state.events) ? state.events.map(normalizeEvent).filter((event) => event.id) : [],
    notice: typeof state.notice === "string" && state.notice.trim() ? state.notice.trim() : "",
    selectedEventId: selectedIdValue(state.selectedEventId),
    status: normalizeStatus(state.status),
  };
}

export function configuredNames(value) {
  if (Array.isArray(value)) return cleanNames(value);
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return cleanNames(parsed);
  } catch (error) {
    // A legacy comma list is still a valid division field.
  }
  return cleanNames(value.split(","));
}

function cleanNames(values) {
  const names = [];
  const seen = new Set();
  for (const item of values) {
    const name = String(item || "").trim().slice(0, 40);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

function addName(list, raw) {
  return cleanNames([...(Array.isArray(list) ? list : []), raw]);
}

function dollarsFromCents(value) {
  if (value == null || value === "") return "";
  const cents = Number(value);
  return Number.isFinite(cents) ? String(cents / 100) : "";
}

function dollarsToCents(value) {
  const amount = Number.parseFloat(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

function divisionFeesFromConfig(raw) {
  const parsed = parseDivisionEntryFees(raw);
  const out = {};
  for (const [division, cents] of Object.entries(parsed)) {
    out[division] = dollarsFromCents(cents);
  }
  return out;
}

function divisionFeesPayload(divisions, feesMap) {
  const out = {};
  for (const division of divisions) {
    const raw = feesMap && Object.prototype.hasOwnProperty.call(feesMap, division) ? feesMap[division] : "";
    if (raw == null || String(raw).trim() === "") continue;
    const cents = dollarsToCents(raw);
    if (cents != null && cents >= 0) out[division] = cents;
  }
  return out;
}

function divisionCapsFromConfig(raw) {
  const parsed = parseDivisionCaps(raw);
  const out = {};
  for (const [division, cap] of Object.entries(parsed)) {
    out[division] = String(cap);
  }
  return out;
}

function divisionCapsPayload(divisions, capsMap) {
  const out = {};
  for (const division of divisions) {
    const raw = capsMap && Object.prototype.hasOwnProperty.call(capsMap, division) ? capsMap[division] : "";
    if (raw == null || String(raw).trim() === "") continue;
    const cap = Number.parseInt(String(raw), 10);
    if (Number.isInteger(cap) && cap >= 1 && cap <= 500) out[division] = cap;
  }
  return out;
}

function formFromConfig(config) {
  const cfg = objectOrEmpty(config);
  return {
    aceFee: dollarsFromCents(cfg.ace_fee_cents),
    ctpFee: dollarsFromCents(cfg.ctp_fee_cents),
    divisionCaps: divisionCapsFromConfig(cfg.division_caps),
    divisionFees: divisionFeesFromConfig(cfg.division_entry_fees),
    divisions: configuredNames(cfg.divisions),
    entryFee: dollarsFromCents(cfg.entry_fee_cents),
    playFormat: normalizeText(cfg.play_format),
    registrationOpen: Boolean(cfg.registration_open),
    teams: configuredNames(cfg.teams),
  };
}

function requestId(prefix) {
  return `${prefix}-${Date.now()}`;
}

function dispatchRequest(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export function useAdminRegistrationControlsState() {
  const [state, setState] = React.useState(() => normalizeControlsState(currentControlsState()));

  React.useEffect(() => {
    function update(event) {
      const next = event.detail && typeof event.detail === "object" ? event.detail : currentControlsState();
      setCurrentControlsState(next);
      setState(normalizeControlsState(next));
    }
    window.addEventListener("gvdg:admin-registration-controls", update);
    setState(normalizeControlsState(currentControlsState()));
    return () => window.removeEventListener("gvdg:admin-registration-controls", update);
  }, []);

  return state;
}

function EventSelector({ state }) {
  return h("div", { className: "admin-surface admin-event-picker", "data-react-admin-registration-controls": state.status }, [
    h("label", { htmlFor: "rgEvent", key: "label" }, "Event"),
    h("select", {
      disabled: state.status === "loading" && !state.events.length,
      id: "rgEvent",
      key: "select",
      onChange: (event) => dispatchRequest("gvdg:admin-registration-event-select-request", { eventId: event.target.value || null }),
      value: state.selectedEventId,
    }, [
      h("option", { key: "empty", value: "" }, "- select an event -"),
      ...state.events.map((event) => h("option", { key: event.id, value: event.id }, event.label)),
    ]),
    state.status === "loading" && !state.events.length ? h("p", { className: "al-note", key: "loading", role: "status" }, "Loading registration events…") : null,
    state.status === "error" ? h("p", { className: "al-note err", key: "error", role: "alert" }, "Unable to load registration events.") : null,
    state.notice ? h("p", { className: "al-note", key: "notice", role: "status" }, state.notice) : null,
  ]);
}

function DivisionListEditor({ addId, disabled, divisionCaps, divisionFees, defaultEntryFee, hint, label, names, onCapChange, onChange, onFeeChange }) {
  const [selected, setSelected] = React.useState("");
  const [customDraft, setCustomDraft] = React.useState("");
  const existingKeys = new Set(names.map((item) => item.toLowerCase()));
  const isCustom = selected === CUSTOM_DIVISION_VALUE;
  const candidate = isCustom ? customDraft.trim() : selected.trim();

  function add(event) {
    event.preventDefault();
    if (!candidate) return;
    const next = addName(names, candidate);
    if (next.length !== names.length) onChange(next);
    if (isCustom) setCustomDraft("");
    setSelected("");
  }

  return h("div", { className: "al-name-list", key: addId }, [
    h("label", { className: "al-name-label", htmlFor: addId, key: "label" }, label),
    hint ? h("span", { className: "al-note", key: "hint" }, hint) : null,
    names.length ? h("div", { className: "al-name-chips", key: "chips" }, names.map((name) => h("button", {
      "aria-label": `Remove ${name}`,
      className: "al-name-chip",
      disabled,
      key: name,
      onClick: () => onChange(names.filter((item) => item !== name)),
      type: "button",
    }, name))) : null,
    h("div", { className: "al-row", key: "add" }, [
      h("select", {
        disabled,
        id: addId,
        key: "select",
        onChange: (event) => setSelected(event.target.value),
        value: selected,
      }, [
        h("option", { key: "empty", value: "" }, "Select a division…"),
        ...DIVISION_GROUPS.map((group) => {
          const available = group.options.filter(([code]) => !existingKeys.has(code.toLowerCase()));
          if (!available.length) return null;
          return h("optgroup", { key: group.label, label: group.label },
            available.map(([code, text]) => h("option", { key: code, value: code }, text)));
        }),
        h("option", { key: "custom", value: CUSTOM_DIVISION_VALUE }, "Custom division…"),
      ]),
      h("button", {
        className: "admin-btn secondary",
        disabled: disabled || !candidate,
        key: "submit-name",
        onClick: add,
        type: "button",
      }, "Add"),
    ]),
    isCustom ? h("div", { className: "al-row", key: "custom-row" }, [
      h("input", {
        "aria-label": "Custom division name",
        disabled,
        id: `${addId}Custom`,
        key: "custom-input",
        maxLength: 40,
        onChange: (event) => setCustomDraft(event.target.value),
        onKeyDown: (event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          add(event);
        },
        placeholder: "Custom division name",
        value: customDraft,
      }),
    ]) : null,
    names.length ? h("div", { className: "admin-division-fees-wrap", key: "div-fees" }, [
      h("span", { className: "al-name-label", key: "title" }, "Entry fee by division ($)"),
      h("span", { className: "al-note", key: "fee-hint" }, defaultEntryFee
        ? `Leave fee blank for the $${defaultEntryFee} default. Leave cap blank for no division limit.`
        : "Leave fee blank for the default (Free when blank). Leave cap blank for no division limit."),
      h("div", { className: "admin-division-fees", key: "grid" }, names.map((name) => h("div", {
        className: "admin-division-fee-row",
        key: name,
      }, [
        h("span", { className: "admin-division-fee-name", key: "name" }, name),
        h("div", { className: "admin-division-fee-inputs", key: "inputs" }, [
          h("input", {
            "aria-label": `${name} entry fee ($)`,
            "data-division-fee-input": name,
            disabled,
            id: `rgDivFee-${name}`,
            key: "fee",
            min: "0",
            onChange: (event) => onFeeChange(name, event.target.value),
            placeholder: defaultEntryFee || "0",
            step: "0.01",
            type: "number",
            value: divisionFees && Object.prototype.hasOwnProperty.call(divisionFees, name) ? divisionFees[name] : "",
          }),
          h("input", {
            "aria-label": `${name} player cap`,
            "data-division-cap-input": name,
            disabled,
            id: `rgDivCap-${name}`,
            key: "cap",
            max: "500",
            min: "1",
            onChange: (event) => onCapChange(name, event.target.value),
            placeholder: "Cap",
            step: "1",
            type: "number",
            value: divisionCaps && Object.prototype.hasOwnProperty.call(divisionCaps, name) ? divisionCaps[name] : "",
          }),
        ]),
      ]))),
    ]) : null,
  ]);
}

function NameListEditor({ addId, disabled, hint, label, names, onChange, placeholder }) {
  const [draft, setDraft] = React.useState("");

  function add(event) {
    event.preventDefault();
    const next = addName(names, draft);
    if (next.length !== names.length) onChange(next);
    setDraft("");
  }

  return h("div", { className: "al-name-list", key: addId }, [
    h("label", { className: "al-name-label", htmlFor: addId, key: "label" }, label),
    hint ? h("span", { className: "al-note", key: "hint" }, hint) : null,
    names.length ? h("div", { className: "al-name-chips", key: "chips" }, names.map((name) => h("button", {
      "aria-label": `Remove ${name}`,
      className: "al-name-chip",
      disabled,
      key: name,
      onClick: () => onChange(names.filter((item) => item !== name)),
      type: "button",
    }, name))) : null,
    h("div", { className: "al-row", key: "add" }, [
      h("input", {
        disabled,
        id: addId,
        key: "input",
        maxLength: 40,
        onChange: (event) => setDraft(event.target.value),
        onKeyDown: (event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          add(event);
        },
        placeholder,
        value: draft,
      }),
      h("button", { className: "admin-btn secondary", key: "submit-name", disabled: disabled || !draft.trim(), onClick: add, type: "button" }, "Add"),
    ]),
  ]);
}

function SettingsForm({ state }) {
  const [draftState, setDraftState] = React.useState({ eventId: state.selectedEventId, dirty: false, form: formFromConfig(state.config) });
  const [pendingState, setPendingState] = React.useState({ eventId: state.selectedEventId, requestId: "" });
  const isSameEvent = draftState.eventId === state.selectedEventId;
  const form = isSameEvent && (draftState.dirty || state.configStatus !== "ready")
    ? draftState.form
    : formFromConfig(state.config);
  const pendingRequest = pendingState.eventId === state.selectedEventId ? pendingState.requestId : "";
  const setPendingRequest = (requestId) => setPendingState({ eventId: state.selectedEventId, requestId });

  React.useEffect(() => {
    if (!pendingRequest) return undefined;
    function update(event) {
      if (event.detail?.requestId !== pendingRequest) return;
      if (event.detail.ok === true) {
        setDraftState((current) => ({ ...current, dirty: false }));
      }
      setPendingState((current) => (current.requestId === pendingRequest ? { ...current, requestId: "" } : current));
    }
    window.addEventListener("gvdg:admin-registration-config-save-result", update);
    return () => window.removeEventListener("gvdg:admin-registration-config-save-result", update);
  }, [pendingRequest]);

  function setField(field, value) {
    setDraftState((current) => {
      const baseForm = current.eventId === state.selectedEventId && (current.dirty || state.configStatus !== "ready")
        ? current.form
        : formFromConfig(state.config);
      return { eventId: state.selectedEventId, dirty: true, form: { ...baseForm, [field]: value } };
    });
  }

  function submit(event) {
    event.preventDefault();
    if (pendingRequest) return;
    const id = requestId("registration-config");
    setPendingRequest(id);
    const existing = normalizeConfig(state.config && (state.config.liveScoringConfig || state.config.live_scoring_config), form.playFormat, null);
    dispatchRequest("gvdg:admin-registration-config-save-request", {
      body: {
        ace_fee_cents: dollarsToCents(form.aceFee),
        ctp_fee_cents: dollarsToCents(form.ctpFee),
        division_caps: divisionCapsPayload(form.divisions, form.divisionCaps),
        division_entry_fees: divisionFeesPayload(form.divisions, form.divisionFees),
        divisions: form.divisions,
        teams: form.teams,
        entry_fee_cents: dollarsToCents(form.entryFee),
        liveScoringConfig: {
          groupFormat: form.playFormat === "doubles" ? "doubles" : "singles",
          scoringStyle: existing.scoringStyle,
          handicap: existing.handicap === true && existing.scoringStyle !== "matchplay",
          ...(existing.scoringStyle === "putting" && existing.putting ? { putting: existing.putting } : {}),
        },
        play_format: form.playFormat || null,
        registration_open: form.registrationOpen,
      },
      requestId: id,
      valid: true,
    });
  }

  const busy = Boolean(pendingRequest);
  const disabled = busy || state.configStatus === "loading";
  const isDirty = isSameEvent && draftState.dirty;

  function resetDraft() {
    setDraftState({ eventId: state.selectedEventId, dirty: false, form: formFromConfig(state.config) });
  }

  return h("div", { className: "al-section", "data-react-admin-registration-settings": state.configStatus }, [
    h("h4", { className: "al-h", key: "title" }, "Registration settings"),
    state.configStatus === "loading" ? h("p", { className: "al-note", key: "loading", role: "status" }, "Loading registration settings…") : null,
    state.configStatus === "error" ? h("p", { className: "al-note err", key: "error", role: "alert" }, "Unable to load saved settings.") : null,
    h("form", { key: "form", onSubmit: submit }, [
      h("label", { className: "register-addon", htmlFor: "rgOpen", key: "open" }, [
        h("input", {
          checked: form.registrationOpen,
          disabled,
          id: "rgOpen",
          key: "open",
          onChange: (event) => setField("registrationOpen", event.target.checked),
          type: "checkbox",
        }),
        " Registration open",
      ]),
      h("div", { className: "admin-registration-fees", key: "fees" }, [
        h("label", { key: "entry" }, ["Default entry fee ($)", h("input", { disabled, key: "input", id: "rgEntry", min: "0", onChange: (event) => setField("entryFee", event.target.value), size: 5, step: "0.01", type: "number", value: form.entryFee })]),
        h("label", { key: "ctp" }, ["CTP fee ($)", h("input", { disabled, key: "input", id: "rgCtp", min: "0", onChange: (event) => setField("ctpFee", event.target.value), size: 5, step: "0.01", type: "number", value: form.ctpFee })]),
        h("label", { key: "ace" }, ["Ace fee ($)", h("input", { disabled, key: "input", id: "rgAce", min: "0", onChange: (event) => setField("aceFee", event.target.value), size: 5, step: "0.01", type: "number", value: form.aceFee })]),
        h("label", { key: "format" }, "Play format", h("select", { disabled, id: "rgFormat", onChange: (event) => setField("playFormat", event.target.value), value: form.playFormat }, FORMATS.map(([value, label]) => h("option", { key: value || "empty", value }, label)))),
      ]),
      h("div", { key: "menus" }, [
        h(DivisionListEditor, {
          addId: "rgDivisions",
          defaultEntryFee: form.entryFee,
          disabled,
          divisionCaps: form.divisionCaps,
          divisionFees: form.divisionFees,
          hint: "Pick divisions from the menu. Players choose from the ones you add.",
          key: "divisions",
          label: "Divisions",
          names: form.divisions,
          onCapChange: (division, value) => setField("divisionCaps", { ...(form.divisionCaps || {}), [division]: value }),
          onChange: (names) => setField("divisions", names),
          onFeeChange: (division, value) => setField("divisionFees", { ...(form.divisionFees || {}), [division]: value }),
        }),
        form.playFormat === "teams" ? h(NameListEditor, {
          addId: "rgTeams",
          disabled,
          hint: "Add every team, save, then assign players on the roster.",
          key: "teams",
          label: "Teams",
          names: form.teams,
          onChange: (names) => setField("teams", names),
          placeholder: "Add a team",
        }) : null,
      ]),
      h("button", { className: "admin-btn", disabled: busy, key: "submit", style: { marginTop: "0.5rem" }, type: "submit" }, busy ? "Saving…" : "Save settings"),
      isDirty ? h("div", {
        className: "admin-sticky-save",
        "data-admin-sticky-save": "true",
        key: "sticky-save",
        role: "status",
      }, [
        h("span", { className: "admin-sticky-save-label", key: "label" }, "Unsaved registration settings"),
        h("div", { className: "admin-sticky-save-actions", key: "actions" }, [
          h("button", { className: "admin-btn secondary", disabled: busy, key: "reset", onClick: resetDraft, type: "button" }, "Reset"),
          h("button", { className: "admin-btn", disabled: busy, key: "save", type: "submit" }, busy ? "Saving…" : "Save changes"),
        ]),
      ]) : null,
    ]),
  ]);
}

function AdminRegistrationControlsContent({ state: controlsState }) {
  return h(React.Fragment, null, [
    h(EventSelector, { key: "event", state: controlsState }),
    controlsState.selectedEventId ? h(SettingsForm, { key: "settings", state: controlsState }) : null,
  ]);
}

function ConnectedAdminRegistrationControls() {
  const controlsState = useAdminRegistrationControlsState();
  return h(AdminRegistrationControlsContent, { state: controlsState });
}

export function AdminRegistrationControls({ state }) {
  return state
    ? h(AdminRegistrationControlsContent, { state })
    : h(ConnectedAdminRegistrationControls);
}
