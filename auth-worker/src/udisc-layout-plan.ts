import * as db from "./db.js";

import { defaultLayoutName as nearbyDefaultLayoutName } from "./imports/nearby-courses.js";

import type { UdiscLayout } from "./imports/udisc.js";

import { enrichHoles, type LayoutHole } from "./layouts.js";

import { layoutHasSatelliteMap, parseScorableHoles, type PositionInput } from "./db-courses.js";

export function isPlaceholderLayout(layout: { name?: unknown; holes?: unknown }): boolean {
  if (layoutHasSatelliteMap(layout.holes)) return false;
  if (String(layout.name ?? "") === nearbyDefaultLayoutName()) return true;
  const holes = parseScorableHoles(layout.holes);
  return holes.length > 0 && holes.every((hole) => hole.par === 3 && !hole.tee && !hole.target);
}

function holesFromUdisc(layout: UdiscLayout): LayoutHole[] {
  return layout.holes.map((hole) => ({
    hole: hole.hole,
    par: hole.par,
    par_source: hole.par_source,
    ...(hole.distance_ft != null ? { udisc_distance_ft: hole.distance_ft } : {}),
    tee: hole.tee,
    target: hole.target,
  }));
}

export type LayoutApply =
  | { action: "update"; layoutId: number; name: string; holes: LayoutHole[]; total_par: number; replacesTemplate?: true }
  | { action: "create"; name: string; holes: LayoutHole[]; total_par: number };

export function planUdiscLayoutApply(opts: {
  existingLayouts: { id: number; name: string; holes?: unknown }[];
  existingPositions: { kind: string; label: string; lat?: number | null; lng?: number | null }[];
  layouts: UdiscLayout[];
}): { layouts: LayoutApply[]; positions: PositionInput[]; mapped: boolean } {
  const layouts: LayoutApply[] = [];
  const positions = mergePositions(opts.existingPositions, opts.layouts.flatMap((layout) => layout.positions));
  let placeholder = opts.existingLayouts.find((layout) => isPlaceholderLayout(layout)) ?? null;
  const usedIds = new Set<number>();

  for (const layout of opts.layouts) {
    const name = (layout.name && layout.name.trim()) || "Main";
    const { holes, total_par } = enrichHoles(holesFromUdisc(layout));
    const sameName = opts.existingLayouts.find(
      (row) => !usedIds.has(row.id) && db.normalizeLayoutLabel(row.name) === db.normalizeLayoutLabel(name),
    );
    if (sameName && layoutHasSatelliteMap(sameName.holes)) {
      usedIds.add(sameName.id);
      continue;
    }
    if (sameName) {
      usedIds.add(sameName.id);
      layouts.push({ action: "update", layoutId: sameName.id, name, holes, total_par });
      continue;
    }
    if (placeholder) {
      usedIds.add(placeholder.id);
      layouts.push({ action: "update", layoutId: placeholder.id, name, holes, total_par, replacesTemplate: true });
      placeholder = null;
      continue;
    }
    layouts.push({ action: "create", name, holes, total_par });
  }
  const mapped = opts.layouts.some((layout) =>
    layout.holes.some((hole) => hole.tee?.lat != null && hole.tee?.lng != null && hole.target?.lat != null && hole.target?.lng != null),
  );
  return { layouts, positions, mapped };
}

export function mergePositions(
  existing: { kind: string; label: string; lat?: number | null; lng?: number | null }[],
  incoming: { kind: "tee" | "target"; label: string; lat: number | null; lng: number | null }[],
): PositionInput[] {
  const byKey = new Map<string, PositionInput>();
  for (const row of existing) {
    if (row.kind !== "tee" && row.kind !== "target") continue;
    byKey.set(`${row.kind}:${row.label.toLowerCase()}`, {
      course_id: 0,
      kind: row.kind,
      label: row.label,
      lat: row.lat ?? null,
      lng: row.lng ?? null,
    });
  }
  for (const row of incoming) {
    const key = `${row.kind}:${row.label.toLowerCase()}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { course_id: 0, kind: row.kind, label: row.label, lat: row.lat, lng: row.lng });
      continue;
    }
    if (prev.lat == null && row.lat != null) prev.lat = row.lat;
    if (prev.lng == null && row.lng != null) prev.lng = row.lng;
  }
  return [...byKey.values()];
}
