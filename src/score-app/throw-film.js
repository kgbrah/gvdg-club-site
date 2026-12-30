import React from "react";

import { createPortal } from "react-dom";

import { Video, X } from "lucide-react";

import { useAccessibleDialog } from "../shared/a11y.js";

import { createClipStore, drainClipDrafts } from "./clip-recovery.js";

import {
  CLIPS_EVENT,
  MAX_CLIP_BYTES,
  MAX_SECONDS,
  appleVideoAttrs,
  frameOrientation,
  makeRecorder,
  markClipFrame,
  openCamera,
  phoneIsLandscape,
  recorderMime,
  setTrackTorch,
  suggestedMoment,
  throwVideoBitrate,
  trackSupportsTorch,
  usePhoneLandscape,
  applySaveableCameraMode,
} from "./throw-film-media.js";

import { filmPlaceLabel } from "./throw-film-gallery.js";

export {
  clipScopeFromLocation,
  frameOrientation,
  phoneIsLandscape,
  setTrackTorch,
  suggestedMoment,
  torchConstraints,
  trackSupportsTorch,
} from "./throw-film-media.js";

export { HighlightClipList, RoundHighlights, clipsForStanding, useThrowClips } from "./throw-film-gallery.js";

const h = React.createElement;

function icon(Icon) {
  return h(Icon, { "aria-hidden": "true", focusable: "false", size: 16, strokeWidth: 2.4 });
}

const clipStore = createClipStore(globalThis.indexedDB);

