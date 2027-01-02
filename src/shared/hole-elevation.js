export const ELEVATION_FLAT_THRESHOLD_FT = 4;
export const UPHILL_PLAYS_LIKE_FACTOR = 1.5;
export const DOWNHILL_PLAYS_LIKE_FACTOR = 1.0;

const FEET_PER_METER = 3.28084;

function finite(value) {
  if (value == null || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

export function computeElevationDeltaFt(teeElevM, targetElevM) {
  const tee = finite(teeElevM);
  const target = finite(targetElevM);
  if (tee == null || target == null) return null;
  return Math.round((target - tee) * FEET_PER_METER);
}

export function computePlaysLikeFt(distanceFt, elevationDeltaFt) {
  const dist = finite(distanceFt);
  const delta = finite(elevationDeltaFt);
  if (dist == null || dist <= 0 || delta == null || Math.abs(delta) < ELEVATION_FLAT_THRESHOLD_FT) {
    return null;
  }
  const adjustment = delta > 0 ? delta * UPHILL_PLAYS_LIKE_FACTOR : delta * DOWNHILL_PLAYS_LIKE_FACTOR;
  return Math.max(Math.round(dist * 0.5), Math.round(dist + adjustment));
}

export function formatElevationSummary(elevationDeltaFt, distanceFt) {
  const delta = finite(elevationDeltaFt);
  if (delta == null || Math.abs(delta) < ELEVATION_FLAT_THRESHOLD_FT) return null;
  const deltaFt = Math.round(delta);
  const direction = deltaFt > 0 ? "up" : "down";
  const playsLikeFt = computePlaysLikeFt(distanceFt, deltaFt);
  return {
    deltaFt,
    direction,
    playsLikeFt,
    shortText: deltaFt > 0 ? `+${deltaFt} ft up` : `${deltaFt} ft down`,
    playsLikeText: playsLikeFt != null ? `plays ~${playsLikeFt} ft` : "",
  };
}
