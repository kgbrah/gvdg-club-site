import type { Env } from "./env.js";
import * as db from "./db.js";
import { adminGate, requireAuth } from "./authz.js";
import { getMember } from "./roster.js";
import { withMemberPhotos } from "./profile-photo.js";
import { json, readJson } from "./http.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import { asInt, asStr } from "./input.js";
import { holesForPutting, isLiveFormatError, normalizeLiveScoringConfigFromLegacy, type LiveScoringConfig } from "./live-format.js";
import { scoringState } from "./live-state.js";
import { ctpEligibleForStart, parseCtpAddon, registrationPaidEntry } from "./live-ctp.js";
import { assignCards, type PlayerState } from "./scoring.js";
import { weatherLocationForCourse } from "./weather.js";
import { playersMatch } from "./player-identity.js";
import { liveHolesWithPins, overlayLiveSnapshot, submitLiveMapMark } from "./course-map-marks-routes.js";
import { socketRequest, spectatorSnapshot } from "./spectator-access.js";
import { cardFromMine, handleThrowClips } from "./throw-clip-routes.js";
import { handleRoundMessages } from "./round-message-routes.js";
import { dropLiveRound, noteLiveRound } from "./course-traffic.js";
import { sanitizeProfilePhoto } from "./profile-photo.js";
import { recordAdminAudit } from "./admin-audit.js";
import { isTournament, type TournamentConfig } from "./tournament-routes.js";
import { generateEventBlogPost } from "./blog-routes.js";

type RosterPlayer = { memberId: string | null; name: string; division: string | null; startingHole: number | null; team: string | null };

/** Merge a live event's REGISTERED players with its manually-added (event_players) walk-ons into one roster
 *  so neither is dropped. Dedupe the same member (by member_id) and the same person (by name, including a
 *  guest token vs club member). Registrations are added first; a later club-member row with the same name
 *  replaces a guest so scoring uses the real member id. */
export function unionRosterPlayers(
  regs: readonly { member_id?: string | null; name?: string | null; division?: string | null; starting_hole?: number | null; team?: string | null }[],
  manual: readonly Record<string, unknown>[],
): RosterPlayer[] {
  const out: RosterPlayer[] = [];
  const seenMember = new Set<string>();
  const isGuest = (id: string | null) => Boolean(id && id.startsWith("g_"));
  const add = (p: RosterPlayer) => {
    if (p.memberId && seenMember.has(p.memberId)) return;
    const matchIdx = out.findIndex((existing) => playersMatch(existing.name, p.name));
    if (matchIdx >= 0) {
      const existing = out[matchIdx]!;
      if (isGuest(existing.memberId) && p.memberId && !isGuest(p.memberId)) {
        if (existing.memberId) seenMember.delete(existing.memberId);
        out[matchIdx] = p;
        if (p.memberId) seenMember.add(p.memberId);
      }
      return;
    }
    if (p.memberId) seenMember.add(p.memberId);
    out.push(p);
  };
  for (const r of regs) add({ memberId: r.member_id ?? null, name: String(r.name ?? "Player"), division: r.division ?? null, startingHole: r.starting_hole ?? null, team: r.team ?? null });
  for (const m of manual) add({ memberId: typeof m.member_id === "string" ? m.member_id : null, name: String(m.name ?? "Player"), division: typeof m.division === "string" ? m.division : null, startingHole: null, team: typeof m.team === "string" ? m.team : null });
  return out;
}

const LIVE_SCORE_IP_LIMIT = 180; // score writes per identity per minute (a card rarely exceeds a few)
const LIVE_LOCATION_LIMIT = 30; // GPS pings per identity per minute
const LIVE_THROWS_LIMIT = 60;

