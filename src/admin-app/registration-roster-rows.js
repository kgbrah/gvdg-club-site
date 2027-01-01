import React from "react";
import { KarmaChip } from "../shared/karma.js";

import { adminConfirm } from "./admin-dialogs.js";
import { showUndoToast } from "../shared/undo-toast.js";

const h = React.createElement;

function dispatchRequest(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function rosterMeta(parts) {
  return parts.filter(Boolean).join(" / ");
}

function PaidChip({ paid }) {
  return h("span", {
    className: paid ? "admin-roster-chip paid" : "admin-roster-chip unpaid",
  }, paid ? "Paid" : "Unpaid");
}

function ChoiceOrText({ ariaLabel, names, onCommit, placeholder, setValue, value }) {
  const current = String(value || "");
  if (names && names.length) {
    const options = [];
    const seen = new Set();
    if (current && !names.includes(current)) {
      options.push(current);
      seen.add(current);
    }
    for (const name of names) {
      const text = String(name || "").trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      options.push(text);
    }
    return h("select", {
      "aria-label": ariaLabel,
      onChange: (event) => {
        setValue(event.target.value);
        onCommit(event.target.value);
      },
      value: current,
    }, [
      h("option", { key: "empty", value: "" }, placeholder || "Select"),
      ...options.map((name) => h("option", { key: name, value: name }, name)),
    ]);
  }
  return h("input", {
    "aria-label": ariaLabel,
    maxLength: 40,
    onBlur: () => onCommit(current),
    onChange: (event) => setValue(event.target.value),
    onKeyDown: (event) => {
      if (event.key === "Enter") event.currentTarget.blur();
    },
    placeholder,
    type: "text",
    value: current,
  });
}

export function RegistrationRow({ divisions = [], registration, teams = [] }) {
  const regKey = `${registration.id}:${registration.division}:${registration.team}:${registration.startingHole}:${registration.checkedIn}:${registration.paidEntry}`;
  const [rowDraft, setRowDraft] = React.useState({
    key: regKey,
    division: registration.division,
    team: registration.team,
    startingHole: registration.startingHole,
    checkedIn: registration.checkedIn,
    paidEntry: registration.paidEntry,
  });
  const baseRow = {
    key: regKey,
    division: registration.division,
    team: registration.team,
    startingHole: registration.startingHole,
    checkedIn: registration.checkedIn,
    paidEntry: registration.paidEntry,
  };
  const currentRow = rowDraft.key === regKey ? rowDraft : baseRow;
  const { division, team, startingHole, checkedIn, paidEntry } = currentRow;
  const updateRow = (changes) => setRowDraft((prev) => ({ ...(prev.key === regKey ? prev : baseRow), ...changes }));
  const setDivision = (value) => updateRow({ division: value });
  const setTeam = (value) => updateRow({ team: value });
  const setStartingHole = (value) => updateRow({ startingHole: value });
  const setCheckedIn = (value) => updateRow({ checkedIn: value });
  const setPaidEntry = (value) => updateRow({ paidEntry: value });
  const [amountValue, setAmountValue] = React.useState("");
  const [awardBusy, setAwardBusy] = React.useState(false);
  const awardKeyRef = React.useRef("");
  const awardRequestRef = React.useRef("");

  React.useEffect(() => {
    function onResult(event) {
      const detail = event.detail && typeof event.detail === "object" ? event.detail : {};
      if (!awardRequestRef.current || detail.requestId !== awardRequestRef.current) return;
      awardRequestRef.current = "";
      setAwardBusy(false);
      if (detail.ok) {
        awardKeyRef.current = "";
        setAmountValue("");
      }
    }
    window.addEventListener("gvdg:admin-registration-credit-result", onResult);
    return () => window.removeEventListener("gvdg:admin-registration-credit-result", onResult);
  }, []);

  async function requestAwardCredit() {
    if (awardBusy) return;
    const dollars = Number.parseFloat(amountValue);
    if (!Number.isFinite(dollars) || dollars <= 0) {
      dispatchRequest("gvdg:admin-registration-roster-credit-request", {
        amountValue,
        memberId: registration.memberId,
        memberName: registration.name,
      });
      return;
    }
    const confirmed = await adminConfirm({
      title: "Award store credit?",
      message: `Award $${dollars.toFixed(2)} store credit to ${registration.name || registration.memberId}?`,
      confirmText: "Award credit",
    });
    if (!confirmed) return;
    if (!awardKeyRef.current) {
      awardKeyRef.current = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    const requestId = `roster-credit-${registration.id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    awardRequestRef.current = requestId;
    setAwardBusy(true);
    dispatchRequest("gvdg:admin-registration-roster-credit-request", {
      amountValue,
      idempotencyKey: awardKeyRef.current,
      memberId: registration.memberId,
      memberName: registration.name,
      requestId,
    });
  }

  function patchText(field, value, previous) {
    const next = value.trim();
    if (next === previous) return;
    dispatchRequest("gvdg:admin-registration-roster-patch-request", {
      patch: { [field]: next || null },
      registration: registration.source,
    });
  }

  function patchStartingHole() {
    const parsed = Number.parseInt(startingHole, 10);
    const next = Number.isFinite(parsed) && parsed >= 1 ? parsed : null;
    const previous = registration.startingHole ? Number.parseInt(registration.startingHole, 10) : null;
    if (next === previous) return;
    dispatchRequest("gvdg:admin-registration-roster-patch-request", {
      patch: { starting_hole: next },
      registration: registration.source,
    });
  }

  function submitOnEnter(event) {
    if (event.key === "Enter") event.currentTarget.blur();
  }

  function patchFlag(field, value) {
    dispatchRequest("gvdg:admin-registration-roster-patch-request", {
      patch: { [field]: value },
      registration: registration.source,
    });
  }

  async function requestRemove() {
    const confirmed = await adminConfirm({
      title: "Remove player",
      message: registration.paidEntry
        ? `Remove ${registration.name} from this event? Their entry is marked paid; this does not refund automatically.`
        : `Remove ${registration.name} from this event?`,
      confirmText: "Remove",
      danger: true,
    });
    if (!confirmed) return;
    dispatchRequest("gvdg:admin-registration-remove-request", { registration: registration.source });
  }

  const holeLabel = startingHole ? `Hole ${startingHole}` : "";
  const meta = rosterMeta([holeLabel, division, team]) || "No hole or division yet";

  return h("article", { className: "admin-roster-card", "data-admin-registration-id": registration.id }, [
    h("div", { className: "admin-roster-face", key: "face" }, [
      h("div", { className: "admin-roster-identity", key: "id" }, [
        h("strong", { className: "lb-name", key: "name" }, [registration.name, h(KarmaChip, { key: "karma", memberId: registration.member_id || registration.memberId })]),
        h("span", { className: "admin-roster-meta", key: "meta" }, meta),
      ]),
      h("div", { className: "admin-roster-actions", key: "actions" }, [
        h(PaidChip, { key: "paid", paid: paidEntry }),
        h("button", {
          "aria-label": checkedIn ? `${registration.name} is checked in` : `Check in ${registration.name}`,
          "aria-pressed": checkedIn ? "true" : "false",
          className: checkedIn ? "admin-btn admin-roster-checkin on" : "admin-btn admin-roster-checkin",
          key: "checkin",
          onClick: () => {
            const prev = checkedIn;
            const next = !checkedIn;
            setCheckedIn(next);
            patchFlag("checked_in", next);
            showUndoToast({
              message: next ? `Checked in ${registration.name}` : `Unchecked ${registration.name}`,
              onUndo: () => {
                setCheckedIn(prev);
                patchFlag("checked_in", prev);
              },
            });
          },
          type: "button",
        }, checkedIn ? "In" : "Check in"),
      ]),
    ]),
    h("details", { className: "admin-roster-details", key: "details" }, [
      h("summary", { key: "sum" }, "Details"),
      h("div", { className: "admin-roster-fields", key: "fields" }, [
        h("label", { key: "division" }, [
          "Division",
          h(ChoiceOrText, {
            ariaLabel: `Division for ${registration.name}`,
            key: "input",
            names: divisions,
            onCommit: (next) => patchText("division", next, registration.division),
            placeholder: "division",
            setValue: setDivision,
            value: division,
          }),
        ]),
        h("label", { key: "team" }, [
          "Team",
          h(ChoiceOrText, {
            ariaLabel: `Team for ${registration.name}`,
            key: "input",
            names: teams,
            onCommit: (next) => patchText("team", next, registration.team),
            placeholder: teams.length ? "No team" : "pair/team",
            setValue: setTeam,
            value: team,
          }),
        ]),
        h("label", { key: "starting-hole" }, [
          "Start hole",
          h("input", {
            "aria-label": `Starting hole for ${registration.name}`,
            key: "input",
            min: "1",
            onBlur: patchStartingHole,
            onChange: (event) => setStartingHole(event.target.value),
            onKeyDown: submitOnEnter,
            type: "number",
            value: startingHole,
          }),
        ]),
        h("label", { className: "admin-roster-toggle", key: "paid-entry" }, [
          h("input", {
            "aria-label": `Paid entry for ${registration.name}`,
            key: "input",
            checked: paidEntry,
            onChange: (event) => {
              const prev = paidEntry;
              const next = event.target.checked;
              setPaidEntry(next);
              patchFlag("paid_entry", next);
              showUndoToast({
                message: next ? `Marked ${registration.name} paid` : `Marked ${registration.name} unpaid`,
                onUndo: () => {
                  setPaidEntry(prev);
                  patchFlag("paid_entry", prev);
                },
              });
            },
            type: "checkbox",
          }),
          "Paid entry",
        ]),
        registration.memberId ? h("div", { className: "credit-award", key: "credit" }, [
          h("input", {
            "aria-label": `Store credit amount for ${registration.name}`,
            key: "amount",
            min: "0",
            onChange: (event) => { awardKeyRef.current = ""; setAmountValue(event.target.value); },
            placeholder: "$",
            step: "0.01",
            type: "number",
            value: amountValue,
          }),
          h("button", {
            className: "admin-btn secondary",
            disabled: awardBusy,
            key: "award",
            onClick: () => { void requestAwardCredit(); },
            type: "button",
          }, awardBusy ? "Awarding…" : "Award"),
        ]) : null,
        h("button", {
          className: "admin-btn danger admin-roster-remove",
          key: "remove",
          onClick: requestRemove,
          type: "button",
        }, "Remove"),
      ].filter(Boolean)),
    ]),
  ]);
}

export function ManualPlayerRow({ player }) {
  async function requestRemove() {
    const confirmed = await adminConfirm({
      title: "Remove manual player",
      message: `Remove ${player.name || "this player"}?`,
      confirmText: "Remove",
      danger: true,
    });
    if (!confirmed) return;
    dispatchRequest("gvdg:admin-registration-manual-remove-request", { player: player.source });
  }

  const meta = rosterMeta([player.division, player.team]) || "Walk-on";

  return h("article", { className: "admin-roster-card", "data-admin-registration-manual-id": player.id }, [
    h("div", { className: "admin-roster-face", key: "face" }, [
      h("div", { className: "admin-roster-identity", key: "id" }, [
        h("strong", { className: "lb-name", key: "name" }, player.name),
        h("span", { className: "admin-roster-meta", key: "meta" }, meta),
      ]),
      h("div", { className: "admin-roster-actions", key: "actions" }, [
        h("span", { className: "admin-roster-chip walk-on", key: "tag" }, "Walk-on"),
        h("button", {
          className: "admin-btn danger",
          key: "remove",
          onClick: requestRemove,
          type: "button",
        }, "Remove"),
      ]),
    ]),
  ]);
}
