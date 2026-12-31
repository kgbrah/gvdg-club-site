// Public API helpers for PDGA tournament registration (kept outside React effects).
import { invalidatePublicApiCache, publicApiBase } from "./public-api.js";

export async function callTournamentApi(path, { method = "GET", body, token } = {}) {
  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  try {
    const response = await fetch(publicApiBase() + path, {
      method,
      headers,
      cache: "no-store",
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      return { ok: false, status: response.status, data: errData };
    }
    const data = await response.json().catch(() => ({}));
    if (method !== "GET") {
      invalidatePublicApiCache("/events");
      invalidatePublicApiCache("/registration/open");
    }
    return { ok: true, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "network" } };
  }
}

export function loadTournamentRegistration(eventId, { token, guestToken } = {}) {
  const query = guestToken ? `?gt=${encodeURIComponent(guestToken)}` : "";
  return callTournamentApi(`/events/${encodeURIComponent(eventId)}/registration${query}`, { token });
}

export function loadPdgaMembershipPromo(token) {
  return callTournamentApi("/pdga/membership", { token });
}

export function loadPaymentQuote(base, { method, donate, guestQuery = "", token } = {}) {
  return callTournamentApi(`${base}/quote?method=${method}&donate=${donate ? 1 : 0}${guestQuery}`, { token });
}

export function loadPaymentsConfig() {
  return callTournamentApi("/payments/config");
}
