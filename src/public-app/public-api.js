import { resolveApiBase } from "../shared/api-base.js";
import { buildCourseIndex } from "../shared/events-model.js";

const PUBLIC_CACHE_TTL_MS = 20_000;
const COURSES_CACHE_TTL_MS = 5 * 60_000;
const publicInFlight = new Map();
const publicCache = new Map();
let courseDataCache = null;

export function publicApiBase() {
  return resolveApiBase({ datasetKeys: ["apiBase"] });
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

function ttlForPublicPath(path) {
  if (path === "/courses" || path.startsWith("/courses?")) return COURSES_CACHE_TTL_MS;
  if (/^\/events\/[^/]+\/live\b/.test(path)) return 0;
  return PUBLIC_CACHE_TTL_MS;
}

export function invalidatePublicApiCache(prefix = "") {
  if (!prefix) {
    publicCache.clear();
    courseDataCache = null;
    return;
  }
  for (const key of publicCache.keys()) {
    if (key.includes(prefix)) publicCache.delete(key);
  }
  if (prefix.includes("/courses")) courseDataCache = null;
}

export async function fetchPublicJson(base, path, { fresh = false } = {}) {
  const url = `${base}${path}`;
  const baseTtl = ttlForPublicPath(path);
  const now = Date.now();
  if (!fresh && baseTtl > 0) {
    const hit = publicCache.get(url);
    if (hit && now - hit.at < baseTtl) return hit.data;
  }
  if (!fresh && publicInFlight.has(url)) return publicInFlight.get(url);
  const pending = fetch(url, {
    cache: !fresh && isPublicCacheablePath(path) ? "default" : "no-store",
    headers: { Accept: "application/json" },
  }).then(async (response) => {
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    const data = await response.json();
    if (baseTtl > 0) publicCache.set(url, { at: Date.now(), data });
    return data;
  }).finally(() => {
    if (publicInFlight.get(url) === pending) publicInFlight.delete(url);
  });
  if (!fresh) publicInFlight.set(url, pending);
  return pending;
}

export async function loadPublicCourses(api) {
  if (!courseDataCache || courseDataCache.api !== api || Date.now() - courseDataCache.at >= COURSES_CACHE_TTL_MS) {
    const entry = {
      api,
      at: Date.now(),
      promise: fetchPublicJson(api, "/courses")
        .then((data) => {
          const courses = Array.isArray(data?.courses) ? data.courses : [];
          return { api, courses, index: buildCourseIndex(courses) };
        })
        .catch(() => {
          if (courseDataCache === entry) courseDataCache = null;
          return { api, courses: [], index: new Map() };
        }),
    };
    courseDataCache = entry;
  }
  return courseDataCache.promise;
}
