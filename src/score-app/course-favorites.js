import React from "react";
import { resolveApiBase } from "../shared/api-base.js";
import { readMemberToken } from "../shared/member-session.js";
import { decodeJwtPayload, SCORE_AUTH_EVENT } from "../shared/player-theme-session.js";
import { readOpenPlayToken } from "./open-play-session.js";

function deviceStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

export function favoriteOwner(memberToken, openToken) {
  const memberId = decodeJwtPayload(memberToken)?.sub;
  if (typeof memberId === "string" && memberId) return "member:" + memberId;
  const openId = decodeJwtPayload(openToken)?.sub;
  return typeof openId === "string" && openId.startsWith("op_") ? "open:" + openId : null;
}

function ids(value) {
  return new Set((Array.isArray(value) ? value : []).map(String).filter((id) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))));
}

function cacheKey(owner) {
  return "gvdg.course-favorites.v1:" + encodeURIComponent(owner);
}

export function readFavoriteCache(owner, storage = deviceStorage()) {
  if (!owner || !storage) return new Set();
  try { return ids(JSON.parse(storage.getItem(cacheKey(owner)) || "[]")); } catch { return new Set(); }
}

export function writeFavoriteCache(owner, favoriteIds, storage = deviceStorage()) {
  if (!owner || !storage) return false;
  try {
    storage.setItem(cacheKey(owner), JSON.stringify([...favoriteIds]));
    return true;
  } catch { return false; }
}

function favoriteIdentity() {
  let member = null;
  let open = null;
  try { member = readMemberToken(); } catch { /* storage unavailable */ }
  try { open = readOpenPlayToken(); } catch { /* storage unavailable */ }
  return { token: member, owner: favoriteOwner(member, open) };
}

async function favoriteRequest(token, signal, courseId = "", method = "GET") {
  const base = resolveApiBase({ datasetKeys: ["apiBase"] });
  const suffix = courseId ? "/" + encodeURIComponent(courseId) : "";
  const response = await fetch(base + "/me/course-favorites" + suffix, {
    method, signal, cache: "no-store", headers: { Accept: "application/json", Authorization: "Bearer " + token },
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

const EMPTY_FAVORITE_IDS = new Set();
const favoritesStore = {
  token: null,
  owner: null,
  ids: EMPTY_FAVORITE_IDS,
  loading: false,
  error: "",
  busy: "",
  snapshot: { token: null, owner: null, ids: EMPTY_FAVORITE_IDS, loading: false, error: "", busy: "" },
  listeners: new Set(),
  refreshController: null,
  toggleController: null,
  eventsInstalled: false,
};

function emitFavorites() {
  favoritesStore.snapshot = {
    token: favoritesStore.token,
    owner: favoritesStore.owner,
    ids: favoritesStore.ids,
    loading: favoritesStore.loading,
    error: favoritesStore.error,
    busy: favoritesStore.busy,
  };
  favoritesStore.listeners.forEach((listener) => listener());
}

function syncFavoritesIdentity() {
  favoritesStore.refreshController?.abort();
  favoritesStore.refreshController = null;
  favoritesStore.toggleController?.abort();
  favoritesStore.toggleController = null;
  const { token, owner } = favoriteIdentity();
  favoritesStore.token = token;
  favoritesStore.owner = owner;
  favoritesStore.busy = "";
  favoritesStore.ids = readFavoriteCache(owner);
  favoritesStore.loading = Boolean(owner && token);
  favoritesStore.error = "";
  emitFavorites();
  if (!owner || !token) return;
  const controller = new AbortController();
  favoritesStore.refreshController = controller;
  favoriteRequest(token, controller.signal).then((response) => {
    if (controller.signal.aborted || favoritesStore.owner !== owner || favoritesStore.token !== token) return;
    const favorites = ids(response.courseIds);
    writeFavoriteCache(owner, favorites);
    favoritesStore.ids = favorites;
    favoritesStore.loading = false;
    favoritesStore.error = "";
    emitFavorites();
  }).catch(() => {
    if (controller.signal.aborted || favoritesStore.owner !== owner || favoritesStore.token !== token) return;
    favoritesStore.ids = readFavoriteCache(owner);
    favoritesStore.loading = false;
    favoritesStore.error = "Could not refresh account favorites.";
    emitFavorites();
  }).finally(() => {
    if (favoritesStore.refreshController === controller) favoritesStore.refreshController = null;
  });
}

function ensureFavoritesEvents() {
  if (favoritesStore.eventsInstalled || typeof window === "undefined") return;
  favoritesStore.eventsInstalled = true;
  window.addEventListener("storage", syncFavoritesIdentity);
  window.addEventListener(SCORE_AUTH_EVENT, syncFavoritesIdentity);
  window.addEventListener("online", syncFavoritesIdentity);
}

function subscribeFavorites(listener) {
  ensureFavoritesEvents();
  const first = favoritesStore.listeners.size === 0;
  favoritesStore.listeners.add(listener);
  if (first) syncFavoritesIdentity();
  return () => {
    favoritesStore.listeners.delete(listener);
    if (!favoritesStore.listeners.size) {
      favoritesStore.refreshController?.abort();
      favoritesStore.refreshController = null;
      favoritesStore.toggleController?.abort();
      favoritesStore.toggleController = null;
    }
  };
}

const SERVER_FAVORITES_SNAPSHOT = favoritesStore.snapshot;

async function toggleFavoriteCourse(courseId) {
  const { owner, token, loading, ids: currentIds } = favoritesStore;
  const id = String(courseId);
  if (!owner || favoritesStore.toggleController || loading || !ids([id]).size) return;
  const favorite = !currentIds.has(id);
  const next = new Set(currentIds);
  if (favorite) next.add(id);
  else next.delete(id);
  if (!token) {
    if (!writeFavoriteCache(owner, next)) {
      favoritesStore.loading = false;
      favoritesStore.error = "Could not save favorites on this device.";
      emitFavorites();
      return;
    }
    favoritesStore.ids = next;
    favoritesStore.loading = false;
    favoritesStore.error = "";
    emitFavorites();
    return;
  }
  const controller = new AbortController();
  favoritesStore.toggleController = controller;
  favoritesStore.busy = id;
  emitFavorites();
  try {
    await favoriteRequest(token, controller.signal, id, favorite ? "PUT" : "DELETE");
    if (controller.signal.aborted) return;
    writeFavoriteCache(owner, next);
    favoritesStore.ids = next;
    favoritesStore.loading = false;
    favoritesStore.error = "";
  } catch {
    if (!controller.signal.aborted) {
      favoritesStore.ids = currentIds;
      favoritesStore.loading = false;
      favoritesStore.error = "Could not change account favorites. Try again when connected.";
    }
  } finally {
    if (favoritesStore.toggleController === controller) {
      favoritesStore.toggleController = null;
      favoritesStore.busy = "";
      emitFavorites();
    }
  }
}

export function useCourseFavorites() {
  const state = React.useSyncExternalStore(
    subscribeFavorites,
    () => favoritesStore.snapshot,
    () => SERVER_FAVORITES_SNAPSHOT,
  );
  return {
    available: Boolean(state.owner),
    favorites: state.ids,
    toggle: toggleFavoriteCourse,
    busy: state.busy,
    loading: state.loading,
    error: state.error,
  };
}
