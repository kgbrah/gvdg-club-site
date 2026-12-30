import React from "react";

import { liveRoundCodeFromSearch } from "../shared/live-watch.js";

import { spectatorHeaders, watchKeyFromLocation } from "../shared/spectator-link.js";

import { readMemberToken } from "../shared/member-session.js";

import { readOpenPlayToken } from "./open-play-session.js";

export const MAX_SECONDS = 15;
export const MAX_CLIP_BYTES = 80_000_000;
const NATIVE_UHD_EDGE = 3840;
const HIGH_RES_WIDTH = 1920;
const HIGH_RES_HEIGHT = 1080;
export const CLIPS_EVENT = "gvdg:throw-clips";
export const CLIP_POLL_MS = 5000;

export function suggestedMoment(strokes, par) {
  if (typeof strokes !== "number" || typeof par !== "number") return null;
  if (strokes === 1) return "ace";
  if (strokes < par) return "birdie";
  return null;
}

export function clipScopeFromLocation(loc) {
  const params = new URLSearchParams((loc && loc.search) || "");
  if (watchKeyFromLocation(loc || {})) return { key: "watch-link", listPath: "/watch-round/clips" };
  const code = liveRoundCodeFromSearch(params);
  const eventId = String(params.get("event") || "").replace(/[^0-9]/g, "");
  if (code) return { key: code, listPath: "/rounds/" + code + "/live/clips" };
  if (eventId) return { key: eventId, listPath: "/events/" + eventId + "/live/clips" };
  return null;
}

function guestToken() {
  try {
    return new URLSearchParams(window.location.search).get("gt") || "";
  } catch {
    return "";
  }
}

export function authHeaders(token, guest) {
  return token ? { Authorization: "Bearer " + token } : guest ? { Authorization: "Guest " + guest } : {};
}

export function withGuest(path) {
  const token = readMemberToken() || readOpenPlayToken() || "";
  const gt = token ? "" : guestToken();
  return { path, token, guest: gt };
}

async function readJson(response) {
  try { return await response.json(); } catch { return null; }
}

export function spectatorClipRequest(listPath, spectator) {
  const key = spectator ? watchKeyFromLocation(window.location) : null;
  const endpoint = listPath + (spectator ? "?viewer=1" : "");
  const { path, token, guest } = key ? { path: endpoint, token: "" } : withGuest(endpoint);
  return { path, headers: key ? spectatorHeaders(key) : authHeaders(token, guest), identity: key || token || guest || path };
}

export function frameOrientation(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return "landscape";
  return h > w ? "portrait" : "landscape";
}

export function phoneIsLandscape(win) {
  const target = win || (typeof window !== "undefined" ? window : null);
  if (!target) return true;
  const type = target.screen && target.screen.orientation && target.screen.orientation.type;
  if (typeof type === "string" && type) return type.indexOf("landscape") === 0;
  if (typeof target.matchMedia === "function") {
    try { return target.matchMedia("(orientation: landscape)").matches; } catch { /* old webviews */ }
  }
  return !target.innerHeight || target.innerWidth >= target.innerHeight;
}

export function usePhoneLandscape() {
  const [landscape, setLandscape] = React.useState(() => phoneIsLandscape());
  React.useEffect(() => {
    const apply = () => setLandscape(phoneIsLandscape());
    apply();
    const mq = typeof window.matchMedia === "function" ? window.matchMedia("(orientation: landscape)") : null;
    if (mq && mq.addEventListener) mq.addEventListener("change", apply);
    window.addEventListener("orientationchange", apply);
    window.addEventListener("resize", apply);
    return () => {
      if (mq && mq.removeEventListener) mq.removeEventListener("change", apply);
      window.removeEventListener("orientationchange", apply);
      window.removeEventListener("resize", apply);
    };
  }, []);
  return landscape;
}

export function markClipFrame(event) {
  const video = event.currentTarget;
  if (!video) return;
  const orientation = frameOrientation(video.videoWidth, video.videoHeight);
  video.dataset.orientation = orientation;
  if (video.videoWidth && video.videoHeight) video.style.aspectRatio = video.videoWidth + " / " + video.videoHeight;
}

export function appleVideoAttrs(extra) {
  return {
    playsInline: true,
    "webkit-playsinline": "true",
    ...extra,
  };
}

function isAppleMobile() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

