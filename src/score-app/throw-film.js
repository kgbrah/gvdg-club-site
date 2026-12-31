import React from "react";
import { createPortal } from "react-dom";
import { Video } from "lucide-react";

import { useAccessibleDialog } from "../shared/a11y.js";
import {
  MAX_CLIP_BYTES,
  MAX_SECONDS,
  filmPlaceLabel,
  suggestedMoment,
  usePhoneLandscape,
} from "./throw-film-media.js";
import {
  ThrowFilmActions,
  ThrowFilmDraftsList,
  ThrowFilmHeader,
  ThrowFilmMedia,
  clipDraftStatus,
  useThrowCamera,
} from "./throw-film-views.js";

export { useClipRecovery } from "./use-clip-recovery.js";
export {
  clipScopeFromLocation,
  clipsForStanding,
  frameOrientation,
  phoneIsLandscape,
  setTrackTorch,
  suggestedMoment,
  torchConstraints,
  trackSupportsTorch,
} from "./throw-film-media.js";

const h = React.createElement;

function icon(Icon) {
  return h(Icon, { "aria-hidden": "true", focusable: "false", size: 16, strokeWidth: 2.4 });
}

function clipMetadata(player, hole, putting, par, highlight) {
  const source = player.source || {};
  return {
    hole,
    playerIndex: Array.isArray(source.playerIndexes) ? source.playerIndexes[0] : source.index,
    playerName: source.type === "pair" ? "" : String(player.label || "").replace(/\s+\(you\)$/i, ""),
    highlight,
    moment: (putting ? null : suggestedMoment(player.currentScore, par)) || (highlight ? "manual" : ""),
  };
}

function filmPromptTitle(putting, moment) {
  if (putting) return "Film the putt. Star it if it's a highlight.";
  if (moment === "ace") return "That's an ace. Save it as a highlight?";
  if (moment === "birdie") return "Birdie. Star it as a highlight?";
  return "Film the throw. Star it if it's a highlight.";
}

export function ThrowFilm(props) {
  const [open, setOpen] = React.useState(null);
  const rows = props.offlineRows || (Array.isArray(props.rows) ? props.rows : []);
  const hole = props.hole && props.hole.hole;
  const putting = props.putting === true;
  const recovery = props.recovery;
  if (!recovery || !rows.length || !hole) return null;
  const filmLabel = putting ? "Film a putt" : "Film a throw";
  const count = recovery.drafts.length;
  return h(React.Fragment, null, [
    h("button", {
      "aria-label": count ? filmLabel + ", " + count + " clips on this phone" : filmLabel,
      className: "score-glove-tool",
      key: "film",
      title: filmLabel,
      type: "button",
      onClick: () => setOpen({
        scopeKey: recovery.scopeKey, hole, putting, rows, par: props.hole.par,
        placeLabel: filmPlaceLabel(props.hole, putting),
      }),
    }, [icon(Video), h("span", { key: "label" }, count ? "Film (" + count + ")" : "Film")]),
    open?.scopeKey === recovery.scopeKey ? h(ThrowFilmSheet, {
      ...open,
      key: "sheet",
      recovery,
      offline: props.offline,
      onClose: () => setOpen(null),
    }) : null,
  ]);
}

function ThrowFilmSheetStatus({ phase, seconds, error, activeDraft, draft, draftOnPhone, stored }) {
  return h(React.Fragment, null, [
    phase === "recording" ? h("p", { className: "throw-film-timer", key: "timer" }, "Recording " + seconds + "s / " + MAX_SECONDS + "s") : null,
    error ? h("p", { className: "throw-film-error", key: "error", role: "alert" }, error) : null,
    phase === "persisting" ? h("p", { className: "muted", key: "persisting", role: "status" }, "Saving draft on this phone…")
      : activeDraft && stored ? h("p", { className: "muted", key: "draft-status", role: "status" },
        !draftOnPhone && draft.state === "pending" ? "Check Round clips for this upload." : clipDraftStatus(activeDraft)) : null,
  ]);
}

