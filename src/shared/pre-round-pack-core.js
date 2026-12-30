import { coursePackKey, coursePackStore } from "./course-packs.js";
import { layoutQuality, layoutRows } from "./course-quality.js";
import { HOLE_MAP_COMPACT_SIZE } from "./hole-map-model.js";
import { satelliteUrlsForRound } from "./satellite-preload.js";

const MAP_PACK_META_KEY = "gvdg_offline_map_packs_v1";
const TILE_CONCURRENCY = 4;

export const PACK_ERRORS = {
  "storage-full": "Device storage is full. Remove a saved layout or free storage, then try again.",
  "storage-unavailable": "Saved course storage is unavailable in this browser.",
  "invalid-layout": "This layout has no available hole data to save.",
  "could-not-confirm": "The browser did not confirm the change. Check your saved layouts and try again.",
};

function defaultStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readAllMapPackMeta(storage) {
  const target = defaultStorage(storage);
  if (!target || typeof target.getItem !== "function") return {};
  try {
    const raw = target.getItem(MAP_PACK_META_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function readMapPackMeta(key, storage) {
  if (!key) return null;
  const all = readAllMapPackMeta(storage);
  const entry = all[key];
  return entry && typeof entry === "object" ? entry : null;
}

export function writeMapPackMeta(key, entry, storage) {
  if (!key || !entry || typeof entry !== "object") return false;
  const target = defaultStorage(storage);
  if (!target || typeof target.setItem !== "function") return false;
  try {
    const all = readAllMapPackMeta(target);
    all[key] = entry;
    target.setItem(MAP_PACK_META_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export function removeMapPackMeta(key, storage) {
  if (!key) return false;
  const target = defaultStorage(storage);
  if (!target || typeof target.setItem !== "function") return false;
  try {
    const all = readAllMapPackMeta(target);
    if (!(key in all)) return true;
    delete all[key];
    target.setItem(MAP_PACK_META_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export function collectLayoutSatelliteUrls(layout) {
  const holes = layoutRows(layout);
  if (!holes.length) return [];
  return satelliteUrlsForRound(holes, { all: true, size: HOLE_MAP_COMPACT_SIZE });
}

export function computePreRoundReadiness({ pack, layout, mapMeta } = {}) {
  const quality = layoutQuality(layout || pack?.layout || {});
  const totalHoles = quality.holeCount || 0;
  const mappedHoles = quality.mappedCount || 0;
  const canSave = quality.holes.length > 0;

  if (!pack) {
    return {
      state: "not-saved",
      badge: "Not saved offline",
      actionLabel: "Save course & maps for offline",
      detail: "Save pars, hole schematics, and satellite map tiles before leaving cell service.",
      canSave,
    };
  }

  if (layout?.revision && pack.revision && pack.revision !== layout.revision) {
    return {
      state: "outdated",
      badge: "Update available",
      actionLabel: "Update offline pack",
      detail: "A newer layout is available. Refresh before heading out.",
      canSave,
    };
  }

  const revisionMatches = !layout?.revision || !mapMeta?.revision || mapMeta.revision === layout.revision;
  const mapsReady = Boolean(
    mappedHoles === 0
      || (mapMeta && revisionMatches && Number(mapMeta.totalTiles) > 0 && Number(mapMeta.cachedTiles) >= Number(mapMeta.totalTiles)),
  );

  if (mapsReady) {
    return {
      state: "ready",
      badge: "Offline ready",
      actionLabel: "Refresh offline pack",
      detail: mappedHoles > 0
        ? `Layout + ${mappedHoles}/${totalHoles} hole maps (${mapMeta.cachedTiles} tiles) cached on this phone.`
        : `Layout & ${totalHoles} hole pars saved on this phone.`,
      canSave,
    };
  }

  return {
    state: "layout-only",
    badge: "Layout saved",
    actionLabel: "Cache maps for offline",
    detail: `Layout saved (${pack.assets?.schematicHoles ?? 0}/${totalHoles} schematics). Tap to also cache satellite maps.`,
    canSave,
  };
}

export function resolveEventPackTarget(event) {
  if (!event || (event.status !== "scheduled" && event.status !== "live")) return null;
  const primary = Array.isArray(event.event_courses) && event.event_courses.length ? event.event_courses[0] : null;
  const courseId = Number(event.course_id ?? primary?.course_id);
  const layoutId = Number(event.layout_id ?? primary?.layout_id);
  if (!Number.isSafeInteger(courseId) || courseId <= 0 || !Number.isSafeInteger(layoutId) || layoutId <= 0) {
    return null;
  }
  return {
    courseId,
    layoutId,
    courseName: String(event.course_name || primary?.course_name || "Course"),
    layoutName: String(event.layout_name || primary?.layout_name || "Layout"),
    location: String(event.course_location || primary?.course_location || ""),
  };
}

async function defaultFetchTile(url, signal) {
  const res = await fetch(url, { mode: "cors", credentials: "omit", signal });
  return Boolean(res && res.ok);
}

export async function warmPreRoundPack({
  course,
  layout,
  store = coursePackStore,
  fetchTile,
  storage,
  onProgress,
  signal,
} = {}) {
  const reply = await store.save(course, layout);
  if (!reply || !reply.ok) {
    return { ok: false, error: reply?.error || "could-not-confirm" };
  }

  const pack = reply.pack;
  const key = coursePackKey(course?.id, layout?.id);
  const totalHoles = pack.quality.holeCount;
  const mappedHoles = pack.quality.mappedCount;
  const urls = collectLayoutSatelliteUrls(layout);

  if (!urls.length) {
    writeMapPackMeta(key, {
      savedAt: pack.savedAt,
      revision: pack.revision,
      totalTiles: 0,
      cachedTiles: 0,
      mappedHoles,
      totalHoles,
    }, storage);
    return { ok: true, pack, totalTiles: 0, cachedTiles: 0, failedTiles: 0 };
  }

  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  if (!fetchTile && !online) {
    return { ok: true, pack, totalTiles: urls.length, cachedTiles: 0, failedTiles: 0, offlineMapsSkipped: true };
  }

  const tileLoader = typeof fetchTile === "function" ? fetchTile : defaultFetchTile;
  let nextIndex = 0;
  let done = 0;
  let cached = 0;

  async function worker() {
    while (nextIndex < urls.length) {
      if (signal?.aborted) return;
      const index = nextIndex;
      nextIndex += 1;
      let ok = false;
      try {
        ok = Boolean(await tileLoader(urls[index], signal));
      } catch {
        ok = false;
      }
      if (signal?.aborted) return;
      done += 1;
      if (ok) cached += 1;
      if (typeof onProgress === "function") {
        onProgress({ done, total: urls.length, cached });
      }
    }
  }

  const workerCount = Math.min(TILE_CONCURRENCY, urls.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (signal?.aborted) {
    return { ok: false, error: "aborted", pack, totalTiles: urls.length, cachedTiles: cached, failedTiles: urls.length - cached };
  }

  writeMapPackMeta(key, {
    savedAt: new Date().toISOString(),
    revision: pack.revision,
    totalTiles: urls.length,
    cachedTiles: cached,
    mappedHoles,
    totalHoles,
  }, storage);

  return { ok: true, pack, totalTiles: urls.length, cachedTiles: cached, failedTiles: urls.length - cached };
}