export function useClipRecovery(context) {
  const scopeKey = context?.scopeKey;
  const upload = context?.upload;
  const [state, setState] = React.useState({ scopeKey: null, drafts: [], error: false });
  const helpers = React.useMemo(() => {
    if (!scopeKey || !upload) return null;
    let active = true;
    let timer;
    let running;
    let wake = false;

    async function refresh() {
      try {
        const drafts = await clipStore.list(scopeKey);
        drafts.sort((a, b) => b.createdAt - a.createdAt);
        if (active) setState({ scopeKey, drafts, error: false });
        return drafts;
      } catch {
        if (active) setState((previous) => ({
          scopeKey, drafts: previous.scopeKey === scopeKey ? previous.drafts : [], error: true,
        }));
        return [];
      }
    }
    function schedule(at) {
      if (active && at) timer = setTimeout(() => {
        timer = null;
        void sync();
      }, Math.max(100, at - Date.now()));
    }
    async function sync(reconnect = false) {
      if (!active || !navigator.onLine) return;
      if (reconnect) wake = true;
      if (running) return running;
      clearTimeout(timer);
      timer = null;
      const perform = async () => {
        if (!active) return;
        if (wake) {
          wake = false;
          for (const row of await refresh()) {
            if (row.state === "auth" || (row.state === "pending" && row.nextAt)) {
              await clipStore.put({ ...row, state: "pending", nextAt: 0 });
            }
          }
        }
        const next = await drainClipDrafts(clipStore, scopeKey, upload, {
          active: () => active,
          online: () => navigator.onLine,
          onResult(_row, status) {
            if (status === "saved") window.dispatchEvent(new CustomEvent(CLIPS_EVENT));
            void refresh();
          },
        });
        schedule(next);
      };
      running = (async () => {
        try {
          if (navigator.locks && navigator.locks.request) {
            await navigator.locks.request("gvdg:clips:" + scopeKey, { ifAvailable: true }, (lock) => {
              if (lock) return perform();
              schedule(Date.now() + 1000);
            });
          } else await perform();
        } catch {
          if (active) setState((previous) => ({
            scopeKey, drafts: previous.scopeKey === scopeKey ? previous.drafts : [], error: true,
          }));
          schedule(Date.now() + 5000);
        }
      })();
      try { await running; }
      finally {
        running = null;
        if (wake && !timer) void sync();
      }
    }
    return {
      start() {
        active = true;
        void refresh();
        void sync(true);
      },
      stop() {
        active = false;
        clearTimeout(timer);
        timer = null;
      },
      sync,
      async put(record) {
        await clipStore.put({ ...record, scopeKey });
        void refresh();
        if (record.state === "pending") void sync();
      },
      async remove(id) {
        await clipStore.remove(id);
        void refresh();
      },
    };
  }, [scopeKey, upload]);

  React.useEffect(() => {
    if (!helpers) return undefined;
    helpers.start();
    const online = () => { void helpers.sync(true); };
    const visible = () => { if (!document.hidden) void helpers.sync(); };
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visible);
    return () => {
      helpers.stop();
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [helpers]);

  if (!helpers) return null;
  return {
    ...helpers,
    scopeKey,
    drafts: state.scopeKey === scopeKey ? state.drafts : [],
    storageError: state.scopeKey === scopeKey && state.error,
  };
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

function clipDraftStatus(draft) {
  if (draft.state === "draft") return "Draft saved on this phone";
  if (draft.state === "pending") return "Saved on this phone, upload pending";
  if (draft.state === "auth") return "Sign in to this card to upload";
  if (draft.error === "clip_limit") return "This round already has enough clips";
  if (draft.error === "clip_too_large") return "This clip is too large to upload";
  if (draft.error === "round_not_live" || draft.error === "recovery_scope_changed") return "This clip’s original card is unavailable";
  return "Upload needs attention";
}

function ThrowFilmSheet(props) {
  const dialog = useAccessibleDialog({
    open: true,
    onClose: requestClose,
    labelledBy: "throw-film-title",
    label: props.putting ? "Film a putt" : "Film a throw",
  });
  const rows = props.rows;
  const landscape = usePhoneLandscape();
  const [playerKey, setPlayerKey] = React.useState(() => {
    const me = rows.find((row) => row.isMe);
    return String((me || rows[0]).key);
  });
  const player = rows.find((row) => String(row.key) === playerKey) || rows[0];
  const moment = props.putting ? null : suggestedMoment(player.currentScore, props.par);
  const [highlight, setHighlight] = React.useState(Boolean(moment));
  const [phase, setPhase] = React.useState("idle");
  const [error, setError] = React.useState("");
  const [seconds, setSeconds] = React.useState(0);
  const [clipUrl, setClipUrl] = React.useState("");
  const [draft, setDraft] = React.useState(null);
  const [stored, setStored] = React.useState(false);
  const [playerEdited, setPlayerEdited] = React.useState(false);
  const closingRef = React.useRef(false);
  const metadata = clipMetadata(player, props.hole, props.putting, props.par, highlight);
  const metadataRef = React.useRef(metadata);
  React.useLayoutEffect(() => { metadataRef.current = metadata; }, [metadata]);
  const liveRef = React.useRef(null);
  const playRef = React.useRef(null);
  const streamRef = React.useRef(null);
  const recorderRef = React.useRef(null);
  const chunksRef = React.useRef([]);
  const timerRef = React.useRef(0);
  const [torchOn, setTorchOn] = React.useState(false);
  const [lightReady, setLightReady] = React.useState(true);
  const torchOnRef = React.useRef(false);
  const openingRef = React.useRef(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  React.useEffect(() => {
    if (props.putting || draft) return;
    setHighlight(Boolean(suggestedMoment(player.currentScore, props.par)));
  }, [draft, player.key, player.currentScore, props.par, props.putting]);

  React.useEffect(() => () => {
    if (clipUrl) URL.revokeObjectURL(clipUrl);
  }, [clipUrl]);
  React.useEffect(() => () => {
    window.clearInterval(timerRef.current);
    if (streamRef.current) streamRef.current.getTracks().forEach((track) => track.stop());
  }, []);

  const dropRef = React.useRef(false);

  function stopStream() {
    const stream = streamRef.current;
    streamRef.current = null;
    torchOnRef.current = false;
    setTorchOn(false);
    if (!stream) return;
    stream.getTracks().forEach((item) => item.stop());
  }

  async function attachPreview(stream) {
    streamRef.current = stream;
    const landscapeNow = phoneIsLandscape();
    const track = await applySaveableCameraMode(stream, landscapeNow);
    const settings = track && typeof track.getSettings === "function" ? track.getSettings() : {};
    setLightReady(trackSupportsTorch(track));
    if (liveRef.current) {
      liveRef.current.srcObject = stream;
      const orientation = frameOrientation(settings.width, settings.height);
      liveRef.current.dataset.orientation = orientation;
      if (settings.width && settings.height) liveRef.current.style.aspectRatio = settings.width + " / " + settings.height;
      liveRef.current.play().catch(() => {});
    }
    return { settings, track };
  }

  async function ensurePreview() {
    if (streamRef.current) return streamRef.current;
    if (openingRef.current) return openingRef.current;
    openingRef.current = (async () => {
      try {
        const stream = await openCamera(phoneIsLandscape());
        if (!mountedRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return null;
        }
        await attachPreview(stream);
        if (!mountedRef.current) {
          stopStream();
          return null;
        }
        setPhase((current) => current === "idle" ? "preview" : current);
        return stream;
      } finally {
        openingRef.current = null;
      }
    })();
    return openingRef.current;
  }

  async function toggleLight() {
    const want = !torchOnRef.current;
    torchOnRef.current = want;
    setTorchOn(want);
    setError("");
    try {
      const stream = await ensurePreview();
      const track = stream.getVideoTracks()[0];
      const lit = await setTrackTorch(track, want);
      if (want && !lit) {
        torchOnRef.current = false;
        setTorchOn(false);
        setLightReady(trackSupportsTorch(track));
        setError("This phone won't turn the light on from the browser.");
      }
    } catch (error) {
      torchOnRef.current = false;
      setTorchOn(false);
      const denied = error && (error.name === "NotAllowedError" || error.name === "PermissionDeniedError");
      setError(denied ? "Camera permission is needed to use the light." : "The camera didn't open. Try again.");
    }
  }

  async function start() {
    setError("");
    const mime = recorderMime();
    if (!mime || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError("This phone can't record video in the browser.");
      return;
    }
    try {
      const stream = await ensurePreview();
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === "ended") {
        stopStream();
        setPhase("idle");
        setError("The light reset the camera. Tap Record again.");
        return;
      }
      const settings = track.getSettings ? track.getSettings() : {};
      chunksRef.current = [];
      const recorder = makeRecorder(stream, mime, throwVideoBitrate(settings.width, settings.height));
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stopStream();
        if (dropRef.current) {
          dropRef.current = false;
          chunksRef.current = [];
          props.onClose();
          return;
        }
        const next = new Blob(chunksRef.current, { type: mime.split(";")[0] });
        if (!next.size) {
          setError("The recording was empty. Try again.");
          setPhase("idle");
          return;
        }
        const draft = {
          ...metadataRef.current, blob: next, id: crypto.randomUUID(), createdAt: Date.now(),
          state: "draft", attempt: 0, nextAt: 0,
        };
        setDraft(draft);
        setStored(false);
        setClipUrl(URL.createObjectURL(next));
        setPhase("persisting");
        void props.recovery.put(draft).then(() => {
          setStored(true);
          setPhase("review");
          if (closingRef.current) props.onClose();
        }).catch(() => {
          closingRef.current = false;
          setError("This phone couldn’t store the draft. Keep this window open and download a copy.");
          setPhase("review");
        });
      };
      recorderRef.current = recorder;
      try {
        recorder.start(1000);
      } catch {
        recorder.start();
      }
      setSeconds(0);
      setPhase("recording");
      const started = Date.now();
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - started) / 1000);
        setSeconds(elapsed);
        if (elapsed >= MAX_SECONDS && recorder.state === "recording") recorder.stop();
      }, 250);
    } catch (error) {
      const denied = error && (error.name === "NotAllowedError" || error.name === "PermissionDeniedError");
      setError(denied ? "Camera permission is needed to film the " + (props.putting ? "putt" : "throw") + "." : "The camera didn't open. Try again.");
    }
  }

  function requestClose() {
    if (phase === "persisting" || phase === "saving") return;
    if (phase === "recording") {
      closingRef.current = true;
      stop();
      return;
    }
    if (draft && !stored) {
      setError("Download a copy or discard this recording before closing.");
      return;
    }
    props.onClose();
  }

  async function discard() {
    if (phase === "saving" || phase === "persisting" || draft?.state === "pending") return;
    dropRef.current = true;
    window.clearInterval(timerRef.current);
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") {
      recorder.stop();
      return;
    }
    try {
      if (stored && draft) await props.recovery.remove(draft.id);
      stopStream();
      props.onClose();
    } catch {
      setError("Couldn’t delete the clip from this phone.");
    }
  }

  function stop() {
    window.clearInterval(timerRef.current);
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") recorder.stop();
    else stopStream();
  }

  function review(record) {
    stopStream();
    setDraft(record);
    setStored(true);
    setPlayerEdited(false);
    const original = rows.find((row) => clipMetadata(row, record.hole, props.putting, props.par, false).playerIndex === record.playerIndex);
    if (original) setPlayerKey(String(original.key));
    setHighlight(record.highlight);
    setClipUrl(URL.createObjectURL(record.blob));
    setError("");
    setPhase("review");
  }

  function retake() {
    setDraft(null);
    setStored(false);
    setClipUrl("");
    setError("");
    setPhase("idle");
  }

  async function save() {
    if (!draft || phase !== "review" || draft.state === "pending") return;
    if (draft.blob.size > MAX_CLIP_BYTES) {
      setError("That clip is too big to upload. You can download a copy.");
      return;
    }
    setPhase("saving");
    setError("");
    const metadata = draft.attempt || draft.hole !== props.hole ? {}
      : playerEdited ? metadataRef.current : { highlight, moment: draft.moment || (highlight ? "manual" : "") };
    try {
      await props.recovery.put({ ...draft, ...metadata, state: "pending", nextAt: 0, error: null });
      props.onClose();
    } catch {
      setError("This phone couldn’t save the upload. Try again or download a copy.");
      setPhase("review");
    }
  }

  const draftOnPhone = props.recovery.drafts.find((row) => row.id === draft?.id);
  const reviewing = phase === "review" || phase === "saving" || phase === "persisting";
  const canEdit = !draft || (draft.state === "draft" && draft.hole === props.hole);
  const activeDraft = draftOnPhone || draft;
  const title = props.putting
    ? "Film the putt. Star it if it's a highlight."
    : moment === "ace"
    ? "That's an ace. Save it as a highlight?"
    : moment === "birdie"
      ? "Birdie. Star it as a highlight?"
      : "Film the throw. Star it if it's a highlight.";

  return createPortal(h("div", {
    className: "overlay",
    "data-a11y-overlay": "true",
    ref: dialog.overlayRef,
    role: "presentation",
  }, h("div", {
    "aria-label": props.putting ? "Film a putt" : "Film a throw",
    "aria-labelledby": "throw-film-title",
    "aria-modal": dialog.isolated ? "true" : undefined,
    className: "sheet throw-film-sheet " + (landscape ? "is-landscape" : "is-portrait"),
    ref: dialog.panelRef,
    role: "dialog",
    tabIndex: -1,
  }, [
    h("div", { className: "grab", key: "grab" }),
    h("div", { className: "throw-film-head", key: "head" }, [
      h("h2", { className: "section", id: "throw-film-title", key: "title" }, props.placeLabel || ("Hole " + props.hole + " throw")),
      h("button", {
        "aria-label": "Close",
        className: "iconbtn",
        key: "close",
        onClick: requestClose,
        type: "button",
      }, icon(X)),
    ]),
    h("p", { className: "muted", key: "hint" }, reviewing && activeDraft
      ? ((props.putting ? "Station " : "Hole ") + activeDraft.hole + " · " + (activeDraft.playerName || "Card player"))
      : title),
    props.recovery.storageError ? h("p", { className: "throw-film-error", key: "storage", role: "alert" }, "This phone’s clip storage is unavailable.") : null,
    !reviewing && phase !== "recording" && props.recovery.drafts.length ? h("ul", { key: "drafts" },
      props.recovery.drafts.map((record) => h("li", { key: record.id }, h("button", {
        className: "btn secondary", type: "button", onClick: () => review(record),
      }, (props.putting ? "Station " : "Hole ") + record.hole + " · " + clipDraftStatus(record)))),
    ) : null,
    canEdit ? h("label", { className: "lbl", key: "who" }, [
      "Player",
      h("select", {
        key: "select",
        disabled: phase === "recording" || phase === "persisting" || phase === "saving",
        onChange: (event) => { setPlayerKey(event.target.value); setPlayerEdited(Boolean(draft)); },
        value: String(player.key),
      }, rows.map((row) => h("option", { key: row.key, value: String(row.key) }, row.label))),
    ]) : null,
    reviewing
      ? h("video", appleVideoAttrs({ autoPlay: true, className: "throw-film-preview", controls: true, key: "play", onLoadedMetadata: markClipFrame, ref: playRef, src: clipUrl }))
      : h("video", appleVideoAttrs({ autoPlay: true, className: "throw-film-preview", key: "live", muted: true, ref: liveRef })),
    phase === "recording" ? h("p", { className: "throw-film-timer", key: "timer" }, "Recording " + seconds + "s / " + MAX_SECONDS + "s") : null,
    error ? h("p", { className: "throw-film-error", key: "error", role: "alert" }, error) : null,
    phase === "persisting" ? h("p", { className: "muted", key: "persisting", role: "status" }, "Saving draft on this phone…")
      : activeDraft && stored ? h("p", { className: "muted", key: "draft-status", role: "status" },
        !draftOnPhone && draft.state === "pending" ? "Check Round clips for this upload." : clipDraftStatus(activeDraft)) : null,
    canEdit ? h("label", { className: "throw-film-star", key: "star" }, [
      h("input", {
        checked: highlight,
        disabled: phase === "persisting" || phase === "saving",
        key: "check",
        onChange: (event) => setHighlight(event.target.checked),
        type: "checkbox",
      }),
      "Round highlight",
    ]) : null,
    h("div", { className: "throw-film-actions", key: "actions" }, [
      !reviewing && (phase === "idle" || lightReady || torchOn)
        ? h("button", {
          "aria-pressed": torchOn ? "true" : "false",
          className: "btn secondary throw-film-light" + (torchOn ? " on" : ""),
          key: "light",
          onClick: () => { void toggleLight(); },
          type: "button",
        }, torchOn ? "Light on" : "Light")
        : null,
      phase === "recording"
        ? h("button", { className: "btn primary", key: "stop", onClick: stop, type: "button" }, "Stop")
        : reviewing
          ? activeDraft?.state === "pending" ? null : h("button", {
            className: "btn primary", disabled: phase !== "review", key: "save", onClick: () => { void save(); }, type: "button",
          }, phase === "saving" ? "Saving" : props.offline ? "Queue for upload after the round" : activeDraft?.attempt ? "Retry upload" : "Upload private clip")
          : h("button", { className: "btn primary", key: "start", onClick: () => { void start(); }, type: "button" }, "Record"),
      phase === "review" && stored ? h("button", { className: "btn secondary", key: "retake", onClick: retake, type: "button" }, "New clip") : null,
      phase === "review" && draft ? h("a", {
        className: "btn secondary", download: "hole-" + draft.hole + (draft.blob.type === "video/mp4" ? ".mp4" : ".webm"),
        href: clipUrl, key: "download",
      }, "Download clip") : null,
    ]),
    phase === "recording" || (phase === "review" && activeDraft?.state !== "pending")
      ? h("button", {
        className: "btn danger",
        key: "discard",
        onClick: discard,
        type: "button",
      }, "Discard")
      : null,

  ])), document.body);
}
