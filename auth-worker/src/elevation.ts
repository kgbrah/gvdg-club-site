import { computeElevationDeltaFt, computePlaysLikeFt } from "../../src/shared/hole-elevation.js";
import type { LayoutHole } from "./layouts.js";

const ELEVATION_ENDPOINT = "https://api.open-meteo.com/v1/elevation";
const HOLES_PER_BATCH = 40;
const FETCH_TIMEOUT_MS = 3500;

function hasCoords(point: { lat?: number | null; lng?: number | null } | null | undefined): point is { lat: number; lng: number } {
  return Boolean(
    point
    && typeof point.lat === "number"
    && Number.isFinite(point.lat)
    && typeof point.lng === "number"
    && Number.isFinite(point.lng),
  );
}

export async function enrichHolesElevation(
  holes: readonly LayoutHole[],
  options: { forceHoles?: ReadonlySet<number>; fetchImpl?: typeof fetch } = {},
): Promise<{ holes: LayoutHole[]; updated: number }> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function" || !holes.length) {
    return { holes: holes.slice(), updated: 0 };
  }

  const targets: { index: number; hole: LayoutHole }[] = [];
  for (let i = 0; i < holes.length; i += 1) {
    const hole = holes[i]!;
    if (!hasCoords(hole.tee) || !hasCoords(hole.target)) continue;
    const force = options.forceHoles?.has(Number(hole.hole)) ?? false;
    if (force || hole.elevation_delta_ft == null) {
      targets.push({ index: i, hole });
    }
  }
  if (!targets.length) return { holes: holes.slice(), updated: 0 };

  const next = holes.slice();
  let updated = 0;

  for (let start = 0; start < targets.length; start += HOLES_PER_BATCH) {
    const batch = targets.slice(start, start + HOLES_PER_BATCH);
    const lats: string[] = [];
    const lngs: string[] = [];
    for (const item of batch) {
      lats.push(String(item.hole.tee!.lat), String(item.hole.target!.lat));
      lngs.push(String(item.hole.tee!.lng), String(item.hole.target!.lng));
    }
    const url = `${ELEVATION_ENDPOINT}?latitude=${encodeURIComponent(lats.join(","))}&longitude=${encodeURIComponent(lngs.join(","))}`;
    let elevations: unknown;
    try {
      const response = await fetchFn(url, {
        headers: { Accept: "application/json", "User-Agent": "GVDGClubSite/1.0 (+https://gvdgclub.com)" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) continue;
      const payload = (await response.json()) as { elevation?: unknown };
      elevations = payload?.elevation;
    } catch {
      continue;
    }
    if (!Array.isArray(elevations) || elevations.length < batch.length * 2) continue;
    for (let i = 0; i < batch.length; i += 1) {
      const teeM = Number(elevations[i * 2]);
      const targetM = Number(elevations[i * 2 + 1]);
      if (!Number.isFinite(teeM) || !Number.isFinite(targetM)) continue;
      const item = batch[i]!;
      const deltaFt = computeElevationDeltaFt(teeM, targetM);
      const playsLikeFt = computePlaysLikeFt(item.hole.distance_ft ?? null, deltaFt);
      const enriched: LayoutHole = {
        ...next[item.index]!,
        tee_elevation_m: Number(teeM.toFixed(1)),
        target_elevation_m: Number(targetM.toFixed(1)),
        ...(deltaFt != null ? { elevation_delta_ft: deltaFt } : {}),
        ...(playsLikeFt != null ? { plays_like_ft: playsLikeFt } : {}),
      };
      if (playsLikeFt == null) delete enriched.plays_like_ft;
      next[item.index] = enriched;
      updated += 1;
    }
  }

  return { holes: next, updated };
}
