import React from "react";

import { createClipStore, drainClipDrafts } from "./clip-recovery.js";
import { CLIPS_EVENT } from "./throw-film-media.js";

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
          const rows = await refresh();
          await Promise.all(
            rows
              .filter((row) => row.state === "auth" || (row.state === "pending" && row.nextAt))
              .map((row) => clipStore.put({ ...row, state: "pending", nextAt: 0 })),
          );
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
