import React from "react";

import { requestJson } from "./api.js";

const listeners = new Set();
const NO_LOST_FOUND = { waiting: 0, recent: [] };
let cache = { token: "", at: 0, unread: 0, unseen: 0, blogMentions: 0, market: 0, lostFound: NO_LOST_FOUND, pending: null };

// Lost & Found rides along the same request: what waits on the member and the latest returns (for Home).
function lostFoundOf(value) {
  const recent = Array.isArray(value?.recent) ? value.recent.filter((row) => row && typeof row.disc === "string").slice(0, 3) : [];
  return { waiting: Number(value?.waiting) || 0, recent };
}

function publish(next) {
  cache = { ...next, pending: null };
  listeners.forEach((listener) => listener(cache));
}

export function announceInboxChanged() {
  window.dispatchEvent(new CustomEvent("gvdg:inbox-changed"));
}

export function refreshInbox(token, force = false) {
  if (!token) return;
  const now = Date.now();
  if (!force && cache.token === token && now - cache.at < 12000) {
    listeners.forEach((listener) => listener(cache));
    return;
  }
  if (cache.pending && cache.token === token) return;
  cache = { ...cache, token, pending: true };
  requestJson("/me/messages/summary", { token }).then((data) => {
    publish({
      token,
      at: Date.now(),
      unread: Number(data?.unread) || 0,
      unseen: Number(data?.unseen) || 0,
      blogMentions: Number(data?.blogMentions) || 0,
      market: Number(data?.market) || 0,
      lostFound: lostFoundOf(data?.lostFound),
    });
  }).catch(() => {
    cache = { ...cache, pending: null };
  });
}

let activeToken = "";
let pollTimer = null;
let listenersBound = false;
const FOCUS_COOLDOWN_MS = 15_000;

function onInboxChanged() {
  if (activeToken) refreshInbox(activeToken, true);
}

function onWindowFocus() {
  if (!activeToken || document.hidden) return;
  if (Date.now() - cache.at < FOCUS_COOLDOWN_MS && cache.token === activeToken) return;
  refreshInbox(activeToken, true);
}

function syncSharedPolling(token) {
  if (listeners.size === 0 || !token) {
    activeToken = "";
    if (pollTimer != null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (listenersBound) {
      window.removeEventListener("gvdg:inbox-changed", onInboxChanged);
      window.removeEventListener("focus", onWindowFocus);
      listenersBound = false;
    }
    return;
  }
  activeToken = token;
  if (pollTimer == null) {
    pollTimer = window.setInterval(() => {
      if (!document.hidden) {
        if (activeToken) refreshInbox(activeToken, true);
      }
    }, 45000);
  }
  if (!listenersBound) {
    window.addEventListener("gvdg:inbox-changed", onInboxChanged);
    window.addEventListener("focus", onWindowFocus);
    listenersBound = true;
  }
}

export function useInboxSummary(token) {
  const [summary, setSummary] = React.useState(() => (
    cache.token === token
      ? { unread: cache.unread, unseen: cache.unseen, blogMentions: cache.blogMentions || 0, market: cache.market, lostFound: cache.lostFound }
      : { unread: 0, unseen: 0, blogMentions: 0, market: 0, lostFound: NO_LOST_FOUND }
  ));

  React.useEffect(() => {
    if (!token) return undefined;
    let live = true;
    const apply = (next) => {
      if (live && next.token === token) setSummary({ unread: next.unread, unseen: next.unseen, blogMentions: next.blogMentions || 0, market: next.market || 0, lostFound: next.lostFound || NO_LOST_FOUND });
    };
    listeners.add(apply);
    syncSharedPolling(token);
    refreshInbox(token);
    return () => {
      live = false;
      listeners.delete(apply);
      syncSharedPolling(listeners.size ? token : "");
    };
  }, [token]);

  return {
    unread: summary.unread,
    unseen: summary.unseen,
    blogMentions: summary.blogMentions || 0,
    market: summary.market || 0,
    lostFound: summary.lostFound || NO_LOST_FOUND,
    total: summary.unread + summary.unseen,
  };
}
