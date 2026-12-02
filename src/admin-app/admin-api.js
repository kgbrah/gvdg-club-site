import { resolveApiBase } from "../shared/api-base.js";
import { TOKEN_KEY, readMemberToken } from "../shared/member-session.js";

export const ADMIN_TOKEN_KEY = TOKEN_KEY;

const ADMIN_GET_TTL_MS = 30_000;
const ADMIN_LONG_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 80;
const adminInFlight = new Map();
const adminCache = new Map();
let lastAdminToken = "";

export function adminAuthBase() {
  return resolveApiBase({ datasetKeys: ["authBase"] });
}

export function adminToken() {
  return readMemberToken();
}

function adminCacheTtl(path) {
  if (!path || typeof path !== "string") return 0;
  if (
    path === "/me"
    || path.startsWith("/me/messages")
    || path === "/admin/rounds/active"
    || /^\/events\/[^/]+\/live\b/.test(path)
  ) {
    return 0;
  }
  if (path === "/courses" || /^\/courses\/[^/]+\/(layouts|positions|tee-signs)(\?|$)/.test(path)) {
    return ADMIN_LONG_TTL_MS;
  }
  return ADMIN_GET_TTL_MS;
}

export function invalidateAdminApiCache(prefix = "") {
  if (!prefix) {
    adminCache.clear();
    return;
  }
  for (const [key, entry] of adminCache.entries()) {
    if (entry.path.startsWith(prefix) || key.includes(prefix)) adminCache.delete(key);
  }
}

function invalidateAfterAdminWrite(path) {
  const touchesCourses = path.includes("/courses") || path.includes("/tee-signs") || path.includes("/layouts");
  for (const [key, entry] of adminCache.entries()) {
    if (!touchesCourses && (entry.path === "/courses" || entry.path.startsWith("/courses/"))) continue;
    adminCache.delete(key);
  }
}

function responseFromCache(entry) {
  return new Response(entry.text, {
    status: entry.status,
    statusText: entry.statusText,
    headers: entry.headers,
  });
}

function rememberAdminCache(key, path, response) {
  if (!response?.ok || typeof response.clone !== "function") return;
  const copy = response.clone();
  copy.text().then((text) => {
    if (adminCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = adminCache.keys().next().value;
      if (oldest !== undefined) adminCache.delete(oldest);
    }
    const headers = {};
    if (copy.headers && typeof copy.headers.forEach === "function") {
      copy.headers.forEach((value, name) => {
        headers[name] = value;
      });
    }
    adminCache.set(key, {
      at: Date.now(),
      path,
      status: copy.status,
      statusText: copy.statusText || "",
      headers,
      text,
    });
  }).catch(() => {});
}

export function adminRequest(path, { body, fresh = false, method = "GET", signal, token = adminToken() } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const url = `${adminAuthBase()}${path}`;
  if (method === "GET" && body === undefined) {
    const auth = headers.Authorization || "";
    if (auth && lastAdminToken && auth !== lastAdminToken) adminCache.clear();
    if (auth) lastAdminToken = auth;
    const key = `${url}\n${auth}`;
    const baseTtl = adminCacheTtl(path);
    if (!fresh && baseTtl > 0) {
      const hit = adminCache.get(key);
      if (hit && Date.now() - hit.at < baseTtl) return Promise.resolve(responseFromCache(hit));
    }
    let shared = !fresh ? adminInFlight.get(key) : null;
    if (!shared) {
      shared = fetch(url, { cache: "no-store", headers, method }).then((res) => {
        if (baseTtl > 0 && res?.ok) rememberAdminCache(key, path, res);
        return res;
      });
      if (!fresh) {
        adminInFlight.set(key, shared);
        const settled = () => {
          if (adminInFlight.get(key) === shared) adminInFlight.delete(key);
        };
        shared.then(settled, settled);
      }
    }
    const response = shared.then((value) => (typeof value?.clone === "function" ? value.clone() : value));
    if (!signal) return response;
    if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
    return new Promise((resolve, reject) => {
      const aborted = () => reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
      signal.addEventListener("abort", aborted, { once: true });
      response.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
    });
  }
  return fetch(url, {
    cache: "no-store",
    headers,
    method,
    signal,
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((res) => {
    if (res?.ok) invalidateAfterAdminWrite(path);
    return res;
  });
}

export async function adminJson(path, options) {
  const response = await adminRequest(path, options);
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const error = new Error(`admin request failed: ${response.status}`);
    error.status = response.status;
    error.data = data;
    error.code = data && typeof data.error === "string" ? data.error : "";
    throw error;
  }
  return response.json();
}
