import type { Env } from "./env.js";
import * as db from "./db.js";
import {
  getUdiscImportState,
  listUdiscImports,
  markUdiscImportHydrated,
  recordUdiscImportTick,
  upsertUdiscImport,
  type UdiscImportRow,
} from "./db-udisc-layout-imports.js";
import { ImportError, parseUdiscCourseSearch, parseUdiscCourseUrls, parseUdiscDirectoryHits, parseUdiscLayouts, safeFetch, udiscCourseSearchUrl, udiscIndexUrl, udiscNcIndexUrl } from "./imports.js";
import {
  CLUB_ORIGIN,
  DAY_TRIP_MILES,
  defaultLayoutName as nearbyDefaultLayoutName,
  normalizeCourseName,
} from "./imports/nearby-courses.js";
import { normalizeUdiscCourseUrl, udiscSlugName, type UdiscDirectoryHit, type UdiscLayout } from "./imports/udisc.js";
import { haversineMiles } from "./distance.js";
import { enrichHoles, type LayoutHole } from "./layouts.js";
import { layoutHasSatelliteMap, parseScorableHoles, type PositionInput } from "./db-courses.js";
import { bustCourseCatalogCache } from "./course-catalog-cache.js";

export const UDISC_LAYOUT_IMPORT_CRON = "*/15 * * * *";
export const UDISC_IMPORT_MAX_ATTEMPTS = 3;
export const UDISC_IMPORTS_PER_TICK = 4;
export const UDISC_IMPORT_PRIORITY = ["Ashe County Park"];
export const UDISC_INHERIT_MILES = 3;
export const UDISC_LOCAL_MILES = 8;
export const UDISC_LOCAL_SEARCHES_PER_TICK = 4;
/** Terminal miss after both the public directory and the private-course search. Rows still
 *  marked `no_local_match` predate that search and get one more pass. */
export const UDISC_LOCAL_MISS = "no_udisc_search";
const ROCKY_FORD_UDISC_URL = "https://udisc.com/courses/rocky-ford-FdSt";
const RUNAWAY_ROCKS_UDISC_URL = "https://udisc.com/courses/runaway-rocks-08Hj";
const BALLYKNOCK_UDISC_URL = "https://udisc.com/courses/ballyknock-5F4u";
const CHESTER_GREEN_UDISC_URL = "https://udisc.com/courses/chester-state-park-green-urME";
const CHESTER_BURGUNDY_UDISC_URL = "https://udisc.com/courses/chester-state-park-burgundy-U9Vw";
const JEFFERSON_ELEMENTARY_UDISC_URL = "https://udisc.com/courses/jefferson-elementary-school-y3f7";
export const KNOWN_UDISC_URLS: Record<string, string> = {
  "ashe county park": "https://udisc.com/courses/ashe-county-park-wllg",
  "nc wesleyan university": "https://udisc.com/courses/north-carolina-wesleyan-university-Xw47",
  "wesleyan college": "https://udisc.com/courses/north-carolina-wesleyan-university-Xw47",
  "sunrise united methodist church": "https://udisc.com/courses/sunrise-disc-golf-course-9eiL",
  "runaway rocks": RUNAWAY_ROCKS_UDISC_URL,
  ballyknock: BALLYKNOCK_UDISC_URL,
  "hazel grove at wilderness presidential resort": "https://udisc.com/courses/hazel-grove-at-wpr-3QAd",
  "virginia wesleyan college": "https://udisc.com/courses/virginia-wesleyan-m1If",
  "york preparatory academy": "https://udisc.com/courses/york-preparatory-academy-OBiK",
  "shaw air force base": "https://udisc.com/courses/shaw-afb-disc-golf-course-nDUf",
};
const UDISC_FETCH = { maxBytes: 3_000_000, timeoutMs: 20_000 } as const;
export const ON_DEMAND_UDISC_FETCH = { maxBytes: 3_000_000, timeoutMs: 4_500 } as const;
const UDISC_INDEX_PAGES = 20;

export function isUdiscLayoutCron(cron: string): boolean {
  const value = cron.trim();
  return value === UDISC_LAYOUT_IMPORT_CRON || /^\*\/15\b/.test(value);
}

export interface ImportCourse {
  id: number;
  name: string;
  location?: string | null;
  udisc_url?: string | null;
  udisc_course_id?: string | null;
  lat?: number | null;
  lng?: number | null;
  mapped?: number | boolean | null;
}

export interface ImportAttempt {
  course_id: number;
  status: string;
  attempts: number;
  error?: string | null;
}

const DONE = new Set(["imported", "skipped", "no_url", "no_layouts"]);

function isMapped(course: ImportCourse): boolean {
  return Number(course.mapped) === 1 || course.mapped === true;
}

function hasUdiscId(course: ImportCourse): boolean {
  return Boolean(String(course.udisc_course_id ?? "").trim());
}