function useThrowFilmDraftState(props, metadataRef, closingRef, setPhase, setError) {
  const [clipUrl, setClipUrl] = React.useState("");
  const [draft, setDraft] = React.useState(null);
  const [stored, setStored] = React.useState(false);
  const draftBlob = draft?.blob || null;
  React.useEffect(() => {
    if (!draftBlob) { setClipUrl(""); return undefined; }
    const url = URL.createObjectURL(draftBlob);
    setClipUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [draftBlob]);

  function onRecorded(blob) {
    if (!blob.size) { setError("The recording was empty. Try again."); setPhase("idle"); return; }
    const next = {
      ...metadataRef.current, blob, id: crypto.randomUUID(), createdAt: Date.now(),
      state: "draft", attempt: 0, nextAt: 0,
    };
    setDraft(next);
    setStored(false);
    setPhase("persisting");
    void props.recovery.put(next).then(() => {
      setStored(true);
      setPhase("review");
      if (closingRef.current) props.onClose();
    }).catch(() => {
      closingRef.current = false;
      setError("This phone couldn’t store the draft. Keep this window open and download a copy.");
      setPhase("review");
    });
  }

  return { clipUrl, draft, setDraft, stored, setStored, onRecorded };
}

function ThrowFilmPlayerSelect({ locked, player, rows, onChange }) {
  return h("label", { className: "lbl" }, [
    "Player",
    h("select", { key: "select", disabled: locked, value: String(player.key), onChange },
      rows.map((row) => h("option", { key: row.key, value: String(row.key) }, row.label))),
  ]);
}

function ThrowFilmHighlightToggle({ highlight, disabled, onChange }) {
  return h("label", { className: "throw-film-star" }, [
    h("input", { checked: highlight, disabled, key: "check", onChange, type: "checkbox" }),
    "Round highlight",
  ]);
}

function useThrowFilmControls({ props, rows, camera, phase, draft, stored, highlight, metadataRef, playerEditedRef, setDraft, setStored, setPlayerKey, setHighlight, setError, setPhase }) {
  async function discard() {
    if (phase === "saving" || phase === "persisting" || draft?.state === "pending") return;
    if (camera.dropActiveRecording()) return;
    try {
      if (stored && draft) await props.recovery.remove(draft.id);
      camera.stopStream();
      props.onClose();
    } catch { setError("Couldn’t delete the clip from this phone."); }
  }
  function review(record) {
    camera.stopStream();
    setDraft(record);
    setStored(true);
    playerEditedRef.current = false;
    const original = rows.find((row) => clipMetadata(row, record.hole, props.putting, props.par, false).playerIndex === record.playerIndex);
    if (original) setPlayerKey(String(original.key));
    setHighlight(record.highlight);
    setError("");
    setPhase("review");
  }
  function retake() { setDraft(null); setStored(false); setError(""); setPhase("idle"); }
  async function save() {
    if (!draft || phase !== "review" || draft.state === "pending") return;
    if (draft.blob.size > MAX_CLIP_BYTES) { setError("That clip is too big to upload. You can download a copy."); return; }
    setPhase("saving");
    setError("");
    const nextMeta = draft.attempt || draft.hole !== props.hole ? {}
      : playerEditedRef.current ? metadataRef.current : { highlight, moment: draft.moment || (highlight ? "manual" : "") };
    try { await props.recovery.put({ ...draft, ...nextMeta, state: "pending", nextAt: 0, error: null }); props.onClose(); }
    catch { setError("This phone couldn’t save the upload. Try again or download a copy."); setPhase("review"); }
  }
  return { discard, review, retake, save };
}

function useThrowFilmSheetState(props) {
  const rows = props.rows;
  const [playerKey, setPlayerKey] = React.useState(() => String((rows.find((row) => row.isMe) || rows[0]).key));
  const player = rows.find((row) => String(row.key) === playerKey) || rows[0];
  const moment = props.putting ? null : suggestedMoment(player.currentScore, props.par);
  const [highlightOverride, setHighlightOverride] = React.useState({ key: "", value: null });
  const highlightScope = `${player.key}:${player.currentScore}:${props.par}`;
  const highlight = highlightOverride.key === highlightScope && highlightOverride.value !== null
    ? highlightOverride.value : Boolean(moment);
  const setHighlight = (value) => setHighlightOverride({ key: highlightScope, value });
  const [phase, setPhase] = React.useState("idle");
  const [error, setError] = React.useState("");
  const [seconds, setSeconds] = React.useState(0);
  return { playerKey, setPlayerKey, player, moment, highlight, setHighlight, phase, setPhase, error, setError, seconds, setSeconds };
}

function deriveThrowFilmView(props, state, draft) {
  const draftOnPhone = props.recovery.drafts.find((row) => row.id === draft?.id);
  const { phase } = state;
  const reviewing = phase === "review" || phase === "saving" || phase === "persisting";
  const canEdit = !draft || (draft.state === "draft" && draft.hole === props.hole);
  const activeDraft = draftOnPhone || draft;
  const hint = reviewing && activeDraft
    ? ((props.putting ? "Station " : "Hole ") + activeDraft.hole + " · " + (activeDraft.playerName || "Card player"))
    : filmPromptTitle(props.putting, state.moment);
  const locked = phase === "recording" || phase === "persisting" || phase === "saving";
  const showDiscard = phase === "recording" || (phase === "review" && activeDraft?.state !== "pending");
  return { draftOnPhone, reviewing, canEdit, activeDraft, hint, locked, showDiscard };
}

function ThrowFilmDialogContent({ props, state, draft, stored, clipUrl, camera, playRef, playerEditedRef, requestClose, controls }) {
  const view = deriveThrowFilmView(props, state, draft);
  return [
    h("div", { className: "grab", key: "grab" }),
    h(ThrowFilmHeader, { hole: props.hole, key: "head", onClose: requestClose, placeLabel: props.placeLabel }),
    h("p", { className: "muted", key: "hint" }, view.hint),
    props.recovery.storageError ? h("p", { className: "throw-film-error", key: "storage", role: "alert" }, "This phone’s clip storage is unavailable.") : null,
    !view.reviewing && state.phase !== "recording" ? h(ThrowFilmDraftsList, { drafts: props.recovery.drafts, key: "drafts", onReview: controls.review, putting: props.putting }) : null,
    view.canEdit ? h(ThrowFilmPlayerSelect, {
      key: "who", locked: view.locked, player: state.player, rows: props.rows,
      onChange: (event) => { state.setPlayerKey(event.target.value); playerEditedRef.current = Boolean(draft); },
    }) : null,
    h(ThrowFilmMedia, { clipUrl, key: "media", liveRef: camera.liveRef, playRef, reviewing: view.reviewing }),
    h(ThrowFilmSheetStatus, { activeDraft: view.activeDraft, draft, draftOnPhone: view.draftOnPhone, error: state.error, key: "status", phase: state.phase, seconds: state.seconds, stored }),
    view.canEdit ? h(ThrowFilmHighlightToggle, {
      disabled: state.phase === "persisting" || state.phase === "saving", highlight: state.highlight, key: "star",
      onChange: (event) => state.setHighlight(event.target.checked),
    }) : null,
    h(ThrowFilmActions, {
      activeDraft: view.activeDraft, clipUrl, draft, key: "actions", lightReady: camera.lightReady, offline: props.offline,
      onRetake: controls.retake, onSave: controls.save, onStart: camera.start, onStop: camera.stop, onToggleLight: camera.toggleLight,
      phase: state.phase, reviewing: view.reviewing, stored, torchOn: camera.torchOn,
    }),
    view.showDiscard ? h("button", { className: "btn danger", key: "discard", onClick: controls.discard, type: "button" }, "Discard") : null,
  ];
}

function ThrowFilmSheet(props) {
  const landscape = usePhoneLandscape();
  const state = useThrowFilmSheetState(props);
  const playerEditedRef = React.useRef(false);
  const closingRef = React.useRef(false);
  const playRef = React.useRef(null);
  const metadata = clipMetadata(state.player, props.hole, props.putting, props.par, state.highlight);
  const metadataRef = React.useRef(metadata);
  React.useLayoutEffect(() => { metadataRef.current = metadata; }, [metadata]);
  const { clipUrl, draft, setDraft, stored, setStored, onRecorded } = useThrowFilmDraftState(props, metadataRef, closingRef, state.setPhase, state.setError);
  const camera = useThrowCamera({ putting: props.putting, onClose: props.onClose, setPhase: state.setPhase, setError: state.setError, setSeconds: state.setSeconds, onRecorded });
  const controls = useThrowFilmControls({
    props, rows: props.rows, camera, phase: state.phase, draft, stored, highlight: state.highlight, metadataRef, playerEditedRef,
    setDraft, setStored, setPlayerKey: state.setPlayerKey, setHighlight: state.setHighlight, setError: state.setError, setPhase: state.setPhase,
  });

  function requestClose() {
    if (state.phase === "persisting" || state.phase === "saving") return;
    if (state.phase === "recording") { closingRef.current = true; camera.stop(); return; }
    if (draft && !stored) { state.setError("Download a copy or discard this recording before closing."); return; }
    props.onClose();
  }
  const dialog = useAccessibleDialog({
    open: true, onClose: requestClose, labelledBy: "throw-film-title", label: props.putting ? "Film a putt" : "Film a throw",
  });

  return createPortal(h("dialog", {
    "aria-label": props.putting ? "Film a putt" : "Film a throw",
    "aria-labelledby": "throw-film-title",
    "aria-modal": dialog.isolated ? "true" : undefined,
    className: "sheet throw-film-sheet " + (landscape ? "is-landscape" : "is-portrait"),
    "data-a11y-dialog": "true",
    ref: dialog.panelRef,
    tabIndex: -1,
  }, h(ThrowFilmDialogContent, { props, state, draft, stored, clipUrl, camera, playRef, playerEditedRef, requestClose, controls })), document.body);
}
