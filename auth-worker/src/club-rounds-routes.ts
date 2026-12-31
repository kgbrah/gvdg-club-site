// Self-organizing CASUAL rounds (no admin event): a member or open-play player starts a round on a
// course layout and gets a short code; cardmates join with the code, anyone on the round can add
// walk-on guests, and everyone on it keeps score on one shared card. Reuses the LiveEventDO (keyed
// "round:<code>") and its scoring/leaderboard. Round control + scoring bind writes to the
// Worker-injected identity (member JWT or open-play JWT). The creator manages spectator access.
// Casual finalize does not write D1 event results.

import type { Env } from "./env.js";
import * as db from "./db.js";
import { requireAuth, requireRoundActor } from "./authz.js";
import { getMember } from "./roster.js";
import { withMemberPhotos } from "./profile-photo.js";
import { json, readJson } from "./http.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import { asInt, asStr } from "./input.js";
import { holesForPutting, isLiveFormatError, normalizeLiveScoringConfig, type LiveScoringConfig } from "./live-format.js";
import { mintOpenPlaySession } from "./open-play.js";
import { weatherLocationForCourse } from "./weather.js";
import { buildCasualArchiveSnapshot, shouldUseCasualArchive } from "./casual-archive.js";
import { liveHolesWithPins, overlayLiveSnapshot, submitLiveMapMark } from "./course-map-marks-routes.js";
import { cardFromMine, handleThrowClips } from "./throw-clip-routes.js";
import { handleRoundMessages } from "./round-message-routes.js";
import { archivedRoundActor, readRoundSharing, resolveWatchRound, roundViewerAccess, socketRequest, spectatorScorecard, spectatorSnapshot, watchKey } from "./spectator-access.js";
import { dropLiveRound, noteLiveRound } from "./course-traffic.js";
import { sanitizeProfilePhoto } from "./profile-photo.js";
import { generateCasualBlogPost } from "./blog-routes.js";

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // unambiguous (no 0/O/1/I/L)
function genCode(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

/** Blank means "make one". A typed code must be 4–12 letters or numbers after stripping spaces. */
export function normalizeRoundCode(value: unknown): { code: string } | { error: "invalid_code" } | null {
  if (value == null || String(value).trim() === "") return null;
  const code = String(value).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return { error: "invalid_code" };
  return { code };
}
function roundStub(env: Env, code: string): DurableObjectStub {
  return env.LIVE.get(env.LIVE.idFromName("round:" + code));
}

function asSnapshotRecord(snapshot: unknown): Record<string, unknown> {
  return snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) ? snapshot as Record<string, unknown> : {};
}

async function readDoSnapshot(stub: DurableObjectStub): Promise<{ status: number; snapshot: unknown }> {
  try {
    const live = await stub.fetch("https://do/snapshot");
    const snapshot = await live.json().catch(() => ({}));
    return { status: live.status, snapshot };
  } catch {
    return { status: 502, snapshot: {} };
  }
}

async function isOnLiveCard(stub: DurableObjectStub, actor: string): Promise<boolean> {
  const response = await stub.fetch("https://do/mine", { headers: { "X-Auth-Member": actor } }).catch(() => null);
  const data = response?.ok ? asSnapshotRecord(await response.json().catch(() => null)) : {};
  return data.cardId != null && Number.isInteger(data.playerIndex);
}

async function overlayOrRaw(env: Env, snapshot: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    return await overlayLiveSnapshot(env, snapshot);
  } catch {
    return snapshot;
  }
}

/** Prefer a real live/final DO card. Otherwise rebuild the public replay from durable casual results. */
async function casualWatchSnapshot(env: Env, stub: DurableObjectStub, code: string): Promise<{ body: Record<string, unknown>; status: number }> {
  const live = await readDoSnapshot(stub);
  const raw = asSnapshotRecord(live.snapshot);
  if (shouldUseCasualArchive(raw)) {
    try {
      const archived = await buildCasualArchiveSnapshot(env.DB, code);
      if (archived) return { body: await overlayOrRaw(env, archived as Record<string, unknown>), status: 200 };
    } catch {
      // Durable results missed; fall through to whatever the DO returned.
    }
  }
  const body = await overlayOrRaw(env, raw);
  const status = String(body.status || "");
  return { body, status: status === "live" || status === "final" ? 200 : live.status };
}