export async function startLiveEvent(
  env: Env,
  origin: string | null,
  eid: number,
  startBody: Record<string, unknown> = {},
): Promise<Response> {
  const stub = env.LIVE.get(env.LIVE.idFromName("event:" + eid));
  const ev = (await db.getEvent(env.DB, eid)) as (Record<string, unknown> & { status?: string | null; layout_id?: number | null; players?: Record<string, unknown>[] }) | null;
  if (!ev) return json({ error: "not_found" }, 404, origin);
  if (ev.status === "final") return json({ error: "round_already_final" }, 409, origin);
  if (ev.status === "live") return json({ error: "already_started" }, 409, origin);
  const eventConfig = (await db.getEventConfig(env.DB, eid)) as { live_scoring_config?: unknown; play_format?: unknown; ctp_fee_cents?: number | null } | null;
  let liveScoringConfig: LiveScoringConfig;
  try {
    liveScoringConfig = normalizeLiveScoringConfigFromLegacy({
      liveScoringConfig: startBody.liveScoringConfig,
      live_scoring_config: eventConfig?.live_scoring_config,
      play_format: eventConfig?.play_format,
      format: ev.format,
    });
  } catch (error) {
    if (isLiveFormatError(error)) return json({ error: "invalid_live_scoring_config" }, 400, origin);
    throw error;
  }
  const holes = liveScoringConfig.scoringStyle === "putting"
    ? holesForPutting(liveScoringConfig)
    : await liveHolesWithPins(env, ev.layout_id);
  if (!holes.length) return json({ error: "no_layout_holes" }, 400, origin);
  const evLayout = ev.layout_id != null ? ((await db.getLayout(env.DB, ev.layout_id)) as { name?: string | null; course_id?: number | null } | null) : null;
  const evCourse = evLayout?.course_id != null ? ((await db.getCourse(env.DB, evLayout.course_id)) as { name?: string | null; lat?: number | null; lng?: number | null } | null) : null;
  const weatherLocation = weatherLocationForCourse(evCourse, evLayout); // null unless the course has coords
  const rawRegs = (await db.listRegistrations(env.DB, eid)) as {
    member_id?: string;
    name?: string;
    division?: string | null;
    starting_hole?: number | null;
    team?: string | null;
    addons?: string | null;
    paid_entry?: number | boolean | null;
    waitlisted?: number | boolean | null;
  }[];
  const regs = isTournament(eventConfig as TournamentConfig | null)
    ? rawRegs.filter((row) => registrationPaidEntry(row) && Number(row.waitlisted) !== 1)
    : rawRegs;
  // Seed the round with BOTH registered players AND manually-added (event_players) walk-ons — nobody is
  // dropped regardless of how they were entered. (A registered player who was also manually added shows
  // once; the registration wins since it carries division / starting hole / check-in.)
  const roster = unionRosterPlayers(regs, Array.isArray(ev.players) ? ev.players : []);
  if (!roster.length) {
    return json({
      error: "empty_roster",
      message: "Add players in Registration before starting live scoring.",
    }, 400, origin);
  }
  const buyInRequired = (Number(eventConfig?.ctp_fee_cents) || 0) > 0;
  const enteredMemberIds = new Set(
    regs
      .filter((row) => row.member_id && parseCtpAddon(row.addons) && registrationPaidEntry(row))
      .map((row) => String(row.member_id)),
  );
  const players = await withMemberPhotos(env.ROSTER, roster.map((player) => ({
    ...player,
    ctpEligible: ctpEligibleForStart({ buyInRequired, memberId: player.memberId, enteredMemberIds }),
  })));
  const validationPlayers: PlayerState[] = players.map((player) => ({ ...player, scores: {}, scorecards: {} }));
  assignCards(validationPlayers);
  const targetValidation = scoringState({ eventId: eid, holes, status: "live", startedAt: "", roundConfig: liveScoringConfig }, validationPlayers);
  // Refuse a malformed prospective roster at start (odd/mis-paired card). Read globalError/cardErrors
  // explicitly rather than the `error` summary so this guard can't silently regress if the summary changes.
  const startError = targetValidation.globalError ?? targetValidation.cardErrors[0] ?? null;
  if (startError) {
    return json({ error: "invalid_score_targets", code: startError.code, message: startError.message }, 400, origin);
  }
  const r = await stub.fetch("https://do/start", { method: "POST", body: JSON.stringify({ eventId: eid, courseId: evLayout?.course_id ?? null, layoutId: ev.layout_id ?? null, courseName: evCourse?.name ?? null, layoutName: evLayout?.name ?? null, holes, players, liveScoringConfig, startedAt: new Date().toISOString(), weatherLocation, ctpBuyInRequired: buyInRequired }) });
  const data = await r.json().catch(() => ({}));
  if (r.status === 200) {
    await db.updateEvent(env.DB, eid, { status: "live" });
    const startedAt = new Date().toISOString();
    await noteLiveRound(env, {
      key: "event:" + eid,
      course_id: evLayout?.course_id ?? null,
      course_name: evCourse?.name ?? null,
      layout_name: evLayout?.name ?? null,
      lat: evCourse?.lat ?? null,
      lng: evCourse?.lng ?? null,
      started_at: startedAt,
    });
  }
  return json(data, r.status, origin);
}

