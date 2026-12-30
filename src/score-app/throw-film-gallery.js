import React from "react";

import { ChevronDown, ChevronUp } from "lucide-react";

import { resolveApiBase } from "../shared/api-base.js";

import { watchKeyFromLocation } from "../shared/spectator-link.js";

import {
  CLIPS_EVENT,
  CLIP_POLL_MS,
  appleVideoAttrs,
  authHeaders,
  clipScopeFromLocation,
  markClipFrame,
  spectatorClipRequest,
  usePhoneLandscape,
  withGuest,
} from "./throw-film-media.js";

const h = React.createElement;

export function useThrowClips(options = {}) {
  const { enabled = true, refresh = true, spectator = false, generation = null } = options;
  const scope = React.useMemo(() => clipScopeFromLocation(window.location), []);
  const api = React.useMemo(() => resolveApiBase({ datasetKeys: ["apiBase"] }), []);
  const list = scope ? spectatorClipRequest(scope.listPath, spectator) : null;
  const owner = list?.identity || null;
  const [feed, setFeed] = React.useState(null);
  const [, refreshAuth] = React.useReducer((state) => state + 1, 0);

  React.useEffect(() => {
    const change = () => { refreshAuth(); };
    window.addEventListener("storage", change);
    return () => window.removeEventListener("storage", change);
  }, []);

  React.useEffect(() => {
    if (!scope || !enabled) {
      setFeed(null);
      return undefined;
    }
    const controller = new AbortController();
    let ticket = 0;
    async function load() {
      if (document.hidden) return;
      const current = ++ticket;
      const { path, headers, identity } = spectatorClipRequest(scope.listPath, spectator);
      if (identity !== owner) { refreshAuth(); return; }
      try {
        const response = await fetch(api + path, { cache: "no-store", headers, signal: controller.signal });
        const data = response.ok ? await response.json() : null;
        if (controller.signal.aborted || current !== ticket || spectatorClipRequest(scope.listPath, spectator).identity !== owner) return;
        if (Array.isArray(data?.clips)) setFeed({ owner, spectator, clips: data.clips });
        else if (response.status === 401 || response.status === 403 || response.status === 404) setFeed(null);
      } catch {
        /* Keep the last authorized list during a transient outage. */
      }
    }
    void load();
    window.addEventListener(CLIPS_EVENT, load);
    document.addEventListener("visibilitychange", load);
    let timer = null;
    if (refresh) timer = window.setInterval(load, CLIP_POLL_MS);
    return () => {
      controller.abort();
      window.removeEventListener(CLIPS_EVENT, load);
      document.removeEventListener("visibilitychange", load);
      if (timer != null) window.clearInterval(timer);
    };
  }, [api, enabled, owner, refresh, scope, spectator]);

  const clips = enabled && feed?.owner === owner && feed?.spectator === spectator ? feed.clips.filter((clip) => generation == null || clip.generation == null || clip.generation === generation) : [];
  return { api, clips, scope };
}

function momentLabel(moment) {
  if (moment === "ace") return "Ace";
  if (moment === "birdie") return "Birdie";
  return "Highlight";
}

function clipStationLabel(clip, holes, putting) {
  if (!putting) return "Hole " + clip.hole;
  const hole = (Array.isArray(holes) ? holes : []).find((row) => row && Number(row.hole) === Number(clip.hole));
  const distance = hole ? Number(hole.distance_ft != null ? hole.distance_ft : hole.distanceFt) : NaN;
  if (Number.isFinite(distance) && distance > 0) return distance + " ft";
  return "Station " + clip.hole;
}

function clipCaption(clip, holes, putting) {
  const place = clipStationLabel(clip, holes, putting);
  if (!clip.highlight) return place;
  if (putting) return "Highlight · " + place;
  return momentLabel(clip.moment) + " · " + place;
}

