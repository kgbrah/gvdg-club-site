import { adminRequest } from "./admin-api.js";
import { publishAdminMessageState } from "./admin-shell-state.js";

const SYNC_ERRORS = {
  pdga_results_not_ready: "PDGA results aren't posted yet.",
  not_pdga_event: "This event isn't linked to a PDGA event.",
  rate_limited: "PDGA Live is busy — try again in a minute.",
  pdga_unavailable: "Couldn't reach PDGA right now.",
};

export async function syncPdgaEventResultsAction(eventId, { publishMessage = true } = {}) {
  const id = eventId == null ? "" : String(eventId).trim();
  if (!id) return { ok: false, text: "Select an event first.", body: null };
  if (publishMessage) publishAdminMessageState({ text: "Syncing PDGA results…", ok: true });
  try {
    const response = await adminRequest(`/admin/events/${encodeURIComponent(id)}/pdga-sync-results`, { method: "POST" });
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      const divisions = body.divisions || 1;
      const text = `Synced ${body.synced || 0} players across ${divisions} division${divisions === 1 ? "" : "s"} (${body.matchedMembers || 0} matched members).`;
      if (publishMessage) publishAdminMessageState({ text, ok: true });
      window.dispatchEvent(new CustomEvent("gvdg:admin-events-refresh-request", { detail: { eventId: id } }));
      return { ok: true, text, body };
    }
    const text = SYNC_ERRORS[body?.error] || "Couldn't sync PDGA results right now.";
    if (publishMessage) publishAdminMessageState({ text, ok: false });
    return { ok: false, text, body };
  } catch {
    const text = "Couldn't reach PDGA results sync.";
    if (publishMessage) publishAdminMessageState({ text, ok: false });
    return { ok: false, text, body: null };
  }
}