async function liveProxy(stub: DurableObjectStub, path: string, init: RequestInit | undefined, origin: string | null): Promise<Response> {
  const r = await stub.fetch("https://do" + path, init);
  const data = await r.json().catch(() => ({}));
  return json(data, r.status, origin);
}

/** Who is scoring: a signed-in member (admins get the all-cards bypass) or a guest registrant via their
 *  registration token (?gt= or body.guestToken -> "g_<token>"). Returns null identity if neither. The
 *  resolved identity is injected into the DO as a trusted header; the DO never trusts the body for authz. */
async function scoreIdentity(
  request: Request,
  env: Env,
  body: Record<string, unknown> | null,
): Promise<{ authMember: string | null; authAdmin: boolean }> {
  const claims = await requireAuth(request, env);
  if (claims) {
    const member = await getMember(env.ROSTER, claims.sub);
    return { authMember: claims.sub, authAdmin: member?.isAdmin === true };
  }
  const header = request.headers.get("Authorization")?.match(/^Guest ([\w-]{1,64})$/)?.[1];
  const t = header || asStr(new URL(request.url).searchParams.get("gt") ?? undefined, 64) || (body ? asStr(body.guestToken, 64) : null);
  return { authMember: t ? "g_" + t : null, authAdmin: false };
}

