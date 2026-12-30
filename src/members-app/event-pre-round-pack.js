import React from "react";

import { coursePackKey, coursePackStore } from "../shared/course-packs.js";
import {
  PACK_ERRORS,
  computePreRoundReadiness,
  readMapPackMeta,
  resolveEventPackTarget,
  warmPreRoundPack,
} from "../shared/pre-round-pack-core.js";
import { requestJson } from "./api.js";

const h = React.createElement;

export function EventPreRoundPack({ event }) {
  const target = resolveEventPackTarget(event);
  if (!target) return null;
  return h(EventPreRoundPackInner, {
    key: coursePackKey(target.courseId, target.layoutId),
    target,
  });
}

function EventPreRoundPackInner({ target }) {
  const key = coursePackKey(target.courseId, target.layoutId);
  const [pack, setPack] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState("");
  const [note, setNote] = React.useState("");
  const [metaTick, bumpMeta] = React.useReducer((value) => value + 1, 0);
  const abortRef = React.useRef(null);

  React.useEffect(() => {
    let active = true;
    coursePackStore.get(key)
      .then((saved) => {
        if (active && saved) setPack(saved);
      })
      .catch(() => {});
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, [key]);

  const packSavedAt = pack?.savedAt ?? "";
  const mapMeta = React.useMemo(() => {
    void metaTick;
    void packSavedAt;
    return readMapPackMeta(key);
  }, [key, metaTick, packSavedAt]);
  const readiness = computePreRoundReadiness({ pack, layout: pack?.layout || null, mapMeta });

  async function runWarm() {
    if (busy) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setProgress("Loading course layout...");
    setNote("");
    try {
      const data = await requestJson(`/courses/${encodeURIComponent(target.courseId)}/layouts`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const layouts = Array.isArray(data?.layouts) ? data.layouts : [];
      const layout = layouts.find((item) => Number(item?.id) === target.layoutId) || null;
      if (!layout) {
        setNote(PACK_ERRORS["invalid-layout"]);
        return;
      }
      setProgress("Saving layout...");
      const result = await warmPreRoundPack({
        course: { id: target.courseId, name: target.courseName, location: target.location },
        layout,
        signal: controller.signal,
        onProgress: ({ done, total }) => {
          setProgress(`Caching map tiles (${done}/${total})...`);
        },
      });
      if (controller.signal.aborted) return;
      if (!result.ok) {
        setNote(PACK_ERRORS[result.error] || "Could not save this offline pack.");
        return;
      }
      setPack(result.pack);
      bumpMeta();
      if (result.offlineMapsSkipped) {
        setNote("Layout saved. Connect to cache satellite map tiles.");
      } else if (result.failedTiles > 0) {
        setNote(`Layout saved. Cached ${result.cachedTiles}/${result.totalTiles} map tiles.`);
      } else if (result.cachedTiles > 0) {
        setNote(`Offline ready: layout and ${result.cachedTiles} map tiles saved.`);
      } else {
        setNote("Layout saved on this phone for offline scoring.");
      }
    } catch {
      if (!controller.signal.aborted) {
        setNote("Could not save this offline pack right now.");
      }
    } finally {
      if (!controller.signal.aborted) setProgress("");
      setBusy(false);
    }
  }

  const copy = progress || note || (
    readiness.state === "not-saved"
      ? `Save ${target.courseName} (${target.layoutName}) & map tiles before heading out.`
      : readiness.detail
  );
  const actionLabel = busy
    ? "Saving..."
    : readiness.state === "ready"
      ? "Refresh offline pack"
      : readiness.state === "layout-only"
        ? "Cache maps"
        : "Save course & maps";

  return h("section", {
    className: "event-pre-round-pack",
    "aria-label": "Offline pack",
    "data-event-pre-round-pack": readiness.state,
  }, [
    h("div", { className: "event-pre-round-head", key: "head" }, [
      h("span", { className: "event-pre-round-label", key: "label" }, "Offline pack"),
      h("span", { className: "event-pre-round-badge is-" + readiness.state, key: "badge" }, readiness.badge),
    ]),
    h("p", {
      className: "event-pre-round-copy",
      key: "copy",
      role: busy || note ? "status" : undefined,
    }, copy),
    h("button", {
      className: "dashboard-action event-pre-round-btn",
      "data-event-pre-round-btn": "true",
      disabled: busy,
      key: "action",
      onClick: () => { void runWarm(); },
      type: "button",
    }, actionLabel),
  ]);
}
