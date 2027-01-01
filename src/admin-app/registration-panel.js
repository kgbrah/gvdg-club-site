import React from "react";

import {
  AdminRegistrationAcePotControls,
  AdminRegistrationAssignControls,
  AdminRegistrationCtpAddForm,
  AdminRegistrationMemberOptions,
} from "./registration-actions.js";
import { AdminRegistrationControls, useAdminRegistrationControlsState } from "./registration-controls.js";
import { AdminPayoutCalculatorPanel } from "./payout-calculator-panel.js";
import { AdminRegistrationMemberPicker } from "./registration-member-picker.js";
import { AdminRegistrationManualPlayerForm } from "./registration-manual-player-form.js";
import { AdminRegistrationRoster } from "./registration-roster.js";
import { AdminRegistrationAcePot, AdminRegistrationCreditsList, AdminRegistrationCtpsList } from "./registration-widgets.js";
import { AdminTournamentPanel } from "./tournament-panel.js";

const h = React.createElement;

function RegistrationBody({ eventId, eventStatus }) {
  return h("div", { "data-react-admin-registration-panel": "ready", style: { marginTop: "1rem" } }, [
    h(AdminTournamentPanel, { eventId, key: "tournament-" + eventId }),
    h(AdminRegistrationRoster, { key: "roster" }),
    h(AdminPayoutCalculatorPanel, { key: "payouts-" + eventId }),
    h("details", { className: "al-section admin-reg-drawer", "data-reg-drawer": "members", key: "picker-drawer" }, [
      h("summary", { className: "al-h admin-payout-summary", key: "sum" }, "Add club members"),
      h("div", { className: "admin-reg-drawer-body", key: "body" }, h(AdminRegistrationMemberPicker, { eventStatus, key: "picker-" + eventId })),
    ]),
    h("details", { className: "al-section admin-reg-drawer", "data-reg-drawer": "assign", key: "assign-drawer" }, [
      h("summary", { className: "al-h admin-payout-summary", key: "sum" }, "Assign starting holes"),
      h("div", { className: "admin-reg-drawer-body", key: "body" }, h(AdminRegistrationAssignControls, { key: "assign" })),
    ]),
    h("details", { className: "al-section admin-reg-drawer", "data-reg-drawer": "manual", key: "manual-drawer" }, [
      h("summary", { className: "al-h admin-payout-summary", key: "sum" }, "Add manual player"),
      h("div", { className: "admin-reg-drawer-body", key: "body" }, h(AdminRegistrationManualPlayerForm, { key: "manual" })),
    ]),
    h("details", { className: "al-section admin-reg-drawer", "data-reg-drawer": "ctps", key: "ctps" }, [
      h("summary", { className: "al-h admin-payout-summary", key: "title" }, "CTPs (closest to pin)"),
      h("div", { className: "admin-reg-drawer-body", key: "body" }, [
        h(AdminRegistrationMemberOptions, { key: "members" }),
        h(AdminRegistrationCtpAddForm, { key: "form" }),
        h("div", { key: "list", style: { marginTop: "0.5rem" } }, h(AdminRegistrationCtpsList)),
      ]),
    ]),
    h("details", { className: "al-section admin-reg-drawer", "data-reg-drawer": "credits", key: "credits" }, [
      h("summary", { className: "al-h admin-payout-summary", key: "title" }, "Store credit payouts"),
      h("div", { className: "admin-reg-drawer-body", key: "body" }, [
        h("p", { className: "al-note", key: "note" }, "Award credit from registered-player rows or CTP rows, then review the payout ledger here."),
        h("div", { key: "list", style: { marginTop: "0.5rem" } }, h(AdminRegistrationCreditsList)),
      ]),
    ]),
    h("details", { className: "al-section admin-reg-drawer", "data-reg-drawer": "ace", key: "ace" }, [
      h("summary", { className: "al-h admin-payout-summary", key: "title" }, "Ace pot"),
      h("div", { className: "admin-reg-drawer-body", key: "body" }, [
        h(AdminRegistrationAcePot, { key: "summary" }),
        h(AdminRegistrationAcePotControls, { key: "controls" }),
      ]),
    ]),
  ]);
}

export function AdminRegistrationPanel() {
  const state = useAdminRegistrationControlsState();
  const selected = state.events.find((event) => event.id === state.selectedEventId);

  return h(React.Fragment, null, [
    h(AdminRegistrationControls, { key: "controls", state }),
    state.selectedEventId ? h(RegistrationBody, {
      eventId: state.selectedEventId,
      eventStatus: selected ? selected.status : "",
      key: "body",
    }) : h("p", {
      className: "al-note",
      "data-react-admin-registration-panel": "empty",
      key: "empty",
      style: { marginTop: "0.75rem" },
    }, "Select a scheduled or live event to manage registration."),
  ]);
}