export async function handleClubLive(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
  ctx?: ExecutionContext,
): Promise<Response | null> {
  if (seg[0] !== "events" || seg[2] !== "live") return null;
  const eid = asInt(seg[1]);
  if (eid == null) return json({ error: "not_found" }, 404, origin);
  const sub = seg[3];
  const stub = env.LIVE.get(env.LIVE.idFromName("event:" + eid));

  // Public reads: the live leaderboard/scorecard snapshot and the WebSocket. No identity, memberIds redacted.
  if (method === "GET" && !sub) {
    const r = await stub.fetch("https://do/snapshot");
    const snapshot = await r.json().catch(() => ({}));
    const overlay = await overlayLiveSnapshot(env, snapshot as Record<string, unknown>);
    return json({ ...spectatorSnapshot(overlay), observedAt: overlay.observedAt ?? Date.now() }, r.status, origin);
  }
  if (method === "GET" && sub === "ws") {
    const { headers, expiry, identity } = socketRequest(request);
    const id = await scoreIdentity(identity, env, null);
    if (id.authMember) {
      headers.set("X-Auth-Member", id.authMember);
      if (expiry !== null) headers.set("X-Auth-Expires", String(expiry));
    }
    if (id.authAdmin) headers.set("X-Auth-Admin", "true");
    return stub.fetch("https://do/ws", { headers });
  }

  // A player's own card (members via JWT, guests via ?gt= token) — tells the score app which card is theirs.
  if (method === "GET" && sub === "mine") {
    const id = await scoreIdentity(request, env, null);
    if (!id.authMember) return json({ error: "unauthorized" }, 401, origin);
    const r = await stub.fetch("https://do/mine", { headers: { "X-Auth-Member": id.authMember } });
    const snapshot = await r.json().catch(() => ({}));
    return json(await overlayLiveSnapshot(env, snapshot as Record<string, unknown>), r.status, origin);
  }

  // Score submission: any player (or guest) may score; the DO enforces that the target is on THEIR card.
  if (method === "POST" && sub === "score") {
    const body = (await readJson(request)) ?? {};
    const id = await scoreIdentity(request, env, body);
    if (!id.authMember) return json({ error: "unauthorized" }, 401, origin);
    if (await kvRateLimited(env, "live:" + id.authMember, LIVE_SCORE_IP_LIMIT, 60)) return json({ error: "rate_limited" }, 429, origin);
    const r = await stub.fetch("https://do/score", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "X-Auth-Member": id.authMember, "X-Auth-Admin": String(id.authAdmin) },
    });
    return json(await r.json().catch(() => ({})), r.status, origin);
  }

  // Cardmates submit/lock their own card once it agrees. Admin still finalizes the event.
  if (method === "POST" && sub === "finish-card") {
    const body = (await readJson(request)) ?? {};
    const id = await scoreIdentity(request, env, body);
    if (!id.authMember) return json({ error: "unauthorized" }, 401, origin);
    if (await kvRateLimited(env, "live-finish:" + id.authMember, 30, 60)) return json({ error: "rate_limited" }, 429, origin);
    const r = await stub.fetch("https://do/finish-card", {
      method: "POST",
      body: JSON.stringify({ playerIndex: body.playerIndex, recovery: body.recovery }),
      headers: { "X-Auth-Member": id.authMember, "X-Auth-Admin": String(id.authAdmin) },
    });
    return json(await r.json().catch(() => ({})), r.status, origin);
  }

  // Card-unanimous CTP claim: same identity as scoring. Worker checks the CTP exists on this event;
  // the DO records votes and only promotes a leader when every player on that card agrees.
  if (method === "POST" && sub === "ctp") {
    const body = (await readJson(request)) ?? {};
    const id = await scoreIdentity(request, env, body);
    if (!id.authMember) return json({ error: "unauthorized" }, 401, origin);
    if (await kvRateLimited(env, "live:" + id.authMember, LIVE_SCORE_IP_LIMIT, 60)) return json({ error: "rate_limited" }, 429, origin);
    const ctpId = asInt(body.ctpId);
    if (ctpId == null) return json({ error: "invalid_ctp" }, 400, origin);
    const ctps = (await db.listCtps(env.DB, eid)) as { id?: number; hole?: number; division?: string | null }[];
    const ctp = ctps.find((row) => Number(row.id) === ctpId);
    if (!ctp) return json({ error: "not_found" }, 404, origin);
    const r = await stub.fetch("https://do/ctp", {
      method: "POST",
      body: JSON.stringify({
        ...body,
        ctpId,
        hole: asInt(ctp.hole) ?? body.hole,
        division: ctp.division ?? null,
      }),
      headers: { "X-Auth-Member": id.authMember, "X-Auth-Admin": String(id.authAdmin) },
    });
    return json(await r.json().catch(() => ({})), r.status, origin);
  }

  if (method === "POST" && sub === "throws") {
    const body = (await readJson(request)) ?? {};
    const id = await scoreIdentity(request, env, body);
    if (!id.authMember) return json({ error: "unauthorized" }, 401, origin);
    if (await kvRateLimited(env, "live-throws:" + id.authMember, LIVE_THROWS_LIMIT, 60)) return json({ error: "rate_limited" }, 429, origin);
    const r = await stub.fetch("https://do/throws", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "X-Auth-Member": id.authMember, "X-Auth-Admin": String(id.authAdmin) },
    });
    return json(await r.json().catch(() => ({})), r.status, origin);
  }

  if (method === "POST" && sub === "map-mark") {
    const body = (await readJson(request)) ?? {};
    const id = await scoreIdentity(request, env, body);
    if (!id.authMember) return json({ error: "unauthorized" }, 401, origin);
    const memberId = id.authMember;
    const mineRes = await stub.fetch("https://do/mine", { headers: { "X-Auth-Member": memberId } });
    const mine = await mineRes.json().catch(() => ({})) as Record<string, unknown>;
    if (mineRes.status !== 200) return json(mine, mineRes.status, origin);
    if (mine.cardId == null || !Number.isInteger(mine.playerIndex)) return json({ error: "not_on_card" }, 403, origin);
    return submitLiveMapMark({
      env,
      origin,
      memberId,
      snapshot: {
        status: typeof mine.status === "string" ? mine.status : undefined,
        layoutId: mine.layoutId as number | null,
        courseId: mine.courseId as number | null,
        eventId: mine.eventId as number | null,
        holes: Array.isArray(mine.holes) ? mine.holes as { hole: number }[] : [],
        players: [{ memberId }],
      },
      body,
      overlay: async (patch) => {
        await stub.fetch("https://do/map-overlay", {
          method: "POST",
          headers: { "X-Auth-Member": memberId },
          body: JSON.stringify(patch),
        });
      },
    });
  }

  // Logged-in members on the card may share GPS so watchers see initials on hole maps.
  if (method === "POST" && sub === "location") {
    const body = (await readJson(request)) ?? {};
    const id = await scoreIdentity(request, env, body);
    if (!id.authMember) return json({ error: "unauthorized" }, 401, origin);
    if (await kvRateLimited(env, "live-loc:" + id.authMember, LIVE_LOCATION_LIMIT, 60)) return json({ error: "rate_limited" }, 429, origin);
    const member = id.authMember && !id.authMember.startsWith("g_") ? await getMember(env.ROSTER, id.authMember) : null;
    const r = await stub.fetch("https://do/location", {
      method: "POST",
      body: JSON.stringify({ ...body, photo: sanitizeProfilePhoto(member?.photo) }),
      headers: { "X-Auth-Member": id.authMember },
    });
    return json(await r.json().catch(() => ({})), r.status, origin);
  }

  if (sub === "messages") {
    const event = (await db.getEvent(env.DB, eid)) as { status?: string } | null;
    const live = event?.status === "live";
    let onCard = false;
    let serverName = "";
    if (method === "POST") {
      const id = await scoreIdentity(request, env, null);
      if (id.authMember) {
        const mineRes = await stub.fetch("https://do/mine", { headers: { "X-Auth-Member": id.authMember } });
        const mine = mineRes.status === 200 ? await mineRes.json().catch(() => ({})) as Record<string, unknown> : {};
        onCard = mineRes.status === 200 && mine.cardId != null && Number.isInteger(mine.playerIndex);
        if (!id.authMember.startsWith("g_")) {
          const member = await getMember(env.ROSTER, id.authMember);
          serverName = member?.name || "";
        }
      }
    }
    return handleRoundMessages({
      request, env, origin, method, scope: "event", scopeKey: String(eid), live, onCard, serverName,
    });
  }

  if (sub === "clips") {
    const tail = seg.slice(4);
    const id = await scoreIdentity(request, env, null);
    if (method === "GET") {
      return handleThrowClips({
        request, env, origin, method, scope: "event", scopeKey: String(eid), tail,
        authMember: id.authMember, card: null,
      });
    }
    if (!id.authMember) return json({ error: "unauthorized" }, 401, origin);
    const mineRes = await stub.fetch("https://do/mine", { headers: { "X-Auth-Member": id.authMember } });
    const mine = await mineRes.json().catch(() => ({}));
    return handleThrowClips({
      request, env, origin, method, scope: "event", scopeKey: String(eid), tail,
      authMember: id.authMember, card: cardFromMine(mineRes.status, mine),
    });
  }

  // Round control stays admin-only: start, finalize, cancel, override, plus mid-round & post-final recovery controls.
  const ADMIN_LIVE_ACTIONS = new Set([
    "start", "finalize", "cancel", "override",
    "add-player", "remove", "move-card", "pairs", "unlock-card", "reopen", "change-layout",
  ]);
  if (method === "POST" && sub && ADMIN_LIVE_ACTIONS.has(sub)) {
    const gate = await adminGate(request, env, origin);
    if (gate instanceof Response) return gate;

    const auditLive = async (res: Response, extra?: Record<string, unknown>) => {
      if (res.status >= 200 && res.status < 300) {
        await recordAdminAudit(env, {
          actorId: gate.adminId,
          action: `POST /events/${eid}/live/${sub}`,
          category: "live-scoring",
          targetId: String(eid),
          summary: `Live scoring ${sub} on event #${eid}`,
          meta: extra ?? null,
        });
      }
      return res;
    };

    // Cancel a mis-started round: reset the DO and return the event to "scheduled" so it can be re-started.
    if (sub === "cancel") {
      const r = await stub.fetch("https://do/cancel", { method: "POST", headers: { "X-Auth-Admin": "true" } });
      const data = await r.json().catch(() => ({}));
      if (r.status === 200) {
        await db.updateEvent(env.DB, eid, { status: "scheduled" });
        await dropLiveRound(env, "event:" + eid);
      }
      return auditLive(json(data, r.status, origin));
    }

    if (sub === "start") {
      const startBody = (await readJson(request)) ?? {};
      return auditLive(await startLiveEvent(env, origin, eid, startBody));
    }
    const body = (await readJson(request)) ?? {};
    if (sub === "finalize") {
      // This route already passed adminGate, so the caller is a club admin → allow the force override
      // (finalize past scorecards that don't fully agree). Force comes from ?force=1 or body.force.
      const force = body.force === true || new URL(request.url).searchParams.get("force") === "1";
      const r = await stub.fetch("https://do/finalize", { method: "POST", headers: { "X-Auth-Admin": "true" }, body: JSON.stringify({ ...body, force }) });
      const data = await r.json().catch(() => ({}));
      if (r.status === 200) {
        await dropLiveRound(env, "event:" + eid);
        const blogJob = generateEventBlogPost(env, eid, { useAi: true, notify: true, ctx }).catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(blogJob);
      }
      return auditLive(json(data, r.status, origin), force ? { force: true } : undefined);
    }
    if (sub === "reopen") {
      const r = await stub.fetch("https://do/reopen", { method: "POST", headers: { "X-Auth-Admin": "true" }, body: "{}" });
      const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (r.status === 200) {
        await db.updateEvent(env.DB, eid, { status: "live" });
        await noteLiveRound(env, {
          key: "event:" + eid,
          course_id: asInt(data.courseId),
          course_name: typeof data.courseName === "string" ? data.courseName : null,
          layout_name: typeof data.layoutName === "string" ? data.layoutName : null,
          lat: null,
          lng: null,
          started_at: typeof data.startedAt === "string" && data.startedAt ? data.startedAt : new Date().toISOString(),
        });
      }
      return auditLive(json(data, r.status, origin));
    }
    if (sub === "add-player") {
      let name = asStr(body.name, 60);
      let photo: string | null = null;
      const memberId = asStr(body.memberId, 80);
      if (memberId) {
        const m = await getMember(env.ROSTER, memberId);
        if (!m) return json({ error: "member_not_found" }, 404, origin);
        if (!name) name = m.name;
        photo = sanitizeProfilePhoto(m.photo);
      }
      if (!name) return json({ error: "name_required" }, 400, origin);
      return auditLive(await liveProxy(stub, "/add-player", {
        method: "POST",
        headers: { "X-Auth-Admin": "true" },
        body: JSON.stringify({ ...body, name, memberId, photo }),
      }, origin), { name });
    }
    if (sub === "change-layout") {
      const layoutId = asInt(body.layoutId);
      if (layoutId == null) return json({ error: "invalid_layout" }, 400, origin);
      const layout = (await db.getLayout(env.DB, layoutId)) as { id?: number; course_id?: number; name?: string; holes?: string } | null;
      if (!layout) return json({ error: "not_found" }, 404, origin);
      const holes = await liveHolesWithPins(env, layoutId);
      if (!holes.length) return json({ error: "invalid_layout" }, 400, origin);
      const r = await stub.fetch("https://do/change-layout", {
        method: "POST",
        headers: { "X-Auth-Admin": "true" },
        body: JSON.stringify({ layoutId, layoutName: layout.name ?? "Main", holes }),
      });
      const data = await r.json().catch(() => ({}));
      if (r.status === 200) {
        await db.updateEvent(env.DB, eid, { layout_id: layoutId, ...(layout.course_id != null ? { course_id: layout.course_id } : {}) });
      }
      return auditLive(json(data, r.status, origin), { layoutId });
    }
    return auditLive(await liveProxy(stub, "/" + sub, { method: "POST", headers: { "X-Auth-Admin": "true" }, body: JSON.stringify(body) }, origin));
  }
  return json({ error: "not_found" }, 404, origin);
}
