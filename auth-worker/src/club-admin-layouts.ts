import type { Env } from "./env.js";
import * as db from "./db.js";
import { enrichHoles, verifiedOf, type LayoutHole } from "./layouts.js";
import { enrichHolesElevation } from "./elevation.js";
import { json, readJson } from "./http.js";
import { asInt, asStr, sanitizeHoles } from "./input.js";

function coordPair(point: { lat?: number | null; lng?: number | null } | null | undefined): [number, number] | null {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!point || point.lat == null || point.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return [lat, lng];
}

function pinChanged(
  prev: { lat?: number | null; lng?: number | null } | null | undefined,
  next: { lat?: number | null; lng?: number | null } | null | undefined,
): boolean {
  const a = coordPair(prev);
  const b = coordPair(next);
  if (!a && !b) return false;
  if (!a || !b) return true;
  return Math.abs(a[0] - b[0]) > 1e-7 || Math.abs(a[1] - b[1]) > 1e-7;
}

export async function handleAdminLayouts(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
  id: number | null,
): Promise<Response | null> {
  if (method === "POST" && seg.length === 4 && seg[3] === "refresh-elevation" && id != null) {
    const existing = (await db.getLayout(env.DB, id)) as { holes?: string } | null;
    if (!existing) return json({ error: "not_found" }, 404, origin);
    let parsed: LayoutHole[] = [];
    try { parsed = JSON.parse(existing.holes ?? "[]") as LayoutHole[]; } catch { parsed = []; }
    if (!Array.isArray(parsed) || !parsed.length) return json({ error: "invalid_layout" }, 400, origin);
    const enrichedBase = enrichHoles(parsed).holes;
    const forceHoles = new Set(enrichedBase.map((h) => Number(h.hole)).filter((n) => Number.isFinite(n)));
    const { holes: withElev, updated } = await enrichHolesElevation(enrichedBase, { forceHoles });
    const { holes, total_par } = enrichHoles(withElev);
    const row = await db.updateLayout(env.DB, id, { holes, total_par });
    return row ? json({ layout: row, updated }, 200, origin) : json({ error: "not_found" }, 404, origin);
  }
  if (method === "POST" && seg.length === 2) {
    const b = await readJson(request);
    const courseId = b && asInt(b.course_id);
    const clean = b && Array.isArray(b.holes) ? sanitizeHoles(b.holes) : null;
    if (!b || courseId == null || !clean || clean.length === 0) return json({ error: "invalid_layout" }, 400, origin);
    let enriched = enrichHoles(clean);
    if (b.fetch_elevation === true) {
      const { holes: withElev } = await enrichHolesElevation(enriched.holes);
      enriched = enrichHoles(withElev);
    }
    const row = await db.createLayout(env.DB, { course_id: courseId, name: asStr(b.name, 60) ?? "Main", holes: enriched.holes, total_par: enriched.total_par });
    return json({ layout: row }, 201, origin);
  }
  if (method === "PATCH" && seg.length === 3 && id != null) {
    const b = (await readJson(request)) ?? {};
    let holes: LayoutHole[] | undefined;
    let total_par: number | undefined;
    const changedPins: { hole: number; kind: "tee" | "target" }[] = [];
    const changedPinHoles = new Set<number>();
    if (Array.isArray(b.holes)) {
      const clean = sanitizeHoles(b.holes);
      if (!clean || clean.length === 0) return json({ error: "invalid_layout" }, 400, origin);
      const existing = (await db.getLayout(env.DB, id)) as { holes?: string } | null;
      const verifiedByHole = new Map<number, ReturnType<typeof verifiedOf>>();
      const udiscDistByHole = new Map<number, number>();
      const prevHolesByNum = new Map<number, LayoutHole>();
      const storedHoleNums = new Set<number>();
      try {
        for (const h of JSON.parse(existing?.holes ?? "[]") as LayoutHole[]) {
          const holeNum = Number(h.hole);
          storedHoleNums.add(holeNum);
          prevHolesByNum.set(holeNum, h);
          const v = verifiedOf(h);
          if (v) verifiedByHole.set(holeNum, v);
          if (typeof h.udisc_distance_ft === "number" && Number.isFinite(h.udisc_distance_ft) && h.udisc_distance_ft > 0) {
            udiscDistByHole.set(holeNum, Math.round(h.udisc_distance_ft));
          }
        }
      } catch {
        storedHoleNums.clear();
        prevHolesByNum.clear();
        verifiedByHole.clear();
        udiscDistByHole.clear();
      }
      if (verifiedByHole.size > 0) {
        const submitted = new Set(clean.map((h) => Number(h.hole)));
        const sameHoleSet = submitted.size === storedHoleNums.size && [...storedHoleNums].every((n) => submitted.has(n));
        if (!sameHoleSet) return json({ error: "verified_layout_locked" }, 409, origin);
      }
      for (const h of clean) {
        const holeNum = Number(h.hole);
        const v = verifiedByHole.get(holeNum);
        if (v) h.verified = v;
        if (h.udisc_distance_ft == null && udiscDistByHole.has(holeNum)) {
          h.udisc_distance_ft = udiscDistByHole.get(holeNum);
        }
        const prevHole = prevHolesByNum.get(holeNum);
        const teeMoved = pinChanged(prevHole?.tee, h.tee);
        const targetMoved = pinChanged(prevHole?.target, h.target);
        if (teeMoved) { changedPins.push({ hole: holeNum, kind: "tee" }); changedPinHoles.add(holeNum); }
        if (targetMoved) { changedPins.push({ hole: holeNum, kind: "target" }); changedPinHoles.add(holeNum); }
        if (!teeMoved && !targetMoved && prevHole) {
          if (h.tee_elevation_m == null && prevHole.tee_elevation_m != null) h.tee_elevation_m = prevHole.tee_elevation_m;
          if (h.target_elevation_m == null && prevHole.target_elevation_m != null) h.target_elevation_m = prevHole.target_elevation_m;
          if (h.elevation_delta_ft == null && prevHole.elevation_delta_ft != null) h.elevation_delta_ft = prevHole.elevation_delta_ft;
        }
      }
      let enriched = enrichHoles(clean);
      if (b.fetch_elevation === true) {
        const { holes: withElev } = await enrichHolesElevation(enriched.holes, { forceHoles: changedPinHoles });
        enriched = enrichHoles(withElev);
      }
      ({ holes, total_par } = enriched);
    }
    const row = await db.updateLayout(env.DB, id, { name: asStr(b.name, 60), holes, total_par });
    if (row && changedPins.length > 0) {
      await db.clearLayoutMapConsensusForHoles(env.DB, id, changedPins);
    }
    return row ? json({ layout: row }, 200, origin) : json({ error: "not_found" }, 404, origin);
  }
  if (method === "DELETE" && seg.length === 3 && id != null) {
    try {
      await db.deleteLayout(env.DB, id);
    } catch (error) {
      if (error instanceof Error && error.message === "layout_live") return json({ error: "layout_in_use" }, 409, origin);
      return json({ error: "delete_failed" }, 409, origin);
    }
    return json({ ok: true }, 200, origin);
  }
  return null;
}