export function pickNextUdiscImportCourse(
  courses: ImportCourse[],
  imports: ImportAttempt[],
): ImportCourse | null {
  const byId = new Map(imports.map((row) => [row.course_id, row]));
  const isDone = (course: ImportCourse) => {
    const row = byId.get(course.id);
    if (!row) return false;
    if (row.status === "no_url") {
      return !(normalizeUdiscCourseUrl(course.udisc_url) || knownUdiscUrl(course));
    }
    if (DONE.has(row.status)) return true;
    return row.status === "failed" && row.attempts >= UDISC_IMPORT_MAX_ATTEMPTS;
  };
  const unmappedPending = courses.some((course) => !isMapped(course) && !isDone(course));
  const pending = courses.filter((course) => {
    if (isDone(course)) return false;
    if (unmappedPending && isMapped(course)) return false;
    if (isMapped(course) && hasUdiscId(course)) return false;
    return true;
  });
  pending.sort((a, b) => {
    const priorityA = importPriority(a);
    const priorityB = importPriority(b);
    if (priorityA !== priorityB) return priorityA - priorityB;
    const urlA = Boolean(normalizeUdiscCourseUrl(a.udisc_url) || knownUdiscUrl(a));
    const urlB = Boolean(normalizeUdiscCourseUrl(b.udisc_url) || knownUdiscUrl(b));
    if (urlA !== urlB) return urlA ? -1 : 1;
    const milesA = milesFromClub(a);
    const milesB = milesFromClub(b);
    if (milesA !== milesB) return milesA - milesB;
    return a.name.localeCompare(b.name);
  });
  return pending[0] ?? null;
}

export function knownUdiscUrl(course: { name?: string | null; location?: string | null }): string | null {
  const key = normalizeCourseName(String(course.name || ""));
  // A second Rocky Ford exists in Danbury, NC. Only the Kittrell / Franklinton property
  // (UDisc lists the town as Kittrell; the catalog seed said Franklinton) gets this URL.
  if (key === "rocky ford") {
    const place = expandMatchName(String(course.location || ""));
    return /\b(kittrell|franklinton)\b/.test(place) ? ROCKY_FORD_UDISC_URL : null;
  }
  // UDisc lists Chester as two courses, Green and Burgundy. Only the Chester, SC rows get those pages.
  if (key === "chester state park" || key === "chester state park burgundy") {
    const place = expandMatchName(String(course.location || ""));
    if (!/\bchester\b/.test(place) || !/\bsouth carolina\b/.test(place)) return null;
    return key === "chester state park burgundy" ? CHESTER_BURGUNDY_UDISC_URL : CHESTER_GREEN_UDISC_URL;
  }
  // The same school name exists in Rigby, Idaho. Only York, SC gets this page.
  if (key === "jefferson elementary school") {
    const place = expandMatchName(String(course.location || ""));
    return /\byork\b/.test(place) && /\bsouth carolina\b/.test(place) ? JEFFERSON_ELEMENTARY_UDISC_URL : null;
  }
  return KNOWN_UDISC_URLS[key] ?? null;
}

function importPriority(course: ImportCourse): number {
  const key = normalizeCourseName(course.name);
  const index = UDISC_IMPORT_PRIORITY.findIndex((name) => normalizeCourseName(name) === key);
  return index === -1 ? UDISC_IMPORT_PRIORITY.length : index;
}

function milesFromClub(course: ImportCourse): number {
  const lat = Number(course.lat);
  const lng = Number(course.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 9999;
  return haversineMiles(CLUB_ORIGIN, { lat, lng });
}

function cityKey(location?: string | null): string {
  return expandMatchName(String(location || "").split(",")[0] || "");
}

function pairMiles(a: ImportCourse, b: ImportCourse): number | null {
  const latA = Number(a.lat);
  const lngA = Number(a.lng);
  const latB = Number(b.lat);
  const lngB = Number(b.lng);
  if (![latA, lngA, latB, lngB].every(Number.isFinite)) return null;
  return haversineMiles({ lat: latA, lng: lngA }, { lat: latB, lng: lngB });
}

const GENERIC_NAME_TOKENS = new Set([
  "the", "at", "and", "of", "in", "for",
  "disc", "golf", "course", "dgc", "park", "community",
  "college", "university", "high", "school", "elementary", "middle",
  "rec", "recreation", "campus", "center", "centre", "complex",
  "carolina",
]);

export function expandMatchName(value: string): string {
  let s = normalizeCourseName(value);
  s = s.replace(/\bnc\b/g, "north carolina");
  s = s.replace(/\bva\b/g, "virginia");
  s = s.replace(/\bsc\b/g, "south carolina");
  s = s.replace(/\bmd\b/g, "maryland");
  s = s.replace(/\bwv\b/g, "west virginia");
  s = s.replace(/\bafb\b/g, "air force base");
  s = s.replace(/\buniv\b/g, "university");
  s = s.replace(/\bcommunity college\b/g, "communitycollege");
  s = s.replace(/\bcollege\b/g, "university");
  s = s.replace(/\bcommunitycollege\b/g, "community college");
  return s.replace(/\s+/g, " ").trim();
}

export function geoLabel(value: string): string | null {
  const parts = String(value || "")
    .split(",")
    .map((part) => expandMatchName(part))
    .filter(Boolean);
  if (parts.length >= 2) {
    const tail = parts.at(-1) ?? "";
    const state = STATE_ABBREV[tail] ?? matchStatePhrase(tail);
    if (state) return state;
  }
  const s = expandMatchName(value);
  if (/\bpennsylvania\b/.test(s)) return "pennsylvania";
  if (/\bnorth carolina\b/.test(s)) return "north carolina";
  if (/\bsouth carolina\b/.test(s)) return "south carolina";
  if (/\bwest virginia\b/.test(s)) return "west virginia";
  if (/\bvirginia\b/.test(s)) return "virginia";
  if (/\bmaryland\b/.test(s)) return "maryland";
  if (/\btennessee\b/.test(s)) return "tennessee";
  if (/\bgeorgia\b/.test(s)) return "georgia";
  if (/\bnew jersey\b/.test(s)) return "new jersey";
  if (/\bnew york\b/.test(s)) return "new york";
  if (/\bdelaware\b/.test(s)) return "delaware";
  if (/\bohio\b/.test(s)) return "ohio";
  return null;
}

// Trailing region of a "City, State" place. Longer names win, so West Virginia is not Virginia
// and a North Carolina town named Washington stays North Carolina. Used to reject an exact-name
// hit in another state (Higher Ground in Croswell, Michigan).
const STATE_ABBREV: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado",
  ct: "connecticut", de: "delaware", dc: "district of columbia", fl: "florida", ga: "georgia",
  hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa", ks: "kansas",
  ky: "kentucky", la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts",
  mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana",
  ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey", nm: "new mexico",
  ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma",
  or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina", sd: "south dakota",
  tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia", wa: "washington",
  wv: "west virginia", wi: "wisconsin", wy: "wyoming",
};
const STATE_PHRASES = [...new Set(Object.values(STATE_ABBREV))].sort((a, b) => b.length - a.length);
const FOREIGN_TAILS = new Set([
  "canada", "australia", "norway", "sweden", "finland", "germany", "france", "japan",
  "mexico", "spain", "estonia", "ireland", "scotland", "england", "iceland", "denmark",
  "netherlands", "belgium", "austria", "switzerland", "italy", "poland", "portugal",
  "brazil", "argentina", "united kingdom", "new zealand", "south africa", "czech republic",
]);

