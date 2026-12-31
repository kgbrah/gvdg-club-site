import React from "react";

// Ref-counted external store for authenticated image blobs (candidate tee signs).
// Object URLs are created once per (url, token) key and revoked when the last
// subscriber unmounts.
const imageStore = new Map();

function imageKey(url, token) {
  return url ? `${url}\n${token || ""}` : "";
}

function getOrCreate(key, url, token) {
  let entry = imageStore.get(key);
  if (!entry) {
    entry = {
      key,
      url,
      token: token || "",
      src: "",
      inflight: null,
      listeners: new Set(),
    };
    imageStore.set(key, entry);
  }
  return entry;
}

function fetchEntry(entry) {
  if (entry.inflight || entry.src || typeof globalThis.fetch !== "function") return;
  const controller = new AbortController();
  entry.controller = controller;
  entry.inflight = fetch(entry.url, {
    headers: entry.token ? { Authorization: `Bearer ${entry.token}` } : {},
    signal: controller.signal,
  })
    .then((response) => (response.ok ? response.blob() : null))
    .then((blob) => {
      if (!blob) return;
      const objectUrl = URL.createObjectURL(blob);
      if (controller.signal.aborted || !entry.listeners.size) {
        try { URL.revokeObjectURL(objectUrl); } catch {}
        return;
      }
      entry.src = objectUrl;
      entry.listeners.forEach((listener) => listener());
    })
    .catch(() => {})
    .finally(() => {
      entry.inflight = null;
      entry.controller = null;
    });
}

function releaseEntry(entry) {
  if (entry.listeners.size > 0) return;
  entry.controller?.abort();
  if (entry.src) {
    try { URL.revokeObjectURL(entry.src); } catch {}
    entry.src = "";
  }
  imageStore.delete(entry.key);
}

export function useAuthBlobImage(url, token = "", { direct = false } = {}) {
  const key = !direct && url ? imageKey(url, token) : "";
  const subscribe = React.useCallback((listener) => {
    if (!key) return () => {};
    const entry = getOrCreate(key, url, token);
    entry.listeners.add(listener);
    fetchEntry(entry);
    return () => {
      entry.listeners.delete(listener);
      releaseEntry(entry);
    };
  }, [key, url, token]);
  const getSnapshot = React.useCallback(() => {
    if (direct) return url || "";
    if (!key) return "";
    return imageStore.get(key)?.src || "";
  }, [direct, key, url]);
  return React.useSyncExternalStore(subscribe, getSnapshot, () => (direct ? url || "" : ""));
}