export function clipsForStanding(clips, standing, generation) {
  const names = new Set();
  function add(value) {
    const name = String(value || "").trim().toLowerCase().replace(/\s+\(you\)$/i, "");
    if (name) names.add(name);
  }
  add(standing && standing.name);
  add(standing && standing.label);
  const members = standing && Array.isArray(standing.members) ? standing.members : [];
  members.forEach(add);
  const playerIndexes = standing?.clipPlayerIndexes ?? standing?.playerIndexes ?? [];
  const indexes = new Set(playerIndexes.map(Number));
  return (Array.isArray(clips) ? clips : []).filter((clip) => {
    if (!clip || !clip.mediaPath) return false;
    if (clip.generation) {
      return clip.generation === generation && clip.playerIndex != null && indexes.has(Number(clip.playerIndex));
    }
    if (Array.isArray(standing?.clipPlayerIndexes)) return false;
    const name = String(clip.playerName || "").trim().toLowerCase();
    if (clip.playerIndex != null && indexes.size && !indexes.has(Number(clip.playerIndex))) return false;
    return Boolean(name) && names.has(name);
  });
}

function ClipPlayer({ api, clip, label }) {
  const [asset, setAsset] = React.useState(null);
  const [attempt, setAttempt] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const abort = React.useRef(null);
  const video = React.useRef(null);
  const playButton = React.useRef(null);
  const focusPlayer = React.useRef(false);
  const key = watchKeyFromLocation(window.location);
  const credential = withGuest(clip.mediaPath);
  const identity = credential.token || credential.guest || credential.path;
  const source = clip.requiresAuth
    ? (asset?.identity === identity ? asset.url : "")
    : api + clip.mediaPath + (key ? "?wl=" + encodeURIComponent(key) : "");
  React.useEffect(() => () => abort.current?.abort(), [identity, clip.requiresAuth]);
  React.useEffect(() => () => { if (asset) URL.revokeObjectURL(asset.url); }, [asset]);

  async function load() {
    focusPlayer.current = document.activeElement === playButton.current;
    setError("");
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const response = await fetch(api + credential.path, { cache: "no-store", headers: authHeaders(credential.token, credential.guest), signal: controller.signal });
      if (!response.ok) throw new Error("video_unavailable");
      const blob = await response.blob();
      if (!controller.signal.aborted) setAsset({ identity, url: URL.createObjectURL(blob) });
    } catch {
      if (!controller.signal.aborted) {
        setError("Couldn’t load this clip. Check your connection or access and try again.");
        window.dispatchEvent(new CustomEvent(CLIPS_EVENT));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  React.useEffect(() => {
    if (clip.requiresAuth && source && focusPlayer.current) {
      video.current?.focus();
      focusPlayer.current = false;
    }
  }, [source, clip.requiresAuth]);

  return h(React.Fragment, null,
    source ? h("video", appleVideoAttrs({
      key: attempt,
      "aria-label": label,
      controls: true,
      onError: () => setError("Couldn’t play this clip. Check your connection and access."),
      onLoadedMetadata: markClipFrame,
      preload: "metadata",
      ref: video,
      src: source,
      tabIndex: 0,
    })) : h("button", { type: "button", className: "btn secondary", ref: playButton, "aria-label": "Load " + label, disabled: busy, onClick: () => { void load(); } }, busy ? "Loading clip…" : "Load clip"),
    error ? h("p", { className: "muted", role: "status" }, error) : null,
    source && error ? h("button", { type: "button", className: "btn secondary", onClick: () => {
      setError("");
      if (clip.requiresAuth) { setAsset(null); void load(); }
      else setAttempt((value) => value + 1);
    } }, "Retry clip") : null);
}

export function HighlightClipList(props) {
  const clips = Array.isArray(props.clips) ? props.clips : [];
  if (!clips.length || !props.api) return null;
  const putting = props.putting === true;
  const holes = Array.isArray(props.holes) ? props.holes : [];
  return h("div", { className: "throw-highlights-row lb-clips" }, clips.map((clip) =>
    h("figure", { className: "throw-highlight", key: clip.id }, [
      h(ClipPlayer, { api: props.api, clip, label: clip.playerName + " · " + clipCaption(clip, holes, putting), key: "video" }),
      h("figcaption", { key: "cap" }, clipCaption(clip, holes, putting)),
    ]),
  ));
}

export function filmPlaceLabel(hole, putting) {
  if (!putting) return "Hole " + (hole && hole.hole) + " throw";
  const distance = Number(hole && (hole.distance_ft != null ? hole.distance_ft : hole.distanceFt));
  if (Number.isFinite(distance) && distance > 0) return distance + " ft putt";
  return "Station " + (hole && hole.hole) + " putt";
}

export function RoundHighlights(props) {
  return props.film ? h(ClipGallery, props) : h(ManagedClipGallery, props);
}

function ManagedClipGallery(props) {
  const film = useThrowClips({ generation: props.generation });
  return h(ClipGallery, { ...props, film, allowCardStar: props.canStar });
}

function ClipGallery(props) {
  const { api, clips } = props.film;
  const landscape = usePhoneLandscape();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(null);
  const [note, setNote] = React.useState("");
  const bodyId = React.useId();
  const rows = clips.filter((clip) => clip && clip.mediaPath);
  if (!rows.length) return null;
  const canStar = props.canStar === true;
  const putting = props.putting === true;
  const videosLabel = putting ? "Putt videos" : "Throw videos";
  const countLabel = rows.length === 1 ? "1 clip" : rows.length + " clips";
  async function update(clip, field) {
    const sharing = field === "visibility";
    const value = sharing ? (clip.visibility === "private" ? "round" : "private") : !clip.highlight;
    const { path, token, guest } = withGuest(clip.mediaPath.replace(/\/media$/, "/" + field));
    setBusy(clip.id);
    setNote("");
    try {
      const response = await fetch(api + path, {
        body: JSON.stringify({ [field]: value }),
        headers: { ...authHeaders(token, guest), "Content-Type": "application/json" },
        method: sharing ? "PUT" : "POST",
      });
      if (!response.ok) throw new Error("clip_update_failed");
      setNote(sharing ? (value === "private" ? "Clip is private." : "Clip shared with round viewers.") : (value ? "Highlight starred." : "Highlight unstarred."));
      window.dispatchEvent(new CustomEvent(CLIPS_EVENT));
    } catch {
      setNote("Couldn’t update this clip. Try again.");
    } finally {
      setBusy(null);
    }
  }
  return h("section", {
    className: "throw-highlights" + (open ? " open" : "") + (landscape ? " is-landscape" : " is-portrait"),
    "data-react-throw-highlights": open ? "open" : "collapsed",
  }, [
    h("button", {
      "aria-controls": bodyId,
      "aria-expanded": open ? "true" : "false",
      "aria-label": (open ? "Minimize " : "Expand ") + videosLabel.toLowerCase(),
      className: "throw-highlights-head",
      key: "head",
      type: "button",
      onClick: () => setOpen((value) => !value),
    }, [
      h("span", { className: "throw-highlights-copy", key: "copy" }, [
        h("span", { className: "throw-highlights-title", key: "title" }, videosLabel),
        h("span", { className: "throw-highlights-meta", key: "meta" }, countLabel + " · stays with this round"),
      ]),
      h("span", { className: "throw-highlights-toggle", key: "toggle" }, [
        h("span", { key: "label" }, open ? "Minimize" : "Expand"),
        h(open ? ChevronUp : ChevronDown, {
          "aria-hidden": "true",
          focusable: "false",
          key: "chev",
          size: 14,
          strokeWidth: 2.4,
        }),
      ]),
    ]),
    open ? h("div", { className: "throw-highlights-row", id: bodyId, key: "row" }, rows.map((clip) =>
      h("figure", { className: "throw-highlight", key: clip.id }, [
        h(ClipPlayer, { api, clip, label: clip.playerName + " · " + clipCaption(clip, props.holes, putting), key: "video" }),
        h("figcaption", { key: "cap" }, [
          clipCaption(clip, props.holes, putting),
          clip.playerName ? " · " + clip.playerName : "",
          clip.canManage ? (clip.visibility === "private" ? " · Private" : " · Round viewers") : "",
        ]),
        canStar && (clip.canManage || props.allowCardStar) ? h("button", {
          className: "throw-highlight-star",
          key: "star",
          disabled: busy !== null,
          "aria-pressed": clip.highlight,
          onClick: () => { void update(clip, "highlight"); },
          type: "button",
        }, clip.highlight ? "Unstar" : "Star highlight") : null,
        clip.canManage ? h("button", {
          className: "throw-highlight-star",
          key: "visibility",
          disabled: busy !== null,
          onClick: () => { void update(clip, "visibility"); },
          type: "button",
        }, clip.visibility === "private" ? "Share with round viewers" : "Make clip private") : null,
      ]),
    )) : null,
    note ? h("p", { className: "muted", key: "note", role: "status" }, note) : null,
  ]);
}