function captureConstraints(capabilities, landscape) {
  const caps = capabilities || {};
  const capW = Number(caps.width && caps.width.max);
  const capH = Number(caps.height && caps.height.max);
  // Phones offer a 3840-wide sensor. Fifteen seconds of that often exceeds the 100 MB
  // request cap, so the saved picture stops at 1080p. Portrait swaps the edges.
  const longEdge = Math.min(Number.isFinite(capW) && capW > 0 ? capW : NATIVE_UHD_EDGE, HIGH_RES_WIDTH);
  const shortEdge = Math.min(Number.isFinite(capH) && capH > 0 ? capH : 2160, HIGH_RES_HEIGHT);
  const width = landscape ? longEdge : Math.min(shortEdge, HIGH_RES_HEIGHT);
  const height = landscape ? Math.min(shortEdge, HIGH_RES_HEIGHT) : longEdge;
  return {
    frameRate: { ideal: 30, max: 30 },
    width: { ideal: width, max: width },
    height: { ideal: height, max: height },
  };
}

export function throwVideoBitrate(width, height) {
  const pixels = Math.min((Number(width) || HIGH_RES_WIDTH) * (Number(height) || HIGH_RES_HEIGHT), HIGH_RES_WIDTH * HIGH_RES_HEIGHT);
  const wanted = Math.round(pixels * 30 * 0.12);
  return Math.min(Math.max(wanted, 4_000_000), 8_000_000);
}

export async function applySaveableCameraMode(stream, landscape) {
  const track = stream.getVideoTracks()[0];
  if (!track || typeof track.getCapabilities !== "function") return track || null;
  // iOS rejects a hard max that is not one of its camera presets and drops the preview.
  if (isAppleMobile()) return track;
  const caps = track.getCapabilities() || {};
  try {
    await track.applyConstraints(captureConstraints(caps, landscape));
  } catch {
    /* keep whatever the camera already opened */
  }
  return track;
}

export function trackSupportsTorch(track) {
  if (!track) return false;
  if (typeof track.getCapabilities !== "function") return true;
  const caps = track.getCapabilities() || {};
  if (caps.torch === false) return false;
  if (caps.torch === true) return true;
  const facing = typeof track.getSettings === "function" ? String(track.getSettings().facingMode || "") : "";
  return facing !== "user";
}

export function torchConstraints(on) {
  // Send the light by itself. Resending picture size restarts the camera and drops the recording.
  return { advanced: [{ torch: Boolean(on) }] };
}

export async function setTrackTorch(track, on) {
  if (!track || track.readyState === "ended" || typeof track.applyConstraints !== "function") return false;
  try {
    await track.applyConstraints(torchConstraints(on));
    return track.readyState !== "ended";
  } catch {
    return false;
  }
}

export function recorderMime() {
  if (typeof MediaRecorder === "undefined") return "";
  // mp4 plays on iPhone and Android. webm does not play on iPhone.
  if (MediaRecorder.isTypeSupported("video/mp4")) return "video/mp4";
  if (MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")) return "video/webm;codecs=vp8,opus";
  if (MediaRecorder.isTypeSupported("video/webm")) return "video/webm";
  return "";
}

function cameraRequest(landscape) {
  const size = landscape
    ? { width: HIGH_RES_WIDTH, height: HIGH_RES_HEIGHT }
    : { width: HIGH_RES_HEIGHT, height: HIGH_RES_WIDTH };
  return {
    audio: true,
    video: {
      facingMode: { ideal: "environment" },
      frameRate: { ideal: 30 },
      width: { ideal: size.width },
      height: { ideal: size.height },
    },
  };
}

export async function openCamera(landscape) {
  const attempts = [
    cameraRequest(landscape),
    { audio: true, video: { facingMode: { ideal: "environment" } } },
    { audio: false, video: { facingMode: "environment" } },
  ];
  let lastError = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      lastError = error;
      if (error && error.name === "NotAllowedError") throw error;
    }
  }
  throw lastError || new Error("camera_unavailable");
}

export function makeRecorder(stream, mime, bitrate) {
  try {
    return new MediaRecorder(stream, {
      mimeType: mime,
      audioBitsPerSecond: 128000,
      videoBitsPerSecond: bitrate,
    });
  } catch {
    // iOS throws if videoBitsPerSecond is set. The mime type alone still records.
    return new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  }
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

export function filmPlaceLabel(hole, putting) {
  if (!putting) return "Hole " + (hole && hole.hole) + " throw";
  const distance = Number(hole && (hole.distance_ft != null ? hole.distance_ft : hole.distanceFt));
  if (Number.isFinite(distance) && distance > 0) return distance + " ft putt";
  return "Station " + (hole && hole.hole) + " putt";
}