async function roundCodeTaken(env: Env, code: string): Promise<boolean> {
  if (await readRoundSharing(env.DB, code)) return true;
  const archived = await db.listCasualRoundResults(env.DB, code);
  if (archived) return true;
  try {
    const live = await roundStub(env, code).fetch("https://do/snapshot");
    const snap = await live.json().catch(() => ({})) as { status?: string };
    return snap.status === "live" || snap.status === "final";
  } catch {
    return true;
  }
}
async function proxy(stub: DurableObjectStub, path: string, init: RequestInit | undefined, origin: string | null): Promise<Response> {
  const r = await stub.fetch("https://do" + path, init);
  return json(await r.json().catch(() => ({})), r.status, origin);
}

export async function handleCasualRounds(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
  ctx?: ExecutionContext,
): Promise<Response | null> {
  const linked = seg[0] === "watch-round";
  if (linked) {
    const view = seg[1];
    if (method !== "GET" || (view && !["ws", "clips", "messages", "results"].includes(view))) {
      return json({ error: "not_found" }, 404, origin);
    }
    const key = view === "ws" ? socketRequest(request).key : watchKey(request);
    const code = await resolveWatchRound(env.DB, key);
    if (!code) return json({ error: "not_found" }, 404, origin);
    seg = view === "results" ? ["rounds", code, "results"] : ["rounds", code, "live", ...seg.slice(1)];
  } else if (seg[0] !== "rounds") return null;

  if (method === "POST" && seg[1] === "open-play" && seg.length === 2) {
    return mintOpenPlaySession(request, env, origin);
  }

  // POST /rounds — a member or open-play player starts a casual round on a layout; returns the share code.
  if (method === "POST" && seg.length === 1) {
    const actor = await requireRoundActor(request, env);
    if (!actor) return json({ error: "unauthorized" }, 401, origin);
    const createKey = actor.kind === "open" ? "round-create-op:" + actor.sub : "round-create:" + actor.sub;
    const createLimit = actor.kind === "open" ? 5 : 10;
    const createWindow = actor.kind === "open" ? 3600 : 60;
    if (await kvRateLimited(env, createKey, createLimit, createWindow)) return json({ error: "rate_limited" }, 429, origin);
    const b = (await readJson(request)) ?? {};
    const layoutId = asInt(b.layout_id);
    if (layoutId == null && (b.liveScoringConfig as { scoringStyle?: unknown } | undefined)?.scoringStyle !== "putting" && (b.live_scoring_config as { scoringStyle?: unknown } | undefined)?.scoringStyle !== "putting") {
      return json({ error: "invalid_request" }, 400, origin);
    }
    let liveScoringConfig: LiveScoringConfig;
    try {
      liveScoringConfig = normalizeLiveScoringConfig(b.liveScoringConfig ?? b.live_scoring_config);
    } catch (error) {
      if (isLiveFormatError(error)) return json({ error: "invalid_live_scoring_config" }, 400, origin);
      throw error;
    }
    if (layoutId == null && liveScoringConfig.scoringStyle !== "putting") return json({ error: "invalid_request" }, 400, origin);
    const holes = liveScoringConfig.scoringStyle === "putting"
      ? holesForPutting(liveScoringConfig)
      : await liveHolesWithPins(env, layoutId);
    if (!holes.length) return json({ error: "no_layout_holes" }, 400, origin);
    const requested = normalizeRoundCode(b.code ?? b.round_code);
    if (requested && "error" in requested) return json({ error: "invalid_code" }, 400, origin);
    let code = requested && "code" in requested ? requested.code : "";
    if (code) {
      if (await roundCodeTaken(env, code)) return json({ error: "code_taken" }, 409, origin);
    } else {
      for (let attempt = 0; attempt < 5 && !code; attempt += 1) {
        const candidate = genCode();
        if (!(await roundCodeTaken(env, candidate))) code = candidate;
      }
      if (!code) return json({ error: "start_failed" }, 503, origin);
    }
    const layout = layoutId != null
      ? ((await db.getLayout(env.DB, layoutId)) as { name?: string | null; course_id?: number | null } | null)
      : null;
    const course = layout?.course_id != null ? ((await db.getCourse(env.DB, layout.course_id)) as { name?: string | null; udisc_course_id?: string | null; lat?: number | null; lng?: number | null } | null) : null;
    const weatherLocation = weatherLocationForCourse(course, layout); // null unless the course has coords
    const pairLabel = asStr(b.pairLabel, 40) ?? asStr(b.pair_label, 40) ?? asStr(b.team, 40);
    const initialPlayer = { memberId: actor.sub, name: actor.name, ...(pairLabel ? { team: pairLabel } : {}) };
    const seeded = await withMemberPhotos(env.ROSTER, [initialPlayer]);
    const r = await roundStub(env, code).fetch("https://do/start", {
      method: "POST",
      body: JSON.stringify({ casual: true, roundCode: code, courseId: layout?.course_id ?? null, layoutId, createdBy: actor.sub, courseName: course?.name ?? null, layoutName: layout?.name ?? null, udiscCourseId: course?.udisc_course_id ?? null, weatherLocation, holes, players: seeded, liveScoringConfig, startedAt: new Date().toISOString() }),
    });
    if (r.status === 409) return json({ error: "code_taken" }, 409, origin);
    if (r.status !== 200) return json({ error: "start_failed" }, 502, origin);
    await noteLiveRound(env, {
      key: "round:" + code,
      course_id: layout?.course_id ?? null,
      course_name: course?.name ?? null,
      layout_name: layout?.name ?? null,
      lat: course?.lat ?? null,
      lng: course?.lng ?? null,
      started_at: new Date().toISOString(),
    });
    return json({ code }, 201, origin);
  }

  const code = (seg[1] || "").toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return json({ error: "not_found" }, 404, origin);
  const stub = roundStub(env, code);
  const sub = seg[2];

  async function viewer(actor: string | null) {
    const key = watchKey(request);
    const access = await roundViewerAccess(env.DB, code, key);
    if (access.allowed || !actor || key !== null) return { ...access, publicMedia: access.allowed };
    const onCard = await isOnLiveCard(stub, actor) || (await archivedRoundActor(env.DB, code, actor)).onCard;
    return { ...access, allowed: onCard, publicMedia: false };
  }

  if (method === "GET" && sub === "live" && !seg[3]) {
    const actor = await requireRoundActor(request, env);
    const access = await viewer(actor?.sub ?? null);
    if (!access.allowed) return json({ error: "not_found" }, 404, origin);
    const watched = await casualWatchSnapshot(env, stub, code);
    return json({ ...spectatorSnapshot(watched.body, access.includeMarked, watchKey(request) !== null), viewerAudience: access.visibility, observedAt: watched.body.observedAt ?? Date.now() }, watched.status, origin);
  }
  if (method === "GET" && sub === "live" && seg[3] === "ws") {
    const { identity, headers, expiry } = socketRequest(request);
    const actor = await requireRoundActor(identity, env);
    if (actor) {
      headers.set("X-Auth-Member", actor.sub);
      if (expiry !== null) headers.set("X-Auth-Expires", String(expiry));
    }
    headers.set("X-Round-Code", code);
    return stub.fetch("https://do/ws", { headers });
  }

  if (sub === "live" && seg[3] === "clips" && method === "GET") {
    const actor = await requireRoundActor(request, env);
    const access = await viewer(actor?.sub ?? null);
    return handleThrowClips({
      request, env, origin, method, scope: "round", scopeKey: code, tail: seg.slice(4),
      authMember: actor?.sub ?? null, card: null, roundAccess: access.allowed, publicMedia: access.publicMedia, linked: linked || watchKey(request) !== null,
    });
  }

  if (sub === "live" && seg[3] === "messages") {
    const actor = await requireRoundActor(request, env);
    const access = await viewer(actor?.sub ?? null);
    if (!access.allowed || (method === "POST" && watchKey(request) !== null)) return json({ error: "not_found" }, 404, origin);
    const snapRes = await stub.fetch("https://do/snapshot");
    const snap = await snapRes.json().catch(() => ({})) as { status?: string };
    const onCard = method === "POST" && actor ? await isOnLiveCard(stub, actor.sub) : false;
    return handleRoundMessages({
      request, env, origin, method, scope: "round", scopeKey: code, live: snap.status === "live",
      onCard, serverName: actor?.name ?? "",
    });
  }

  if (method === "GET" && sub === "results") {
    const actor = await requireRoundActor(request, env);
    const access = await viewer(actor?.sub ?? null);
    if (!access.allowed) return json({ error: "not_found" }, 404, origin);
    const data = await db.listCasualRoundResults(env.DB, code);
    if (!data) return json({ error: "not_found" }, 404, origin);
    const { created_by: _cb, ...round } = data.round as Record<string, unknown>;
    const results = (data.results as Record<string, unknown>[]).map(({ member_id: _m, ...rest }) => ({
      ...rest, scorecard: spectatorScorecard(rest.scorecard, access.includeMarked),
    }));
    return json({ round: watchKey(request) !== null ? { ...round, round_code: null } : round, results }, 200, origin);
  }

  if (method === "POST" && sub === "cancel") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    const member = await getMember(env.ROSTER, claims.sub);
    if (member?.isAdmin !== true) return json({ error: "forbidden" }, 403, origin);
    return proxy(stub, "/cancel", { method: "POST", headers: { "X-Auth-Member": claims.sub, "X-Auth-Admin": "true" } }, origin).then(async (response) => {
      if (response.status === 200) {
        await dropLiveRound(env, "round:" + code);
        try { await env.DB.prepare("DELETE FROM casual_round_sharing WHERE round_code = ?").bind(code).run(); } catch { /* optional */ }
      }
      return response;
    });
  }

  if (method === "POST" && sub === "reopen") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    const member = await getMember(env.ROSTER, claims.sub);
    if (member?.isAdmin !== true) return json({ error: "forbidden" }, 403, origin);
    const r = await stub.fetch("https://do/reopen", { method: "POST", headers: { "X-Auth-Member": claims.sub, "X-Auth-Admin": "true" }, body: "{}" });
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (r.status === 200) {
      await noteLiveRound(env, {
        key: "round:" + code,
        course_id: asInt(data.courseId),
        course_name: typeof data.courseName === "string" ? data.courseName : null,
        layout_name: typeof data.layoutName === "string" ? data.layoutName : null,
        lat: null,
        lng: null,
        started_at: typeof data.startedAt === "string" && data.startedAt ? data.startedAt : new Date().toISOString(),
      });
    }
    return json(data, r.status, origin);
  }

  // Everything else needs a round actor (member or open-play). The DO binds the write to this identity.
  const actor = await requireRoundActor(request, env);
  if (!actor) return json({ error: "unauthorized" }, 401, origin);
  const hdr = { "X-Auth-Member": actor.sub };

  if (method === "POST" && sub === "join") {
    if (await kvRateLimited(env, "round-join:" + actor.sub, 60, 60)) return json({ error: "rate_limited" }, 429, origin);
    const member = actor.kind === "member" ? await getMember(env.ROSTER, actor.sub) : null;
    return proxy(stub, "/join", { method: "POST", headers: hdr, body: JSON.stringify({ name: actor.name, photo: sanitizeProfilePhoto(member?.photo) }) }, origin);
  }
  if (method === "POST" && (sub === "join-approve" || sub === "join-decline")) {
    if (await kvRateLimited(env, "round-join-approve:" + actor.sub, 30, 60)) return json({ error: "rate_limited" }, 429, origin);
    const b = (await readJson(request)) ?? {};
    const id = asStr(b.id, 80);
    if (!id) return json({ error: "not_found" }, 404, origin);
    const path = sub === "join-approve" ? "/approve-join" : "/decline-join";
    return proxy(stub, path, { method: "POST", headers: hdr, body: JSON.stringify({ id }) }, origin);
  }
  if (method === "POST" && sub === "guest") {
    if (await kvRateLimited(env, "round-guest:" + actor.sub, 30, 60)) return json({ error: "rate_limited" }, 429, origin); // cap walk-on spam → DO/snapshot bloat
    const b = (await readJson(request)) ?? {};
    // In doubles the guest needs a pair label (each doubles player must have a team); accept it at add-time.
    const team = asStr(b.pairLabel, 40) ?? asStr(b.pair_label, 40) ?? asStr(b.team, 40);
    return proxy(stub, "/guest", { method: "POST", headers: hdr, body: JSON.stringify({ name: b.name, team }) }, origin);
  }
  if (method === "POST" && sub === "remove") {
    // Drop a player from the round (accidental join, left early, or no-show). The DO authorizes from the
    // injected member identity (admin or same-card); index+name target the player (name guards a stale index).
    if (await kvRateLimited(env, "round-remove:" + actor.sub, 30, 60)) return json({ error: "rate_limited" }, 429, origin);
    const b = (await readJson(request)) ?? {};
    return proxy(stub, "/remove", { method: "POST", headers: hdr, body: JSON.stringify({ index: b.index, name: b.name }) }, origin);
  }
  if (method === "POST" && sub === "pairs") {
    if (await kvRateLimited(env, "round-pairs:" + actor.sub, 60, 60)) return json({ error: "rate_limited" }, 429, origin);
    const member = actor.kind === "member" ? await getMember(env.ROSTER, actor.sub) : null;
    const b = (await readJson(request)) ?? {};
    return proxy(stub, "/pairs", {
      method: "POST",
      headers: { ...hdr, "X-Auth-Admin": String(member?.isAdmin === true) },
      body: JSON.stringify({ assignments: b.assignments, pairs: b.pairs }),
    }, origin);
  }
  if (method === "POST" && sub === "finalize") {
    // Anyone on the card may finalize when the whole card agrees. The force override (finalize past a
    // not-fully-agreed board) is admin-only, so only look up admin status when force is actually requested.
    const b = (await readJson(request)) ?? {};
    const force = b.force === true || new URL(request.url).searchParams.get("force") === "1";
    let admin = false;
    if (force && actor.kind === "member") { const m = await getMember(env.ROSTER, actor.sub); admin = m?.isAdmin === true; }
    const response = await proxy(stub, "/finalize", { method: "POST", headers: { ...hdr, "X-Auth-Admin": String(admin) }, body: JSON.stringify({ force }) }, origin);
    if (response.status === 200) {
      await dropLiveRound(env, "round:" + code);
      const blogJob = generateCasualBlogPost(env, code, { useAi: true, notify: true, ctx }).catch(() => {});
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(blogJob);
    }
    return response;
  }
  if (sub === "live" && seg[3] === "sharing" && (method === "GET" || method === "PUT")) {
    if (method === "PUT" && await kvRateLimited(env, "round-sharing:" + actor.sub, 20, 60)) return json({ error: "rate_limited" }, 429, origin);
    const body = method === "PUT" ? JSON.stringify((await readJson(request, 1024)) ?? {}) : undefined;
    return proxy(stub, "/sharing", { method, headers: { ...hdr, "X-Round-Code": code }, body }, origin);
  }
  if (sub === "live" && method === "GET" && seg[3] === "mine") {
    const r = await stub.fetch("https://do/mine", { headers: hdr });
    const snapshot = await r.json().catch(() => ({}));
    return json(await overlayLiveSnapshot(env, snapshot as Record<string, unknown>), r.status, origin);
  }
  if (sub === "live" && method === "POST" && seg[3] === "score") {
    if (await kvRateLimited(env, "live:" + actor.sub, 180, 60)) return json({ error: "rate_limited" }, 429, origin);
    const b = (await readJson(request)) ?? {};
    const r = await stub.fetch("https://do/score", { method: "POST", headers: { ...hdr, "X-Auth-Admin": "false" }, body: JSON.stringify(b) });
    return json(await r.json().catch(() => ({})), r.status, origin);
  }
  if (sub === "live" && method === "POST" && seg[3] === "finish-card") {
    if (await kvRateLimited(env, "live-finish:" + actor.sub, 30, 60)) return json({ error: "rate_limited" }, 429, origin);
    const b = (await readJson(request)) ?? {};
    const r = await stub.fetch("https://do/finish-card", { method: "POST", headers: hdr, body: JSON.stringify({ playerIndex: b.playerIndex, recovery: b.recovery }) });
    const data = (await r.json().catch(() => ({}))) as { status?: unknown };
    if (r.status === 200 && data?.status === "final") {
      await dropLiveRound(env, "round:" + code);
      const blogJob = generateCasualBlogPost(env, code, { useAi: true, notify: true, ctx }).catch(() => {});
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(blogJob);
    }
    return json(data, r.status, origin);
  }
  if (sub === "live" && method === "POST" && seg[3] === "location") {
    if (await kvRateLimited(env, "live-loc:" + actor.sub, 30, 60)) return json({ error: "rate_limited" }, 429, origin);
    const b = (await readJson(request)) ?? {};
    const member = actor.kind === "member" ? await getMember(env.ROSTER, actor.sub) : null;
    const r = await stub.fetch("https://do/location", { method: "POST", headers: hdr, body: JSON.stringify({ ...b, photo: sanitizeProfilePhoto(member?.photo) }) });
    return json(await r.json().catch(() => ({})), r.status, origin);
  }
  if (sub === "live" && method === "POST" && seg[3] === "throws") {
    if (await kvRateLimited(env, "live-throws:" + actor.sub, 60, 60)) return json({ error: "rate_limited" }, 429, origin);
    const b = (await readJson(request)) ?? {};
    const r = await stub.fetch("https://do/throws", { method: "POST", headers: { ...hdr, "X-Auth-Admin": "false" }, body: JSON.stringify(b) });
    return json(await r.json().catch(() => ({})), r.status, origin);
  }
  if (sub === "live" && method === "POST" && seg[3] === "map-mark") {
    const b = (await readJson(request)) ?? {};
    const mineRes = await stub.fetch("https://do/mine", { headers: hdr });
    const mine = await mineRes.json().catch(() => ({})) as Record<string, unknown>;
    if (mineRes.status !== 200) return json(mine, mineRes.status, origin);
    if (mine.cardId == null || !Number.isInteger(mine.playerIndex)) return json({ error: "not_on_card" }, 403, origin);
    return submitLiveMapMark({
      env,
      origin,
      memberId: actor.sub,
      roundCode: code,
      snapshot: {
        status: typeof mine.status === "string" ? mine.status : undefined,
        layoutId: mine.layoutId as number | null,
        courseId: mine.courseId as number | null,
        eventId: mine.eventId as number | null,
        holes: Array.isArray(mine.holes) ? mine.holes as { hole: number }[] : [],
        players: [{ memberId: actor.sub }],
      },
      body: b,
      overlay: async (patch) => {
        await stub.fetch("https://do/map-overlay", {
          method: "POST",
          headers: hdr,
          body: JSON.stringify(patch),
        });
      },
    });
  }
  if (sub === "live" && seg[3] === "clips") {
    const mineRes = await stub.fetch("https://do/mine", { headers: hdr });
    const mine = await mineRes.json().catch(() => ({}));
    return handleThrowClips({
      request, env, origin, method, scope: "round", scopeKey: code, tail: seg.slice(4),
      authMember: actor.sub, card: cardFromMine(mineRes.status, mine),
    });
  }
  return json({ error: "not_found" }, 404, origin);
}