function matchStatePhrase(value: string): string | null {
  for (const phrase of STATE_PHRASES) {
    if (new RegExp(`\\b${phrase}\\b`).test(value)) return phrase;
  }
  return null;
}

const OUTSIDE_US_ABBREV = new Set(["on", "bc", "qc", "ab", "mb", "sk", "ns", "nl", "pe", "nb", "nt", "yt", "nu"]);

export function placeState(value: string): string | null {
  // Split on commas before expandMatchName, which turns punctuation into spaces.
  const parts = String(value || "").split(",").map((part) => expandMatchName(part)).filter(Boolean);
  const tail = parts.at(-1) ?? "";
  const abbreviated = STATE_ABBREV[tail] ?? matchStatePhrase(tail);
  if (abbreviated) return abbreviated;
  if (parts.some((part) => FOREIGN_TAILS.has(part) || OUTSIDE_US_ABBREV.has(part))) return "outside-us";
  return geoLabel(parts.join(" "));
}

export function distinctiveTokens(value: string): Set<string> {
  const out = new Set<string>();
  for (const part of expandMatchName(value).split(" ").filter(Boolean)) {
    if (part.length > 2 && !GENERIC_NAME_TOKENS.has(part)) out.add(part);
  }
  return out;
}

function setJaccard(left: Set<string>, right: Set<string>): number {
  if (!left.size || !right.size) return 0;
  let inter = 0;
  for (const token of left) if (right.has(token)) inter += 1;
  return inter / (left.size + right.size - inter);
}

export function nameTokens(value: string): Set<string> {
  return new Set(expandMatchName(value).split(" ").filter(Boolean));
}

export function tokenJaccard(a: string, b: string): number {
  return setJaccard(nameTokens(a), nameTokens(b));
}

export function scoreUdiscUrl(
  course: { name: string; location?: string | null },
  url: string,
): number {
  const slug = udiscSlugName(url);
  if (!slug) return 0;
  const locGeo = geoLabel(course.location || "");
  const slugGeo = geoLabel(slug);
  if (locGeo && slugGeo && locGeo !== slugGeo) return 0;
  const distinctName = distinctiveTokens(course.name);
  const distinctSlug = distinctiveTokens(slug);
  if (!distinctName.size) return 0;
  let shared = 0;
  for (const token of distinctName) if (distinctSlug.has(token)) shared += 1;
  if (!shared) return 0;
  const expandedName = expandMatchName(course.name);
  const expandedSlug = expandMatchName(slug);
  const exact = expandedName === expandedSlug ? 1 : 0;
  const nameScore = Math.max(exact, tokenJaccard(expandedName, expandedSlug), setJaccard(distinctName, distinctSlug));
  const loc = course.location ? tokenJaccard(course.location, slug) * 0.2 : 0;
  return nameScore + loc;
}

export function urlMatchesCourse(
  course: { name: string; location?: string | null },
  url: string,
): boolean {
  return scoreUdiscUrl(course, url) >= 0.5;
}

