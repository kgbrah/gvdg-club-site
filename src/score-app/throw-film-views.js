import React from "react";
import { X } from "lucide-react";

import {
  MAX_SECONDS,
  appleVideoAttrs,
  applySaveableCameraMode,
  frameOrientation,
  makeRecorder,
  markClipFrame,
  openCamera,
  phoneIsLandscape,
  recorderMime,
  setTrackTorch,
  throwVideoBitrate,
  trackSupportsTorch,
} from "./throw-film-media.js";

const h = React.createElement;

function icon(Icon) {
  return h(Icon, { "aria-hidden": "true", focusable: "false", size: 16, strokeWidth: 2.4 });
}

export function clipDraftStatus(draft) {
  if (draft.state === "draft") return "Draft saved on this phone";
  if (draft.state === "pending") return "Saved on this phone, upload pending";
  if (draft.state === "auth") return "Sign in to this card to upload";
  if (draft.error === "clip_limit") return "This round already has enough clips";
  if (draft.error === "clip_too_large") return "This clip is too large to upload";
  if (draft.error === "round_not_live" || draft.error === "recovery_scope_changed") return "This clip’s original card is unavailable";
  return "Upload needs attention";
}

export function useThrowCamera({ putting, onClose, onRecorded, setPhase, setError, setSeconds }) {
  const liveRef = React.useRef(null);
  const streamRef = React.useRef(null);
  const recorderRef = React.useRef(null);
  const chunksRef = React.useRef([]);
  const timerRef = React.useRef(0);
  const dropRef = React.useRef(false);
  const torchOnRef = React.useRef(false);
  const openingRef = React.useRef(null);
  const mountedRef = React.useRef(true);
  const [torchOn, setTorchOn] = React.useState(false);
  const [lightReady, setLightReady] = React.useState(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((track) => track.stop());
    };
  }, []);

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
    const track = await applySaveableCameraMode(stream, phoneIsLandscape());
    const settings = track && typeof track.getSettings === "function" ? track.getSettings() : {};
    setLightReady(trackSupportsTorch(track));
    if (liveRef.current) {
      liveRef.current.srcObject = stream;
      liveRef.current.dataset.orientation = frameOrientation(settings.width, settings.height);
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
        setPhase((current) => (current === "idle" ? "preview" : current));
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
          onClose();
          return;
        }
        const blob = new Blob(chunksRef.current, { type: mime.split(";")[0] });
        onRecorded(blob);
      };
      recorderRef.current = recorder;
      try { recorder.start(1000); } catch { recorder.start(); }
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
      setError(denied ? "Camera permission is needed to film the " + (putting ? "putt" : "throw") + "." : "The camera didn't open. Try again.");
    }
  }

  function stop() {
    window.clearInterval(timerRef.current);
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") recorder.stop();
    else stopStream();
  }

  function dropActiveRecording() {
    dropRef.current = true;
    window.clearInterval(timerRef.current);
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") {
      recorder.stop();
      return true;
    }
    return false;
  }

  return { liveRef, torchOn, lightReady, stopStream, toggleLight, start, stop, dropActiveRecording };
}

export function ThrowFilmHeader({ placeLabel, hole, onClose }) {
  return h("div", { className: "throw-film-head" }, [
    h("h2", { className: "section", id: "throw-film-title", key: "title" }, placeLabel || ("Hole " + hole + " throw")),
    h("button", { "aria-label": "Close", className: "iconbtn", key: "close", onClick: onClose, type: "button" }, icon(X)),
  ]);
}

export function ThrowFilmDraftsList({ drafts, putting, onReview }) {
  if (!drafts.length) return null;
  return h("ul", null, drafts.map((record) => h("li", { key: record.id }, h("button", {
    className: "btn secondary", type: "button", onClick: () => onReview(record),
  }, (putting ? "Station " : "Hole ") + record.hole + " · " + clipDraftStatus(record)))));
}

export function ThrowFilmMedia({ reviewing, clipUrl, liveRef, playRef }) {
  return reviewing
    ? h("video", appleVideoAttrs({ autoPlay: true, className: "throw-film-preview", controls: true, key: "play", onLoadedMetadata: markClipFrame, ref: playRef, src: clipUrl }))
    : h("video", appleVideoAttrs({ autoPlay: true, className: "throw-film-preview", key: "live", muted: true, ref: liveRef }));
}

export function ThrowFilmActions({
  reviewing, phase, lightReady, torchOn, activeDraft, draft, stored, offline, clipUrl,
  onToggleLight, onStop, onSave, onStart, onRetake,
}) {
  const showLight = !reviewing && (phase === "idle" || lightReady || torchOn);
  const saveLabel = phase === "saving" ? "Saving" : offline ? "Queue for upload after the round" : activeDraft?.attempt ? "Retry upload" : "Upload private clip";
  return h("div", { className: "throw-film-actions" }, [
    showLight ? h("button", {
      "aria-pressed": torchOn ? "true" : "false",
      className: "btn secondary throw-film-light" + (torchOn ? " on" : ""),
      key: "light",
      onClick: () => { void onToggleLight(); },
      type: "button",
    }, torchOn ? "Light on" : "Light") : null,
    phase === "recording"
      ? h("button", { className: "btn primary", key: "stop", onClick: onStop, type: "button" }, "Stop")
      : reviewing
        ? activeDraft?.state === "pending" ? null : h("button", {
          className: "btn primary", disabled: phase !== "review", key: "save", onClick: () => { void onSave(); }, type: "button",
        }, saveLabel)
        : h("button", { className: "btn primary", key: "start", onClick: () => { void onStart(); }, type: "button" }, "Record"),
    phase === "review" && stored ? h("button", { className: "btn secondary", key: "retake", onClick: onRetake, type: "button" }, "New clip") : null,
    phase === "review" && draft ? h("a", {
      className: "btn secondary", download: "hole-" + draft.hole + (draft.blob.type === "video/mp4" ? ".mp4" : ".webm"),
      href: clipUrl, key: "download",
    }, "Download clip") : null,
  ]);
}
