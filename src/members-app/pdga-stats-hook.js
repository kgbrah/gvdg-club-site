import React from "react";

import { TOKEN_KEY, requestJson, storageGet } from "./api.js";

const HTML_ENTITY_MAP = {
  amp: "&",
  apos: "'",
  quot: '"',
  "#039": "'",
};

// Shared per-PDGA-number subscribers so refreshing or linking an event updates Home and Stats together.
const pdgaStatsListeners = new Map();

function notifyPdgaStatsChanged(pdgaNo, updater) {
  const listeners = pdgaStatsListeners.get(String(pdgaNo || ""));
  if (!listeners) return;
  for (const listener of listeners) listener(updater);
}

export function pdgaEventTitle(value) {
  return String(value || "").replace(/&(#\d+|#x[\da-fA-F]+|amp|apos|quot|#039);/g, (match, entity) => {
    if (HTML_ENTITY_MAP[entity]) return HTML_ENTITY_MAP[entity];
    if (entity[0] === "#") {
      const code = entity[1].toLowerCase() === "x"
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return match;
  }).trim();
}

export function hasPdgaPayload(stats) {
  return Boolean(
    stats
    && (stats.official_rating != null
      || (Array.isArray(stats.annual_stats) && stats.annual_stats.length)
      || (Array.isArray(stats.events) && stats.events.length)
      || (Array.isArray(stats.play_rounds) && stats.play_rounds.length)),
  );
}

/** Policy A hook: loads once from temporary D1 cache on mount and exposes explicit on-demand refresh/reload. */
export function usePdgaStats(pdgaNo) {
  const [state, setState] = React.useState({
    status: pdgaNo ? "loading" : "empty",
    stats: null,
    refreshing: false,
    refreshMessage: "",
  });
  const activeControllerRef = React.useRef(null);

  React.useEffect(() => {
    if (!pdgaNo) {
      setState({ status: "empty", stats: null, refreshing: false, refreshMessage: "" });
      return undefined;
    }

    const key = String(pdgaNo);
    let listeners = pdgaStatsListeners.get(key);
    if (!listeners) {
      listeners = new Set();
      pdgaStatsListeners.set(key, listeners);
    }
    const syncListener = (nextState) => {
      setState(nextState);
    };
    listeners.add(syncListener);

    const controller = new AbortController();
    activeControllerRef.current = controller;
    setState({ status: "loading", stats: null, refreshing: false, refreshMessage: "" });

    void requestJson(`/pdga-stats?pdga=${encodeURIComponent(key)}`, { signal: controller.signal })
      .then((stats) => {
        if (controller.signal.aborted) return;
        setState(hasPdgaPayload(stats)
          ? { status: "ready", stats, refreshing: false, refreshMessage: "" }
          : { status: "missing", stats: null, refreshing: false, refreshMessage: "" });
      })
      .catch((error) => {
        if (error.name !== "AbortError") {
          setState({ status: "error", stats: null, refreshing: false, refreshMessage: "" });
        }
      });

    return () => {
      controller.abort();
      listeners.delete(syncListener);
      if (!listeners.size) pdgaStatsListeners.delete(key);
    };
  }, [pdgaNo]);

  const fetchLatest = React.useCallback(async (fresh = false) => {
    if (!pdgaNo) return;
    const key = String(pdgaNo);
    const token = fresh ? storageGet(TOKEN_KEY) : null;
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    setState((current) => ({ ...current, refreshing: true, refreshMessage: "" }));
    try {
      const qs = `/pdga-stats?pdga=${encodeURIComponent(key)}${fresh ? "&fresh=1" : ""}`;
      const stats = await requestJson(qs, { signal: controller.signal, ...(token ? { token } : {}) });
      if (controller.signal.aborted) return;
      const next = hasPdgaPayload(stats)
        ? { status: "ready", stats, refreshing: false, refreshMessage: fresh ? "Updated from PDGA." : "" }
        : { status: "missing", stats: null, refreshing: false, refreshMessage: "" };
      notifyPdgaStatsChanged(key, () => next);
    } catch (error) {
      if (error.name === "AbortError") return;
      const msg = error?.status === 429
        ? "Refreshed recently — try again in a few minutes."
        : "Could not refresh from PDGA right now.";
      setState((current) => ({ ...current, refreshing: false, refreshMessage: msg }));
    }
  }, [pdgaNo]);

  const refresh = React.useCallback(() => fetchLatest(true), [fetchLatest]);
  const reload = React.useCallback(() => fetchLatest(false), [fetchLatest]);

  return { ...state, refresh, reload };
}
