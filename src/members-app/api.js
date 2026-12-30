import { resolveApiBase } from "../shared/api-base.js";
import { readMemberSessionValue } from "../shared/member-session.js";

export { NAME_KEY, PDGA_KEY, TOKEN_KEY } from "../shared/member-session.js";

export const RECENT_ROUNDS_KEY = "gvdg_recent_rounds";

export function storageGet(key) {
  return readMemberSessionValue(key) || null;
}

export function localStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function authBase() {
  return resolveApiBase({ datasetKeys: ["authBase"] });
}

// Home's cards and hooks ask for some of the same reads at once (several want /me). Identical GETs that are
// already in flight share one network request, and repeat menu switches reuse short-lived cached GET payloads
// (automatically invalidated on any mutation or session change).
const inFlight = new Map();
const responseCache = new Map();
const LONG_TTL_MS = 5 * 60_000;
const MEDIUM_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 80;
let lastAuthScope = "";

function abortReason(signal) {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

function cacheTtlMs(path) {
  if (!path || typeof path !== "string") return 0;
  if (
    path === "/me"
    || path.startsWith("/me/messages")
    || path === "/me/notices"
    || path === "/my-live-rounds"
    || path === "/course-traffic"
    || /^\/events\/[^/]+\/live\b/.test(path)
    || /^\/rounds\/[^/]+\/live\b/.test(path)
  ) {
    return 0;
  }
  if (
    path === "/courses"
    || path.startsWith("/courses?")
    || /^\/courses\/[^/]+\/(layouts|positions|tee-signs)(\?|$)/.test(path)
    || path.startsWith("/pdga-events")
    || path.startsWith("/pdga-stats")
    || path === "/pdga/membership"
    || path === "/payments/config"
    || path === "/leagues/schedule"
    || path === "/leagues/current"
  ) {
    return LONG_TTL_MS;
  }
  if (
    path.startsWith("/my-results")
    || path.startsWith("/my-ratings")
    || path.startsWith("/play-stats")
    || path.startsWith("/leagues")
    || path === "/bag-tags/mine"
    || path === "/workdays"
    || path === "/course-conditions"
    || path === "/announcements"
    || path === "/shop/wallet"
    || path === "/registration/open"
    || path === "/my-registrations"
    || path === "/pdga-registrations"
    || path === "/casual-rounds"
    || path === "/membership/config"
    || path === "/me/donations"
    || path === "/me/community"
    || path.startsWith("/community/courses")
    || path === "/me/course-favorites"
  ) {
    return MEDIUM_TTL_MS;
  }
  return 0;
}

function isStaticPath(path) {
  return path === "/courses"
    || path.startsWith("/courses?")
    || path === "/payments/config"
    || path.startsWith("/pdga-events");
}

function isPublicCacheablePath(path) {
  return path === "/courses"
    || /^\/courses\/[^/?]+\/(layouts|positions|conditions)(?:\?.*)?$/.test(path)
    || /^\/course-conditions(?:\?.*)?$/.test(path)
    || /^\/club-feed(?:\?.*)?$/.test(path)
    || /^\/leagues(?:\/(?:schedule|current|active|\d+))?(?:\?.*)?$/.test(path)
    || /^\/fundraisers(?:\/\d+)?(?:\?.*)?$/.test(path)
    || /^\/meetings(?:\/\d+)?(?:\?.*)?$/.test(path)
    || /^\/events(?:\/\d+(?:\/results)?)?(?:\?.*)?$/.test(path)
    || /^\/shop\/products(?:\?.*)?$/.test(path);
}

export function invalidateMemberApiCache(prefix = "") {
  if (!prefix) {
    responseCache.clear();
    return;
  }
  for (const [key, entry] of responseCache.entries()) {
    if (entry.path.startsWith(prefix) || key.includes(prefix)) responseCache.delete(key);
  }
}

function invalidateMutableCache(mutatedPath) {
  const touchesCourses = mutatedPath.startsWith("/courses") || mutatedPath.includes("/tee-signs");
  for (const [key, entry] of responseCache.entries()) {
    if (!touchesCourses && isStaticPath(entry.path)) continue;
    responseCache.delete(key);
  }
}

function responseFromCache(entry) {
  return new Response(entry.text, {
    status: entry.status,
    statusText: entry.statusText,
    headers: entry.headers,
  });
}

function rememberCache(key, path, response) {
  if (!response?.ok || typeof response.clone !== "function") return;
  const copy = response.clone();
  copy.text().then((text) => {
    if (responseCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = responseCache.keys().next().value;
      if (oldest !== undefined) responseCache.delete(oldest);
    }
    const headers = {};
    if (copy.headers && typeof copy.headers.forEach === "function") {
      copy.headers.forEach((value, name) => {
        headers[name] = value;
      });
    }
    responseCache.set(key, {
      at: Date.now(),
      path,
      status: copy.status,
      statusText: copy.statusText || "",
      headers,
      text,
    });
  }).catch(() => {});
}

function sharedGet(url, path, init, signal, fresh = false) {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  const auth = init.headers.Authorization || "";
  if (auth && lastAuthScope && auth !== lastAuthScope) {
    // Keep cache strictly isolated if the signed-in token changes.
    for (const [k, entry] of responseCache.entries()) {
      if (!isStaticPath(entry.path)) responseCache.delete(k);
    }
  }
  if (auth) lastAuthScope = auth;
  const key = `${url}\n${auth}`;
  const baseTtl = cacheTtlMs(path);
  if (!fresh && baseTtl > 0) {
    const cached = responseCache.get(key);
    if (cached && Date.now() - cached.at < baseTtl) {
      return Promise.resolve(responseFromCache(cached));
    }
  }
  let shared = !fresh ? inFlight.get(key) : null;
  if (!shared) {
    shared = fetch(url, init).then((res) => {
      if (baseTtl > 0 && res?.ok) rememberCache(key, path, res);
      return res;
    });
    if (!fresh) {
      inFlight.set(key, shared);
      const settled = () => {
        if (inFlight.get(key) === shared) inFlight.delete(key);
      };
      shared.then(settled, settled);
    }
  }
  const response = shared.then((value) => (typeof value?.clone === "function" ? value.clone() : value));
  if (!signal) return response;
  return new Promise((resolve, reject) => {
    const aborted = () => reject(abortReason(signal));
    signal.addEventListener("abort", aborted, { once: true });
    response.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
  });
}

export async function request(path, { signal, token = null, method = "GET", body = undefined, fresh = false } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const url = `${authBase()}${path}`;
  if (method === "GET" && body === undefined) {
    const cache = !fresh && !token && isPublicCacheablePath(path) ? "default" : "no-store";
    return sharedGet(url, path, { cache, headers, method }, signal, fresh);
  }
  const res = await fetch(url, {
    cache: "no-store",
    headers,
    method,
    signal,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.ok) invalidateMutableCache(path);
  return res;
}

export async function requestJson(path, { signal, token = null, method = "GET", body = undefined, fresh = false } = {}) {
  const response = await request(path, { signal, token, method, body, fresh });
  if (!response.ok) {
    const error = new Error(`request failed: ${response.status}`);
    error.status = response.status;
    if (typeof response.json === "function") {
      error.data = await response.json().catch(() => null);
    }
    throw error;
  }
  return response.json();
}
