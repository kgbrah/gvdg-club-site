export const GPS_POOR_ACCURACY_M = 25;
export const GPS_WARN_ACCURACY_M = 15;
export const GPS_MAX_SPEED_MPS = 12;
export const GPS_STATIONARY_RADIUS_M = 6;
export const GPS_MIN_PUBLISH_STEP_M = 0.8;
export const GPS_STALE_FIX_MS = 20_000;
export const GPS_RING_MAX_M = 40;

export const SURVEY_ACCURACY_MAX_M = 15;
export const SURVEY_IDEAL_ACCURACY_M = 10;
export const SURVEY_OUTLIER_M = 8;
export const SURVEY_TARGET_SAMPLES = 6;

const EARTH_RADIUS_M = 6371000;
const METERS_TO_FT = 3.28084;

function haversineMeters(a, b) {
  const rad = (deg) => deg * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function normalizeFix(rawFix, nowMs) {
  if (!rawFix || typeof rawFix !== "object") return null;
  const lat = Number(rawFix.lat);
  const lng = Number(rawFix.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const hasAcc = rawFix.accuracyM != null && Number.isFinite(Number(rawFix.accuracyM)) && Number(rawFix.accuracyM) >= 0;
  const accuracyM = hasAcc ? Number(rawFix.accuracyM) : null;
  const observedAt = Number.isSafeInteger(rawFix.observedAt) ? rawFix.observedAt : nowMs;
  const fix = { lat, lng, observedAt };
  if (accuracyM != null) fix.accuracyM = accuracyM;
  return fix;
}

export function accuracyFeet(accuracyM) {
  if (accuracyM == null || !Number.isFinite(Number(accuracyM)) || Number(accuracyM) < 0) return null;
  return Math.round(Number(accuracyM) * METERS_TO_FT);
}

export function gpsAccuracyLabel(accuracyM) {
  const ft = accuracyFeet(accuracyM);
  if (ft == null) return null;
  const acc = Number(accuracyM);
  const weak = acc > 20;
  const fair = acc > 10 && acc <= 20;
  return {
    ft,
    weak,
    fair,
    label: weak ? `Weak GPS ±${ft} ft` : `±${ft} ft`,
  };
}

export function stepGpsFilter(state, rawFix, nowMs = Date.now()) {
  const raw = normalizeFix(rawFix, nowMs);
  if (!raw) {
    return {
      accepted: false,
      emit: false,
      fix: state?.fix || null,
      state: state || null,
    };
  }

  const rawSigma = Math.max(2, raw.accuracyM ?? 12);
  if (!state || !state.fix) {
    const initState = {
      fix: raw,
      lastEmitted: raw,
      pendingJump: null,
      receivedAt: nowMs,
      weight: 1 / (rawSigma * rawSigma),
    };
    return { accepted: true, emit: true, fix: raw, state: initState };
  }

  const prev = state.fix;
  const prevAcc = Number.isFinite(prev.accuracyM) ? prev.accuracyM : null;
  const nextAcc = Number.isFinite(raw.accuracyM) ? raw.accuracyM : null;
  const prevReceived = Number.isFinite(state.receivedAt) ? state.receivedAt : nowMs;
  const obsAgeMs = Math.max(0, raw.observedAt - prev.observedAt);
  const wallAgeMs = Math.max(0, nowMs - prevReceived);
  const ageMs = Math.max(obsAgeMs, wallAgeMs);
  const dtSec = obsAgeMs > 0 ? Math.max(0.2, obsAgeMs / 1000) : Math.max(0.5, wallAgeMs / 1000);

  // If the last fix is stale, reset to the new fix unless it is an extreme cell-tower jump.
  if (ageMs > GPS_STALE_FIX_MS) {
    if (nextAcc != null && nextAcc > 150 && prevAcc != null && prevAcc <= 15 && ageMs < 45_000) {
      return { accepted: false, emit: false, fix: prev, state };
    }
    const resetState = {
      fix: raw,
      lastEmitted: raw,
      pendingJump: null,
      receivedAt: nowMs,
      weight: 1 / (rawSigma * rawSigma),
    };
    return { accepted: true, emit: true, fix: raw, state: resetState };
  }

  // Do not let a noisy canopy/cell fix overwrite a sharp recent lock.
  if (prevAcc != null && prevAcc <= 12 && nextAcc != null && nextAcc > GPS_POOR_ACCURACY_M) {
    return { accepted: false, emit: false, fix: prev, state };
  }

  const distM = haversineMeters(prev, raw);
  const prevSigma = Math.max(2, prevAcc ?? 12);
  const nextSigma = rawSigma;

  // Reject single-tick multipath teleports unless a second fix confirms the new area.
  const speedLimitDist = Math.max(15, (nextAcc ?? 12) * 1.5);
  const isTeleport = distM > speedLimitDist
    && distM / dtSec > GPS_MAX_SPEED_MPS
    && (nextAcc ?? 12) >= (prevAcc ?? 12)
    && dtSec < 8;

  if (isTeleport) {
    const confirmed = state.pendingJump && haversineMeters(state.pendingJump, raw) <= 15;
    if (!confirmed) {
      return {
        accepted: false,
        emit: false,
        fix: prev,
        state: { ...state, pendingJump: raw },
      };
    }
    const confirmedState = {
      fix: raw,
      lastEmitted: raw,
      pendingJump: null,
      receivedAt: nowMs,
      weight: 1 / (nextSigma * nextSigma),
    };
    return { accepted: true, emit: true, fix: raw, state: confirmedState };
  }

  const stationaryRadius = Math.max(GPS_STATIONARY_RADIUS_M, Math.min(nextSigma, 12));
  let lat;
  let lng;
  let accuracyM = null;
  let weight;

  if (distM <= stationaryRadius && dtSec < 12) {
    const prevW = (state.weight || 1 / (prevSigma * prevSigma)) * Math.exp(-dtSec / 10);
    const nextW = 1 / (nextSigma * nextSigma);
    const totalW = prevW + nextW;
    const alpha = Math.min(0.75, Math.max(0.15, nextW / totalW));
    lat = prev.lat + (raw.lat - prev.lat) * alpha;
    lng = prev.lng + (raw.lng - prev.lng) * alpha;
    if (nextAcc != null || prevAcc != null) {
      accuracyM = Math.round(Math.max(2, Math.min(nextSigma, 1 / Math.sqrt(totalW))) * 10) / 10;
    }
    weight = totalW;
  } else {
    const alpha = (nextAcc ?? 12) <= (prevAcc ?? 12) + 3 ? 0.85 : 0.55;
    lat = prev.lat + (raw.lat - prev.lat) * alpha;
    lng = prev.lng + (raw.lng - prev.lng) * alpha;
    accuracyM = nextAcc != null ? nextAcc : prevAcc;
    weight = 1 / (nextSigma * nextSigma);
  }

  const nextFix = { lat, lng, observedAt: raw.observedAt };
  if (accuracyM != null) nextFix.accuracyM = accuracyM;

  const lastEmitted = state.lastEmitted;
  const movedEnough = !lastEmitted || haversineMeters(lastEmitted, nextFix) >= GPS_MIN_PUBLISH_STEP_M;
  const accChanged = !lastEmitted
    || Math.abs((nextFix.accuracyM ?? 999) - (lastEmitted.accuracyM ?? 999)) >= 1;
  const emit = movedEnough || accChanged;

  const nextState = {
    fix: nextFix,
    lastEmitted: emit ? nextFix : lastEmitted,
    pendingJump: null,
    receivedAt: nowMs,
    weight,
  };
  return { accepted: true, emit, fix: nextFix, state: nextState };
}

export function summarizeSurveySamples(samples) {
  const rows = Array.isArray(samples) ? samples : [];
  const valid = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const lat = Number(row.lat);
    const lng = Number(row.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const hasAcc = row.accuracyM != null && Number.isFinite(Number(row.accuracyM)) && Number(row.accuracyM) >= 0;
    valid.push({ lat, lng, accuracyM: hasAcc ? Number(row.accuracyM) : null });
  }

  const usable = valid.filter((s) => s.accuracyM == null || s.accuracyM <= SURVEY_ACCURACY_MAX_M);
  if (!usable.length) {
    const knownAcc = valid.map((s) => s.accuracyM).filter((n) => n != null);
    return {
      lat: null,
      lng: null,
      accuracyM: knownAcc.length ? Math.round(Math.min(...knownAcc) * 10) / 10 : null,
      sampleCount: valid.length,
      usableCount: 0,
      spreadM: null,
      ready: false,
      locked: false,
      quality: "weak",
    };
  }

  let inliers = usable;
  if (usable.length >= 3) {
    const med = {
      lat: median(usable.map((s) => s.lat)),
      lng: median(usable.map((s) => s.lng)),
    };
    const clustered = usable.filter((s) => haversineMeters(s, med) <= SURVEY_OUTLIER_M);
    if (clustered.length >= 2) inliers = clustered;
  }

  let sumW = 0;
  let sumLat = 0;
  let sumLng = 0;
  let minSigma = Infinity;
  for (const s of inliers) {
    const sigma = Math.max(2, s.accuracyM ?? 10);
    const w = 1 / (sigma * sigma);
    sumW += w;
    sumLat += s.lat * w;
    sumLng += s.lng * w;
    if (sigma < minSigma) minSigma = sigma;
  }

  const lat = Number((sumLat / sumW).toFixed(6));
  const lng = Number((sumLng / sumW).toFixed(6));
  const center = { lat, lng };
  const spreadM = Math.round(Math.max(...inliers.map((s) => haversineMeters(s, center))) * 10) / 10;
  const combinedSigma = 1 / Math.sqrt(sumW);
  const est = Math.round(Math.max(1.5, Math.min(minSigma, combinedSigma), spreadM * 0.7) * 10) / 10;
  const locked = inliers.length >= 5 && est <= 6 && spreadM <= 4;
  const ready = inliers.length >= 1 && est <= SURVEY_ACCURACY_MAX_M;
  const quality = est <= 5 ? "locked" : est <= 10 ? "good" : est <= 15 ? "fair" : "weak";

  return {
    lat,
    lng,
    accuracyM: est,
    sampleCount: valid.length,
    usableCount: inliers.length,
    spreadM,
    ready,
    locked,
    quality,
  };
}
