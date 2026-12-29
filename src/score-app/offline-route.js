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
