import { OFFLINE_ID } from "../shared/offline-round.js";

export function offlineScoreRoute(search) {
  const params = new URLSearchParams(search);
  const value = params.get("offline");
  if (!value) return null;
  if (value === "1") {
    const archive = params.get("archive");
    return /^\d{1,15}$/.test(archive || "") ? { archive } : { packKey: params.get("pack") };
  }
  return OFFLINE_ID.test(value) ? { localId: value } : { invalid: true };
}

let offlineScoringActive = false;
const offlineScoringListeners = new Set();

export function subscribeOfflineScoring(listener) {
  offlineScoringListeners.add(listener);
  return () => { offlineScoringListeners.delete(listener); };
}

export function readOfflineScoring() {
  return offlineScoringActive;
}

export function setOfflineScoring(active) {
  const next = Boolean(active);
  if (next === offlineScoringActive) return;
  offlineScoringActive = next;
  offlineScoringListeners.forEach((listener) => listener());
}
