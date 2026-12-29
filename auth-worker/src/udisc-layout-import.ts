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

import { CLUB_ORIGIN, DAY_TRIP_MILES } from "./imports/nearby-courses.js";

import { normalizeUdiscCourseUrl, type UdiscLayout } from "./imports/udisc.js";

import type { PositionInput } from "./db-courses.js";

import { bustCourseCatalogCache } from "./course-catalog-cache.js";

import {
  UDISC_IMPORT_MAX_ATTEMPTS,
  UDISC_LOCAL_MILES,
  UDISC_LOCAL_MISS,
  attachUdiscUrlsFromIndex,
  isMapped,
  knownUdiscUrl,
  pickLocalDirectoryMatch,
  pickLocalSearchCourses,
  pickNextUdiscImportCourse,
  pickUdiscSearchMatch,
  type ImportAttempt,
  type ImportCourse,
} from "./udisc-course-matching.js";

import { planUdiscLayoutApply, type LayoutApply } from "./udisc-layout-plan.js";

export {
  KNOWN_UDISC_URLS,
  UDISC_IMPORT_MAX_ATTEMPTS,
  UDISC_IMPORT_PRIORITY,
  UDISC_INHERIT_MILES,
  UDISC_LOCAL_MILES,
  UDISC_LOCAL_MISS,
  attachUdiscUrlsFromIndex,
  distinctiveTokens,
  expandMatchName,
  geoLabel,
  inheritMappedUdiscUrl,
  isNorthCarolinaCourse,
  knownUdiscUrl,
  localSearchRank,
  nameTokens,
  pickLocalDirectoryMatch,
  pickLocalSearchCourses,
  pickNextUdiscImportCourse,
  pickUdiscSearchMatch,
  placeState,
  scoreDirectoryHit,
  scoreUdiscUrl,
  tokenJaccard,
  urlMatchesCourse,
  type ImportAttempt,
  type ImportCourse,
} from "./udisc-course-matching.js";

export { isPlaceholderLayout, mergePositions, planUdiscLayoutApply, type LayoutApply } from "./udisc-layout-plan.js";

export const UDISC_LAYOUT_IMPORT_CRON = "*/15 * * * *";

export const UDISC_IMPORTS_PER_TICK = 4;

export const UDISC_LOCAL_SEARCHES_PER_TICK = 4;

const UDISC_FETCH = { maxBytes: 3_000_000, timeoutMs: 20_000 } as const;
export const ON_DEMAND_UDISC_FETCH = { maxBytes: 3_000_000, timeoutMs: 4_500 } as const;
const UDISC_INDEX_PAGES = 20;

export function isUdiscLayoutCron(cron: string): boolean {
  const value = cron.trim();
  return value === UDISC_LAYOUT_IMPORT_CRON || /^\*\/15\b/.test(value);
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