export function pickUdiscSearchMatch(
  course: { name: string; location?: string | null },
  urls: string[],
): string | null {
  const scored = urls
    .map((url) => ({ url, score: scoreUdiscUrl(course, url) }))
    .filter((row) => row.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
  const top = scored[0];
  if (!top) return null;
  const second = scored[1];
  // An exact-name tie (two Rocky Fords) stays unresolved. A near-exact top may beat a weaker second.
  if (second && top.score - second.score < 0.1 && (top.score < 0.99 || second.score >= 0.99)) return null;
  return top.url;
}

interface MappedIndexEntry {
  order: number;
  course: ImportCourse;
  url: string;
  tokens: Set<string>;
  city: string;
  geo: string | null;
}

interface MappedCourseIndex {
  byToken: Map<string, MappedIndexEntry[]>;
}

function buildMappedIndex(catalog: ImportCourse[]): MappedCourseIndex {
  const byToken = new Map<string, MappedIndexEntry[]>();
  for (let order = 0; order < catalog.length; order += 1) {
    const other = catalog[order]!;
    const url = normalizeUdiscCourseUrl(other.udisc_url);
    if (!url || !isMapped(other)) continue;
    const tokens = distinctiveTokens(other.name);
    if (!tokens.size) continue;
    const entry: MappedIndexEntry = {
      order,
      course: other,
      url,
      tokens,
      city: cityKey(other.location),
      geo: geoLabel(other.location || ""),
    };
    for (const token of tokens) {
      let bucket = byToken.get(token);
      if (!bucket) {
        bucket = [];
        byToken.set(token, bucket);
      }
      bucket.push(entry);
    }
  }
  return { byToken };
}

function inheritFromIndex(
  course: ImportCourse,
  index: MappedCourseIndex,
): string | null {
  const want = distinctiveTokens(course.name);
  if (!want.size) return null;
  const candidates = new Set<MappedIndexEntry>();
  for (const token of want) {
    for (const entry of index.byToken.get(token) ?? []) candidates.add(entry);
  }
  if (!candidates.size) return null;
  const city = cityKey(course.location);
  const locGeo = geoLabel(course.location || "");
  let best: { url: string; score: number; order: number } | null = null;
  for (const entry of candidates) {
    if (entry.course.id === course.id) continue;
    if (locGeo && entry.geo && locGeo !== entry.geo) continue;
    let shared = 0;
    for (const token of want) if (entry.tokens.has(token)) shared += 1;
    if (!shared) continue;
    const sameCity = Boolean(city && city === entry.city);
    const miles = pairMiles(course, entry.course);
    const near = miles != null && miles <= UDISC_INHERIT_MILES;
    if (!sameCity && !near) continue;
    const score = shared + (sameCity ? 0.5 : 0) + (near ? 0.3 : 0);
    if (!best || score > best.score || (score === best.score && entry.order < best.order)) {
      best = { url: entry.url, score, order: entry.order };
    }
  }
  return best?.url ?? null;
}

export function inheritMappedUdiscUrl(
  course: ImportCourse,
  catalog: ImportCourse[],
): string | null {
  return inheritFromIndex(course, buildMappedIndex(catalog));
}

export function attachUdiscUrlsFromIndex(
  courses: ImportCourse[],
  urls: string[],
): { id: number; udisc_url: string }[] {
  const attached: { id: number; udisc_url: string }[] = [];
  const taken = new Set<string>();
  const mappedIndex = buildMappedIndex(courses);
  for (const course of courses) {
    const existing = normalizeUdiscCourseUrl(course.udisc_url);
    if (existing && (isMapped(course) || urlMatchesCourse(course, existing))) continue;
    const match = knownUdiscUrl(course)
      || inheritFromIndex(course, mappedIndex)
      || pickUdiscSearchMatch(course, taken.size ? urls.filter((url) => !taken.has(url)) : urls);
    if (!match || match === existing) continue;
    taken.add(match);
    attached.push({ id: course.id, udisc_url: match });
  }
  return attached;
}

export function isNorthCarolinaCourse(course: { location?: string | null }): boolean {
  const location = String(course.location || "").trim();
  return /(?:^|,\s*)NC$/i.test(location) || /\bnorth carolina\b/i.test(location);
}

function isDeferredVenue(name: string): boolean {
  return /\b(school|elementary|middle|college|university|church|apartment|ymca|chevrolet)\b/i.test(name);
}

export function localSearchRank(course: ImportCourse): number {
  const nc = isNorthCarolinaCourse(course) ? 0 : 2;
  const park = /\bpark\b/i.test(course.name) && !isDeferredVenue(course.name);
  if (park) return nc;
  if (isDeferredVenue(course.name)) return nc + 1.5;
  return nc + 0.5;
}

export function pickLocalSearchCourses(
  courses: ImportCourse[],
  imports: ImportAttempt[],
): ImportCourse[] {
  const byId = new Map(imports.map((row) => [row.course_id, row]));
  return courses
    .filter((course) => {
      if (isMapped(course)) return false;
      if (normalizeUdiscCourseUrl(course.udisc_url) || knownUdiscUrl(course)) return false;
      const row = byId.get(course.id);
      if (row?.error === UDISC_LOCAL_MISS) return false;
      if (!row) return true;
      return row.status === "no_url";
    })
    .sort((a, b) => {
      const rank = localSearchRank(a) - localSearchRank(b);
      if (rank !== 0) return rank;
      const miles = milesFromClub(a) - milesFromClub(b);
      if (miles !== 0) return miles;
      return a.name.localeCompare(b.name);
    });
}

function directoryNameScore(courseName: string, hitName: string): number {
  const left = distinctiveTokens(courseName);
  const right = distinctiveTokens(hitName);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  if (!shared) return 0;
  const exact = expandMatchName(courseName) === expandMatchName(hitName) ? 1 : 0;
  return Math.max(exact, tokenJaccard(courseName, hitName), setJaccard(left, right));
}

export function scoreDirectoryHit(
  course: { name: string; location?: string | null },
  hit: UdiscDirectoryHit,
): number {
  const placeGeo = placeState(hit.place);
  const locGeo = placeState(course.location || "");
  if (locGeo && placeGeo && locGeo !== placeGeo) return 0;
  const city = cityKey(course.location);
  const placeCity = cityKey(hit.place);
  if (city && placeCity && city !== placeCity && !directoryNameScore(course.name, hit.name || udiscSlugName(hit.url))) return 0;
  const named = Math.max(directoryNameScore(course.name, hit.name), hit.url ? scoreUdiscUrl(course, hit.url) : 0);
  if (!named) return 0;
  const sameCity = Boolean(city && placeCity && city === placeCity);
  const sharedLong = sameCity && [...distinctiveTokens(course.name)].some((token) => token.length >= 5 && distinctiveTokens(hit.name || udiscSlugName(hit.url)).has(token));
  const nameScore = sharedLong ? Math.max(named, 0.55) : named;
  if (nameScore < 0.5) return 0;
  return nameScore + (sameCity ? 0.2 : 0);
}

export function pickLocalDirectoryMatch(
  course: { name: string; location?: string | null },
  hits: UdiscDirectoryHit[],
): string | null {
  const scored = hits
    .map((hit) => ({ url: hit.url, score: scoreDirectoryHit(course, hit) }))
    .filter((row) => row.url && row.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
  const top = scored[0];
  if (!top) return null;
  const second = scored[1];
  // An exact-name tie (two Rocky Fords) stays unresolved. A near-exact top may beat a weaker second.
  if (second && top.score - second.score < 0.1 && (top.score < 0.99 || second.score >= 0.99)) return null;
  return top.url;
}

export function isPlaceholderLayout(layout: { name?: unknown; holes?: unknown }): boolean {
  if (layoutHasSatelliteMap(layout.holes)) return false;
  if (String(layout.name ?? "") === nearbyDefaultLayoutName()) return true;
  const holes = parseScorableHoles(layout.holes);
  return holes.length > 0 && holes.every((hole) => hole.par === 3 && !hole.tee && !hole.target);
}

function holesFromUdisc(layout: UdiscLayout): LayoutHole[] {
  return layout.holes.map((hole) => ({
    hole: hole.hole,
    par: hole.par,
    par_source: hole.par_source,
    ...(hole.distance_ft != null ? { udisc_distance_ft: hole.distance_ft } : {}),
    tee: hole.tee,
    target: hole.target,
  }));
}

export type LayoutApply =
  | { action: "update"; layoutId: number; name: string; holes: LayoutHole[]; total_par: number; replacesTemplate?: true }
  | { action: "create"; name: string; holes: LayoutHole[]; total_par: number };

export function planUdiscLayoutApply(opts: {
  existingLayouts: { id: number; name: string; holes?: unknown }[];
  existingPositions: { kind: string; label: string; lat?: number | null; lng?: number | null }[];
  layouts: UdiscLayout[];
}): { layouts: LayoutApply[]; positions: PositionInput[]; mapped: boolean } {
  const layouts: LayoutApply[] = [];
  const positions = mergePositions(opts.existingPositions, opts.layouts.flatMap((layout) => layout.positions));
  let placeholder = opts.existingLayouts.find((layout) => isPlaceholderLayout(layout)) ?? null;
  const usedIds = new Set<number>();

  for (const layout of opts.layouts) {
    const name = (layout.name && layout.name.trim()) || "Main";
    const { holes, total_par } = enrichHoles(holesFromUdisc(layout));
    const sameName = opts.existingLayouts.find(
      (row) => !usedIds.has(row.id) && db.normalizeLayoutLabel(row.name) === db.normalizeLayoutLabel(name),
    );
    if (sameName && layoutHasSatelliteMap(sameName.holes)) {
      usedIds.add(sameName.id);
      continue;
    }
    if (sameName) {
      usedIds.add(sameName.id);
      layouts.push({ action: "update", layoutId: sameName.id, name, holes, total_par });
      continue;
    }
    if (placeholder) {
      usedIds.add(placeholder.id);
      layouts.push({ action: "update", layoutId: placeholder.id, name, holes, total_par, replacesTemplate: true });
      placeholder = null;
      continue;
    }
    layouts.push({ action: "create", name, holes, total_par });
  }
  const mapped = opts.layouts.some((layout) =>
    layout.holes.some((hole) => hole.tee?.lat != null && hole.tee?.lng != null && hole.target?.lat != null && hole.target?.lng != null),
  );
  return { layouts, positions, mapped };
}

export function mergePositions(
  existing: { kind: string; label: string; lat?: number | null; lng?: number | null }[],
  incoming: { kind: "tee" | "target"; label: string; lat: number | null; lng: number | null }[],
): PositionInput[] {
  const byKey = new Map<string, PositionInput>();
  for (const row of existing) {
    if (row.kind !== "tee" && row.kind !== "target") continue;
    byKey.set(`${row.kind}:${row.label.toLowerCase()}`, {
      course_id: 0,
      kind: row.kind,
      label: row.label,
      lat: row.lat ?? null,
      lng: row.lng ?? null,
    });
  }
  for (const row of incoming) {
    const key = `${row.kind}:${row.label.toLowerCase()}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { course_id: 0, kind: row.kind, label: row.label, lat: row.lat, lng: row.lng });
      continue;
    }
    if (prev.lat == null && row.lat != null) prev.lat = row.lat;
    if (prev.lng == null && row.lng != null) prev.lng = row.lng;
  }
  return [...byKey.values()];
}

export type UdiscLayoutImportTick = {
  action: "idle" | "hydrated" | "imported" | "skipped" | "failed" | "done";
  remaining: number;
  course_id?: number;
  name?: string;
  udisc_url?: string | null;
  layouts?: number;
  mapped?: boolean;
  attached?: number;
  error?: string;
};

export async function runUdiscLayoutImportTick(env: Env): Promise<UdiscLayoutImportTick> {
  const now = Date.now();
  let courses = (await db.listCourses(env.DB)) as unknown as ImportCourse[];
  let imports: UdiscImportRow[] = [];
  let state = null as Awaited<ReturnType<typeof getUdiscImportState>>;
  try {
    imports = await listUdiscImports(env.DB);
    state = await getUdiscImportState(env.DB);
  } catch (error) {
    return finish(env, now, { action: "failed", remaining: unmappedCount(courses), error: error instanceof Error ? error.message : String(error) });
  }

  const missingUrl = courses.some((course) => !isMapped(course) && !normalizeUdiscCourseUrl(course.udisc_url) && !knownUdiscUrl(course));
  let indexUrls: string[] = [];
  let attached = 0;
  let searchedLocal = 0;
  if (!state?.hydrated_at) {
    indexUrls = await fetchUdiscIndexUrls();
    attached += await persistAttachedUrls(env, attachUdiscUrlsFromIndex(courses, indexUrls));
    if (attached) courses = (await db.listCourses(env.DB)) as unknown as ImportCourse[];
    await markUdiscImportHydrated(env.DB, now);
  } else if (missingUrl) {
    attached += await persistAttachedUrls(env, attachUdiscUrlsFromIndex(courses, []));
    const targets = pickLocalSearchCourses(courses, imports).slice(0, UDISC_LOCAL_SEARCHES_PER_TICK);
    for (const course of targets) {
      const match = await searchNearbyUdisc(course);
      searchedLocal += 1;
      if (match === "fetch_failed") {
        searchedLocal -= 1;
        continue;
      }
      if (match) {
        await db.updateCourse(env.DB, course.id, { udisc_url: match });
        course.udisc_url = match;
        attached += 1;
      } else {
        await upsertUdiscImport(env.DB, {
          course_id: course.id,
          status: "no_url",
          attempts: UDISC_IMPORT_MAX_ATTEMPTS,
          attempted_at: now,
          finished_at: now,
          error: UDISC_LOCAL_MISS,
        });
      }
    }
    if (attached) courses = (await db.listCourses(env.DB)) as unknown as ImportCourse[];
  }

  let last: UdiscLayoutImportTick | null = null;
  for (let n = 0; n < UDISC_IMPORTS_PER_TICK; n += 1) {
    const next = pickNextUdiscImportCourse(courses, imports);
    if (!next) break;
    last = await importOneCourse(env, now, next, courses, indexUrls);
    if (n + 1 < UDISC_IMPORTS_PER_TICK) {
      imports = await listUdiscImports(env.DB).catch(() => imports);
    }
    const updated = courses.find((course) => course.id === next.id);
    if (updated && last.udisc_url) updated.udisc_url = last.udisc_url;
    if (last.action === "imported" && last.mapped && updated) updated.mapped = 1;
  }

  if (!last) {
    return finish(env, now, {
      action: attached ? "hydrated" : searchedLocal ? "skipped" : "done",
      remaining: unmappedCount(courses),
      attached: attached || undefined,
      error: searchedLocal && !attached ? UDISC_LOCAL_MISS : undefined,
    });
  }
  if (attached) last.attached = attached;
  return finish(env, now, last);
}

async function applyParsedUdiscLayouts(
  env: Env,
  courseId: number,
  resolvedUrl: string,
  parsed: { udisc_course_id: string | null; layouts: UdiscLayout[] },
): Promise<{ layouts: LayoutApply[]; positions: PositionInput[]; mapped: boolean }> {
  const existingLayouts = (await db.listLayouts(env.DB, courseId)) as { id: number; name: string; holes?: unknown }[];
  const existingPositions = (await db.listPositions(env.DB, courseId)) as {
    kind: string;
    label: string;
    lat?: number | null;
    lng?: number | null;
  }[];
  const plan = planUdiscLayoutApply({ existingLayouts, existingPositions, layouts: parsed.layouts });

  await db.updateCourse(env.DB, courseId, { udisc_url: resolvedUrl, udisc_course_id: parsed.udisc_course_id });
  const newPositions = plan.positions.filter((pos) => {
    return !existingPositions.some((row) => row.kind === pos.kind && row.label.toLowerCase() === pos.label.toLowerCase());
  });
  for (const pos of newPositions) {
    await db.createPosition(env.DB, { ...pos, course_id: courseId });
  }
  for (const layout of plan.layouts) {
    if (layout.action === "update") {
      // A distinct replacement layout need not have the same hole count as the regional template.
      await db.updateLayout(env.DB, layout.layoutId, {
        name: layout.name,
        holes: layout.holes,
        total_par: layout.total_par,
        ...(layout.replacesTemplate ? { expected_holes: null } : {}),
      });
    } else {
      await db.createLayout(env.DB, { course_id: courseId, name: layout.name, holes: layout.holes, total_par: layout.total_par });
    }
  }
  return plan;
}

async function readUdiscImportRow(database: Env["DB"], courseId: number): Promise<UdiscImportRow | null> {
  try {
    return (await database.prepare("SELECT * FROM udisc_layout_imports WHERE course_id = ?").bind(courseId).first<UdiscImportRow>()) ?? null;
  } catch {
    return null;
  }
}

async function bestEffortUpsertUdiscImport(
  database: Env["DB"],
  row: Parameters<typeof upsertUdiscImport>[1],
): Promise<void> {
  try {
    await upsertUdiscImport(database, row);
  } catch {
    /* optional in tests that omit 0030_udisc_layout_imports */
  }
}

export async function hydrateCourseFromUdiscOnDemand(
  env: Env,
  course: ImportCourse,
): Promise<{ action: "imported" | "skipped" | "failed"; udisc_url?: string; layouts?: number; mapped?: boolean }> {
  const prior = await readUdiscImportRow(env.DB, course.id);
  const explicitUrl = normalizeUdiscCourseUrl(course.udisc_url) || knownUdiscUrl(course);
  if (prior) {
    if (prior.status === "imported" || prior.status === "skipped" || prior.status === "no_layouts") {
      return { action: "skipped" };
    }
    if (prior.status === "no_url" && prior.error === UDISC_LOCAL_MISS && !explicitUrl) {
      return { action: "skipped" };
    }
  }

  const now = Date.now();
  let resolved = explicitUrl;
  if (!resolved) {
    const fromApi = await searchUdiscCourseApi(course, ON_DEMAND_UDISC_FETCH);
    if (fromApi && fromApi !== "fetch_failed") {
      resolved = fromApi;
    } else {
      const fromBox = await searchUdiscDirectoryBox(course, ON_DEMAND_UDISC_FETCH);
      if (fromBox && fromBox !== "fetch_failed") {
        resolved = fromBox;
      } else {
        const hadFetchFailure = fromApi === "fetch_failed" || fromBox === "fetch_failed";
        if (!hadFetchFailure) {
          await bestEffortUpsertUdiscImport(env.DB, {
            course_id: course.id,
            status: "no_url",
            attempts: UDISC_IMPORT_MAX_ATTEMPTS,
            attempted_at: now,
            finished_at: now,
            error: UDISC_LOCAL_MISS,
          });
        }
        return { action: hadFetchFailure ? "failed" : "skipped" };
      }
    }
  }

  let html: string;
  try {
    html = await safeFetch(resolved, ["udisc.com"], ON_DEMAND_UDISC_FETCH);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("fetch_failed_404")) {
      await bestEffortUpsertUdiscImport(env.DB, {
        course_id: course.id,
        status: "no_url",
        udisc_url: resolved,
        attempts: UDISC_IMPORT_MAX_ATTEMPTS,
        attempted_at: now,
        finished_at: now,
        error: "fetch_failed_404",
      });
      return { action: "skipped" };
    }
    return { action: "failed" };
  }

  const parsed = parseUdiscLayouts(html, resolved);
  const attempts = (prior?.attempts ?? 0) + 1;
  if (!parsed.layouts.length) {
    await db.updateCourse(env.DB, course.id, { udisc_url: resolved, udisc_course_id: parsed.udisc_course_id });
    await bestEffortUpsertUdiscImport(env.DB, {
      course_id: course.id,
      status: "no_layouts",
      udisc_url: resolved,
      attempts,
      attempted_at: now,
      finished_at: now,
      error: "no_layouts",
    });
    try { await bustCourseCatalogCache(course.id); } catch { /* cache bust is best-effort */ }
    return { action: "skipped" };
  }

  const plan = await applyParsedUdiscLayouts(env, course.id, resolved, parsed);
  await bestEffortUpsertUdiscImport(env.DB, {
    course_id: course.id,
    status: "imported",
    udisc_url: resolved,
    layouts_imported: plan.layouts.length,
    mapped: plan.mapped ? 1 : 0,
    attempts,
    attempted_at: now,
    finished_at: now,
  });
  try { await bustCourseCatalogCache(course.id); } catch { /* cache bust is best-effort */ }
  return {
    action: "imported",
    udisc_url: resolved,
    layouts: plan.layouts.length,
    mapped: plan.mapped,
  };
}

async function importOneCourse(
  env: Env,
  now: number,
  next: ImportCourse,
  courses: ImportCourse[],
  indexUrls: string[],
): Promise<UdiscLayoutImportTick> {
  const prior = (await listUdiscImports(env.DB).catch(() => [])) as ImportAttempt[];
  const attempts = ((prior.find((row) => row.course_id === next.id)?.attempts ?? 0) + 1);
  try {
    let resolved = await resolveUdiscUrl(next, indexUrls);
    if (!resolved) {
      await upsertUdiscImport(env.DB, {
        course_id: next.id,
        status: "no_url",
        attempts: UDISC_IMPORT_MAX_ATTEMPTS,
        attempted_at: now,
        finished_at: now,
        error: "no_udisc_url",
      });
      return {
        action: "skipped",
        remaining: unmappedCount(courses) - (isMapped(next) ? 0 : 1),
        course_id: next.id,
        name: next.name,
        error: "no_udisc_url",
      };
    }

    let html: string;
    try {
      html = await safeFetch(resolved, ["udisc.com"], UDISC_FETCH);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("fetch_failed_404")) {
        if (!indexUrls.length) indexUrls.push(...(await fetchUdiscIndexUrls()));
        const fresh = pickUdiscSearchMatch(next, indexUrls);
        if (fresh && fresh !== resolved) {
          resolved = fresh;
          html = await safeFetch(resolved, ["udisc.com"], UDISC_FETCH);
        } else {
          await upsertUdiscImport(env.DB, {
            course_id: next.id,
            status: "no_url",
            udisc_url: resolved,
            attempts: UDISC_IMPORT_MAX_ATTEMPTS,
            attempted_at: now,
            finished_at: now,
            error: "fetch_failed_404",
          });
          return {
            action: "skipped",
            remaining: unmappedCount(courses) - (isMapped(next) ? 0 : 1),
            course_id: next.id,
            name: next.name,
            udisc_url: resolved,
            error: "fetch_failed_404",
          };
        }
      } else {
        throw error;
      }
    }

    const parsed = parseUdiscLayouts(html, resolved);
    if (!parsed.layouts.length) {
      await db.updateCourse(env.DB, next.id, { udisc_url: resolved, udisc_course_id: parsed.udisc_course_id });
      await upsertUdiscImport(env.DB, {
        course_id: next.id,
        status: "no_layouts",
        udisc_url: resolved,
        attempts,
        attempted_at: now,
        finished_at: now,
        error: "no_layouts",
      });
      return {
        action: "skipped",
        remaining: unmappedCount(courses) - (isMapped(next) ? 0 : 1),
        course_id: next.id,
        name: next.name,
        udisc_url: resolved,
        error: "no_layouts",
      };
    }

    const plan = await applyParsedUdiscLayouts(env, next.id, resolved, parsed);

    await upsertUdiscImport(env.DB, {
      course_id: next.id,
      status: "imported",
      udisc_url: resolved,
      layouts_imported: plan.layouts.length,
      mapped: plan.mapped ? 1 : 0,
      attempts,
      attempted_at: now,
      finished_at: now,
    });
    return {
      action: "imported",
      remaining: Math.max(0, unmappedCount(courses) - (plan.mapped && !isMapped(next) ? 1 : 0)),
      course_id: next.id,
      name: next.name,
      udisc_url: resolved,
      layouts: plan.layouts.length,
      mapped: plan.mapped,
    };
  } catch (error) {
    const message = error instanceof ImportError ? error.message : error instanceof Error ? error.message : String(error);
    const exhausted = attempts >= UDISC_IMPORT_MAX_ATTEMPTS || message.includes("fetch_failed_404");
    await upsertUdiscImport(env.DB, {
      course_id: next.id,
      status: exhausted ? "no_url" : "failed",
      udisc_url: normalizeUdiscCourseUrl(next.udisc_url),
      attempts: exhausted ? UDISC_IMPORT_MAX_ATTEMPTS : attempts,
      attempted_at: now,
      error: message.slice(0, 500),
      finished_at: exhausted ? now : null,
    });
    return {
      action: exhausted ? "skipped" : "failed",
      remaining: unmappedCount(courses),
      course_id: next.id,
      name: next.name,
      error: message,
    };
  }
}

function unmappedCount(courses: ImportCourse[]): number {
  return courses.filter((course) => !isMapped(course)).length;
}

async function finish(env: Env, now: number, tick: UdiscLayoutImportTick): Promise<UdiscLayoutImportTick> {
  try {
    await recordUdiscImportTick(env.DB, {
      last_course_id: tick.course_id ?? null,
      last_status: tick.action,
      last_name: tick.name ?? null,
      last_error: tick.error ?? null,
      last_run_at: now,
    });
  } catch {
    /* progress table is best-effort */
  }
  if (tick.action === "imported" || tick.action === "hydrated") {
    try { await bustCourseCatalogCache(tick.course_id ?? null); } catch { /* cache bust is best-effort */ }
  }
  return tick;
}

async function persistAttachedUrls(env: Env, rows: { id: number; udisc_url: string }[]): Promise<number> {
  await db.updateCourseUdiscUrls(env.DB, rows);
  return rows.length;
}

async function searchNearbyUdisc(
  course: ImportCourse,
  fetchOpts: { maxBytes?: number; timeoutMs?: number } = UDISC_FETCH,
): Promise<string | null | "fetch_failed"> {
  const fromBox = await searchUdiscDirectoryBox(course, fetchOpts);
  if (typeof fromBox === "string" && fromBox !== "fetch_failed") return fromBox;
  const fromApi = await searchUdiscCourseApi(course, fetchOpts);
  if (typeof fromApi === "string" && fromApi !== "fetch_failed") return fromApi;
  if (fromBox === "fetch_failed" && fromApi === "fetch_failed") return "fetch_failed";
  return null;
}

async function searchUdiscDirectoryBox(
  course: ImportCourse,
  fetchOpts: { maxBytes?: number; timeoutMs?: number } = UDISC_FETCH,
): Promise<string | null | "fetch_failed"> {
  const lat = Number(course.lat);
  const lng = Number(course.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let html: string;
  try {
    html = await safeFetch(udiscIndexUrl({ lat, lng }, UDISC_LOCAL_MILES, 1), ["udisc.com"], fetchOpts);
  } catch {
    return "fetch_failed";
  }
  return pickLocalDirectoryMatch(course, parseUdiscDirectoryHits(html));
}

async function searchUdiscCourseApi(
  course: ImportCourse,
  fetchOpts: { maxBytes?: number; timeoutMs?: number } = UDISC_FETCH,
): Promise<string | null | "fetch_failed"> {
  const term = String(course.name || "").trim();
  if (!term) return null;
  let text: string;
  try {
    text = await safeFetch(udiscCourseSearchUrl(term), ["udisc.com"], fetchOpts);
  } catch {
    return "fetch_failed";
  }
  try {
    return pickLocalDirectoryMatch(course, parseUdiscCourseSearch(JSON.parse(text)));
  } catch {
    return null;
  }
}

async function fetchUdiscIndexUrls(): Promise<string[]> {
  const seen = new Set<string>();
  const urls: string[] = [];
  const sources = [
    (page: number) => udiscIndexUrl(CLUB_ORIGIN, DAY_TRIP_MILES, page),
    (page: number) => udiscNcIndexUrl(page),
  ];
  for (const source of sources) {
    for (let page = 1; page <= UDISC_INDEX_PAGES; page += 1) {
      try {
        const html = await safeFetch(source(page), ["udisc.com"], UDISC_FETCH);
        const pageUrls = parseUdiscCourseUrls(html);
        let fresh = 0;
        for (const url of pageUrls) {
          if (seen.has(url)) continue;
          seen.add(url);
          urls.push(url);
          fresh += 1;
        }
        if (page > 1 && fresh === 0) break;
      } catch {
        break;
      }
    }
  }
  return urls;
}

async function resolveUdiscUrl(course: ImportCourse, indexUrls: string[]): Promise<string | null> {
  const existing = normalizeUdiscCourseUrl(course.udisc_url) || knownUdiscUrl(course);
  if (existing) return existing;
  if (!indexUrls.length) indexUrls.push(...(await fetchUdiscIndexUrls()));
  return pickUdiscSearchMatch(course, indexUrls);
}
