import { CLUB_ORIGIN, normalizeCourseName } from "./imports/nearby-courses.js";

import { normalizeUdiscCourseUrl, udiscSlugName, type UdiscDirectoryHit } from "./imports/udisc.js";

import { haversineMiles } from "./distance.js";

export const UDISC_IMPORT_MAX_ATTEMPTS = 3;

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

export function isMapped(course: ImportCourse): boolean {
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
