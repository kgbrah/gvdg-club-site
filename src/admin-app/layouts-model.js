import { sanitizeCaddieNote, sanitizeCaddieTags } from "../shared/caddie-book.js";

const PAR_FT = { 2: 120, 3: 250, 4: 400, 5: 600, 6: 800 };

export function objectOrEmpty(value) {
  return value && typeof value === "object" ? value : {};
}

export function normalizeText(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function finiteNumber(value) {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

export function parseNumber(value) {
  const num = parseFloat(String(value ?? ""));
  return Number.isFinite(num) ? num : null;
}

export function normalizeCourse(course) {
  const source = objectOrEmpty(course);
  const id = source.id == null ? "" : String(source.id);
  const name = normalizeText(source.name, id ? `Course #${id}` : "Course");
  const location = normalizeText(source.location);
  return { id, label: location ? `${name} - ${location}` : name, source };
}

export function normalizePosition(position, index = 0) {
  const source = objectOrEmpty(position);
  const kind = source.kind === "target" ? "target" : "tee";
  const id = source.id == null ? "" : String(source.id);
  const label = normalizeText(source.label, id ? `${kind} ${id}` : `${kind} ${index + 1}`);
  return {
    id,
    kind,
    label,
    lat: finiteNumber(source.lat),
    lng: finiteNumber(source.lng),
    source,
  };
}

function verifiedOf(hole) {
  const source = objectOrEmpty(hole);
  if (source.verified && typeof source.verified === "object") return source.verified;
  if (source.distance_source === "tee_sign" && source.tee_sign_key) {
    return { par: source.par, distance_ft: source.distance_ft, tee_sign_key: source.tee_sign_key };
  }
  return null;
}

function positionFromHole(value) {
  const source = objectOrEmpty(value);
  const label = normalizeText(source.label);
  if (!label) return null;
  return { label, lat: finiteNumber(source.lat), lng: finiteNumber(source.lng) };
}

export function rowFromHole(hole, index = 0) {
  const source = objectOrEmpty(hole);
  const verified = verifiedOf(source);
  return {
    key: `hole-${index}-${normalizeText(source.hole, index + 1)}`,
    manualDistance: source.manual_distance == null ? "" : String(source.manual_distance),
    par: String(verified ? verified.par : source.par ?? 3),
    originalPar: source.par,
    parSource: source.par_source,
    target: positionFromHole(source.target),
    tee: positionFromHole(source.tee),
    teeElevationM: finiteNumber(source.tee_elevation_m),
    targetElevationM: finiteNumber(source.target_elevation_m),
    elevationDeltaFt: finiteNumber(source.elevation_delta_ft),
    playsLikeFt: finiteNumber(source.plays_like_ft),
    caddieTags: sanitizeCaddieTags(source.caddie_tags),
    caddieNote: sanitizeCaddieNote(source.caddie_note) || "",
    verified,
  };
}

export function newHoleRow(index = 0) {
  return {
    key: `hole-new-${Date.now()}-${index}`,
    manualDistance: "",
    par: "3",
    target: null,
    tee: null,
    teeElevationM: null,
    targetElevationM: null,
    elevationDeltaFt: null,
    playsLikeFt: null,
    caddieTags: [],
    caddieNote: "",
    verified: null,
  };
}

function haversineFt(a, b) {
  const radiusMeters = 6371000;
  const rad = (degrees) => degrees * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * radiusMeters * Math.asin(Math.min(1, Math.sqrt(h))) * 3.28084);
}

export const PIN_DRIFT_WARN_FT = 15;

export function holeGeoFt(row) {
  if (row?.tee?.lat != null && row?.tee?.lng != null && row?.target?.lat != null && row?.target?.lng != null) {
    return haversineFt(row.tee, row.target);
  }
  return null;
}

export function holePinAudit(row) {
  const source = objectOrEmpty(row);
  const geoFt = holeGeoFt(source);
  const verifiedFt = finiteNumber(source.verified?.distance_ft);
  const manualFt = parseNumber(source.manualDistance);
  const refFt = verifiedFt != null && verifiedFt > 0
    ? Math.round(verifiedFt)
    : (manualFt != null && manualFt > 0 ? Math.round(manualFt) : null);
  const refSource = verifiedFt != null && verifiedFt > 0
    ? "tee sign"
    : (manualFt != null && manualFt > 0 ? "manual" : null);
  const hasTee = source.tee?.lat != null && source.tee?.lng != null;
  const hasTarget = source.target?.lat != null && source.target?.lng != null;
  const driftFt = geoFt != null && refFt != null ? Math.round(geoFt - refFt) : null;
  let status = "ok";
  if (!hasTee || !hasTarget) status = "missing";
  else if (driftFt != null && Math.abs(driftFt) > PIN_DRIFT_WARN_FT) status = "drift";
  return { geoFt, refFt, refSource, driftFt, hasTee, hasTarget, status };
}

export function layoutPinAuditSummary(rows) {
  const list = Array.isArray(rows) ? rows : [];
  let mapped = 0;
  let missing = 0;
  let drifted = 0;
  for (const row of list) {
    const audit = holePinAudit(row);
    if (audit.hasTee && audit.hasTarget) mapped += 1;
    else missing += 1;
    if (audit.status === "drift") drifted += 1;
  }
  return { total: list.length, mapped, missing, drifted };
}

export function nudgeLatLng(point, northFt = 0, eastFt = 0) {
  const lat = finiteNumber(point?.lat);
  const lng = finiteNumber(point?.lng);
  if (lat == null || lng == null) return null;
  const metersPerDegLat = 111320;
  const metersPerDegLng = metersPerDegLat * Math.max(Math.cos(lat * Math.PI / 180), 0.2);
  const dLat = (northFt / 3.28084) / metersPerDegLat;
  const dLng = (eastFt / 3.28084) / metersPerDegLng;
  return {
    lat: Number((lat + dLat).toFixed(6)),
    lng: Number((lng + dLng).toFixed(6)),
  };
}

export function estimateHole(row) {
  if (row.verified) {
    return { ft: finiteNumber(row.verified.distance_ft), source: "verified" };
  }
  const manual = parseNumber(row.manualDistance);
  if (manual != null && manual > 0) return { ft: Math.round(manual), source: "manual" };
  if (row.tee?.lat != null && row.tee?.lng != null && row.target?.lat != null && row.target?.lng != null) {
    return { ft: haversineFt(row.tee, row.target), source: "geo" };
  }
  const par = parseInt(row.par, 10) || 0;
  if (par > 0) return { ft: PAR_FT[par] ?? Math.max(250, (par - 2) * 200), source: "par" };
  return { ft: null, source: null };
}

export function parseLayoutHoles(layout) {
  const source = objectOrEmpty(layout);
  if (Array.isArray(source.holes)) return source.holes;
  try {
    const parsed = JSON.parse(normalizeText(source.holes, "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function normalizeLayout(layout, index = 0) {
  const source = objectOrEmpty(layout);
  const id = source.id == null ? "" : String(source.id);
  const name = normalizeText(source.name, id ? `Layout #${id}` : "Layout");
  const holes = parseLayoutHoles(source).map((hole) => {
    if (name.trim().toLowerCase() === "default (par 3s)" && Number(hole?.par) === 3 && !hole.par_source) {
      return { ...hole, par_source: "placeholder" };
    }
    return hole;
  });
  return {
    holes,
    id,
    key: id || `layout-${index}`,
    name,
    source,
    totalPar: source.total_par == null ? null : Number(source.total_par),
  };
}

function positionPayload(position) {
  return position ? { label: position.label, lat: position.lat, lng: position.lng } : null;
}

export function layoutPayload(rows) {
  return rows.map((row, index) => {
    const par = parseInt(row.par, 10);
    const parSource = row.parSource ? (par === Number(row.originalPar) ? row.parSource : "recorded") : null;
    const caddieTags = sanitizeCaddieTags(row.caddieTags);
    const caddieNote = sanitizeCaddieNote(row.caddieNote);
    return {
      hole: index + 1,
      manual_distance: parseNumber(row.manualDistance),
      par,
      ...(parSource ? { par_source: parSource } : {}),
      ...(row.teeElevationM != null ? { tee_elevation_m: row.teeElevationM } : {}),
      ...(row.targetElevationM != null ? { target_elevation_m: row.targetElevationM } : {}),
      ...(row.elevationDeltaFt != null ? { elevation_delta_ft: row.elevationDeltaFt } : {}),
      ...(caddieTags.length ? { caddie_tags: caddieTags } : {}),
      ...(caddieNote ? { caddie_note: caddieNote } : {}),
      target: positionPayload(row.target),
      tee: positionPayload(row.tee),
    };
  });
}
