import React from "react";

import { coursePackKey } from "../shared/course-packs.js";
import {
  PACK_ERRORS,
  collectLayoutSatelliteUrls,
  computePreRoundReadiness,
  readMapPackMeta,
  removeMapPackMeta,
  resolveEventPackTarget,
  warmPreRoundPack,
  writeMapPackMeta,
} from "../shared/pre-round-pack-core.js";

export {
  collectLayoutSatelliteUrls,
  computePreRoundReadiness,
  readMapPackMeta,
  removeMapPackMeta,
  resolveEventPackTarget,
  warmPreRoundPack,
  writeMapPackMeta,
};

const h = React.createElement;

export function PreRoundPackCard({ course, layout, pack, online = true, onSaved }) {
  const [busy, setBusy] = React.useState(false);
  const [progressText, setProgressText] = React.useState("");
  const [statusNote, setStatusNote] = React.useState("");
  const [metaTick, bumpMeta] = React.useReducer((value) => value + 1, 0);
  const abortRef = React.useRef(null);

  React.useEffect(() => () => {
    abortRef.current?.abort();
  }, []);

  const key = coursePackKey(course?.id, layout?.id);
  const packSavedAt = pack?.savedAt ?? "";
  const mapMeta = React.useMemo(() => {
    void metaTick;
    void packSavedAt;
    return readMapPackMeta(key);
  }, [key, metaTick, packSavedAt]);
  const readiness = computePreRoundReadiness({ pack, layout, mapMeta });

  async function runWarm() {
    if (busy || !readiness.canSave) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setProgressText("Saving layout...");
    setStatusNote("");
    try {
      const result = await warmPreRoundPack({
        course,
        layout,
        signal: controller.signal,
        onProgress: ({ done, total }) => {
          setProgressText(`Caching map tiles (${done}/${total})...`);
        },
      });
      if (controller.signal.aborted) return;
      if (!result.ok) {
        setStatusNote(PACK_ERRORS[result.error] || "Could not save this offline pack.");
        return;
      }
      bumpMeta();
      await onSaved?.();
      if (result.offlineMapsSkipped) {
        setStatusNote("Layout saved. Connect to cache satellite map tiles.");
      } else if (result.failedTiles > 0) {
        setStatusNote(`Layout saved. Cached ${result.cachedTiles}/${result.totalTiles} map tiles.`);
      } else if (result.cachedTiles > 0) {
        setStatusNote(`Offline ready: layout and ${result.cachedTiles} map tiles saved.`);
      } else {
        setStatusNote("Layout saved on this phone for offline scoring.");
      }
    } catch {
      if (!controller.signal.aborted) {
        setStatusNote("Could not save this offline pack.");
      }
    } finally {
      if (!controller.signal.aborted) setProgressText("");
      setBusy(false);
    }
  }

  const copy = progressText || statusNote || readiness.detail;
  const offlineHint = !online && readiness.state === "layout-only"
    ? " Reconnect briefly to finish caching satellite tiles."
    : "";

  return h("section", {
    className: "card stack pre-round-pack",
    "aria-label": "Offline readiness",
    "data-pre-round-pack": readiness.state,
  }, [
    h("div", { className: "pre-round-pack-head", key: "head" }, [
      h("span", { className: "lbl", key: "label" }, "Offline readiness"),
      h("span", { className: "pre-round-pack-badge is-" + readiness.state, key: "badge" }, readiness.badge),
    ]),
    h("p", {
      className: "muted",
      key: "copy",
      role: busy || statusNote ? "status" : undefined,
    }, copy + offlineHint),
    h("button", {
      className: "btn secondary",
      "data-pre-round-pack-btn": "true",
      disabled: busy || !readiness.canSave,
      key: "action",
      onClick: () => { void runWarm(); },
      type: "button",
    }, busy ? "Saving offline pack..." : readiness.actionLabel),
  ]);
}
