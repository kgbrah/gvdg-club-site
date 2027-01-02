export const ELEVATION_FLAT_THRESHOLD_FT: number;
export const UPHILL_PLAYS_LIKE_FACTOR: number;
export const DOWNHILL_PLAYS_LIKE_FACTOR: number;
export function computeElevationDeltaFt(teeElevM: number | null | undefined, targetElevM: number | null | undefined): number | null;
export function computePlaysLikeFt(distanceFt: number | null | undefined, elevationDeltaFt: number | null | undefined): number | null;
export function formatElevationSummary(
  elevationDeltaFt: number | null | undefined,
  distanceFt: number | null | undefined,
): {
  deltaFt: number;
  direction: "up" | "down";
  playsLikeFt: number | null;
  shortText: string;
  playsLikeText: string;
} | null;
