import React from "react";

import { adminConfirm } from "./admin-dialogs.js";
import { layoutLabel } from "./scoring-model.js";

const h = React.createElement;

function dispatchRequest(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export function AdminLiveTdControls({ state, focusRequest = null }) {
  const snap = state.snap || {};
  const players = (Array.isArray(snap.players) ? snap.players : []).filter((p) => p && !p.removed);
  const layouts = Array.isArray(state.teeSignData?.layouts) ? state.teeSignData.layouts : [];

  const [newName, setNewName] = React.useState("");
  const [newHole, setNewHole] = React.useState("1");
  const [newDivision, setNewDivision] = React.useState("");

  const [moveIndex, setMoveIndex] = React.useState("");
  const [moveHole, setMoveHole] = React.useState("1");

  const [removeIndex, setRemoveIndex] = React.useState("");
  const [nextLayoutId, setNextLayoutId] = React.useState("");
  const [busy, setBusy] = React.useState("");

  const detailsRef = React.useRef(null);
  const addNameRef = React.useRef(null);
  const moveSelectRef = React.useRef(null);
  const dnfSelectRef = React.useRef(null);

  React.useEffect(() => {
    if (!focusRequest || !focusRequest.seq) return;
    if (detailsRef.current) detailsRef.current.open = true;
    const target = focusRequest.kind === "move"
      ? moveSelectRef.current
      : focusRequest.kind === "dnf"
        ? dnfSelectRef.current
        : addNameRef.current;
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
  }, [focusRequest?.seq, focusRequest?.kind]);

  React.useEffect(() => {
    function onDone(event) {
      const kind = event.detail?.kind;
      if (kind === "add-player" || kind === "move-card" || kind === "remove-player" || kind === "change-layout") {
        setBusy("");
        if (kind === "add-player" && event.detail?.ok) {
          setNewName("");
          setNewDivision("");
        }
      }
    }
    window.addEventListener("gvdg:admin-scoring-action-result", onDone);
    return () => window.removeEventListener("gvdg:admin-scoring-action-result", onDone);
  }, []);

  if (snap.status !== "live") return null;

  function handleAdd(event) {
    event.preventDefault();
    const name = newName.trim();
    if (!name || busy) return;
    const startingHole = parseInt(newHole, 10);
    setBusy("add-player");
    dispatchRequest("gvdg:admin-scoring-add-player-request", {
      name,
      startingHole: Number.isInteger(startingHole) && startingHole >= 1 ? startingHole : 1,
      division: newDivision.trim() || undefined,
    });
  }

  function handleMove(event) {
    event.preventDefault();
    const index = parseInt(moveIndex, 10);
    const startingHole = parseInt(moveHole, 10);
    if (!Number.isInteger(index) || !Number.isInteger(startingHole) || startingHole < 1 || busy) return;
    setBusy("move-card");
    dispatchRequest("gvdg:admin-scoring-move-card-request", { index, startingHole });
  }

  async function handleRemove(dnf) {
    const index = parseInt(removeIndex, 10);
    if (!Number.isInteger(index) || busy) return;
    const player = players.find((p) => p.index === index);
    if (!player) return;
    const ok = await adminConfirm({
      title: dnf ? "Mark player DNF?" : "Remove player from round?",
      message: dnf
        ? `Mark ${player.name} as DNF? Their scores so far will stay recorded on the card.`
        : `Remove ${player.name} from this live round and clear their entered scores?`,
      confirmText: dnf ? "Mark DNF" : "Remove player",
      danger: true,
    });
    if (!ok) return;
    setBusy("remove-player");
    dispatchRequest("gvdg:admin-scoring-remove-player-request", { index: player.index, name: player.name, dnf });
  }

  async function handleLayout(event) {
    event.preventDefault();
    const layoutId = parseInt(nextLayoutId, 10);
    if (!Number.isInteger(layoutId) || busy) return;
    const target = layouts.find((l) => Number(l.id) === layoutId);
    const ok = await adminConfirm({
      title: "Switch live layout?",
      message: `Switch this live round to "${target ? target.name : `Layout #${layoutId}`}"? Scores on matching hole numbers are preserved.`,
      confirmText: "Switch layout",
    });
    if (!ok) return;
    setBusy("change-layout");
    dispatchRequest("gvdg:admin-scoring-change-layout-request", { layoutId });
  }

  return h("details", {
    className: "admin-surface admin-details admin-live-td-controls",
    "data-admin-live-td-controls": "ready",
    ref: detailsRef,
    style: { marginTop: "0.9rem" },
  }, [
    h("summary", { key: "sum" }, "Field TD controls (late add, move card, DNF / remove, layout)"),
    h("div", { className: "admin-td-grid", key: "grid" }, [
      h("form", { className: "admin-td-block", key: "add", onSubmit: handleAdd }, [
        h("h5", { className: "al-h", key: "h" }, "Add late player"),
        h("div", { className: "admin-td-fields", key: "f" }, [
          h("input", {
            "aria-label": "Late player name",
            key: "name",
            maxLength: 60,
            onChange: (e) => setNewName(e.target.value),
            placeholder: "Player name",
            ref: addNameRef,
            required: true,
            type: "text",
            value: newName,
          }),
          h("input", {
            "aria-label": "Starting hole",
            key: "hole",
            max: 27,
            min: 1,
            onChange: (e) => setNewHole(e.target.value),
            placeholder: "Hole",
            type: "number",
            value: newHole,
          }),
          h("input", {
            "aria-label": "Division (optional)",
            key: "div",
            maxLength: 20,
            onChange: (e) => setNewDivision(e.target.value),
            placeholder: "Division (opt)",
            type: "text",
            value: newDivision,
          }),
          h("button", { className: "admin-btn secondary", disabled: Boolean(busy) || !newName.trim(), key: "btn", type: "submit" },
            busy === "add-player" ? "Adding…" : "Add player"),
        ]),
      ]),
      players.length > 0 ? h("form", { className: "admin-td-block", key: "move", onSubmit: handleMove }, [
        h("h5", { className: "al-h", key: "h" }, "Move player to another card"),
        h("div", { className: "admin-td-fields", key: "f" }, [
          h("select", {
            "aria-label": "Player to move",
            key: "p",
            onChange: (e) => setMoveIndex(e.target.value),
            ref: moveSelectRef,
            value: moveIndex,
          }, [
            h("option", { key: "none", value: "" }, "Select player…"),
            ...players.map((p) => h("option", { key: p.index, value: String(p.index) }, `${p.name} (card ${p.cardId || `h${p.startingHole || 1}`})`)),
          ]),
          h("input", {
            "aria-label": "Destination card starting hole",
            key: "h-in",
            max: 27,
            min: 1,
            onChange: (e) => setMoveHole(e.target.value),
            placeholder: "Hole #",
            type: "number",
            value: moveHole,
          }),
          h("button", { className: "admin-btn secondary", disabled: Boolean(busy) || moveIndex === "", key: "btn", type: "submit" },
            busy === "move-card" ? "Moving…" : "Move to hole card"),
        ]),
      ]) : null,
      players.length > 0 ? h("div", { className: "admin-td-block", key: "remove" }, [
        h("h5", { className: "al-h", key: "h" }, "DNF or remove player"),
        h("div", { className: "admin-td-fields", key: "f" }, [
          h("select", {
            "aria-label": "Player to remove or mark DNF",
            key: "p",
            onChange: (e) => setRemoveIndex(e.target.value),
            ref: dnfSelectRef,
            value: removeIndex,
          }, [
            h("option", { key: "none", value: "" }, "Select player…"),
            ...players.map((p) => h("option", { key: p.index, value: String(p.index) }, p.name)),
          ]),
          h("button", {
            className: "admin-btn secondary",
            disabled: Boolean(busy) || removeIndex === "",
            key: "dnf",
            onClick: () => void handleRemove(true),
            type: "button",
          }, busy === "remove-player" ? "Updating…" : "Mark DNF (keep scores)"),
          h("button", {
            className: "admin-btn danger",
            disabled: Boolean(busy) || removeIndex === "",
            key: "rem",
            onClick: () => void handleRemove(false),
            type: "button",
          }, "Remove player"),
        ]),
      ]) : null,
      layouts.length > 0 ? h("form", { className: "admin-td-block", key: "layout", onSubmit: handleLayout }, [
        h("h5", { className: "al-h", key: "h" }, "Switch live layout"),
        h("div", { className: "admin-td-fields", key: "f" }, [
          h("select", {
            "aria-label": "Target layout",
            key: "l",
            onChange: (e) => setNextLayoutId(e.target.value),
            value: nextLayoutId,
          }, [
            h("option", { key: "none", value: "" }, "Select layout…"),
            ...layouts.map((l) => h("option", { key: l.id, value: String(l.id) }, layoutLabel(l))),
          ]),
          h("button", { className: "admin-btn secondary", disabled: Boolean(busy) || !nextLayoutId, key: "btn", type: "submit" },
            busy === "change-layout" ? "Switching…" : "Change layout"),
        ]),
      ]) : null,
    ].filter(Boolean)),
  ]);
}
