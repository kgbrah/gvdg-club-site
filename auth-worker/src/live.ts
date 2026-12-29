// LiveEventDO — one Durable Object per in-progress event. Holds the live scorecard (layout pars +
// players + per-hole strokes) in DO storage, accepts score submissions, pushes leaderboard updates to
// WebSocket viewers, and on finalize writes results to D1 and marks the event final.
//
// The Worker verifies identities before forwarding. Card membership and spectator sharing are
// enforced here for live sockets so a visibility change also cuts off already-connected viewers.

import { holeMarker } from "./db-courses.js";
import { adminChangeLayout, cancel, finalize, override } from "./live-admin-ops.js";
import { normalizeScorecards } from "./live-consensus.js";
import type { LiveCtpStore } from "./live-ctp.js";
import { isLiveFormatError, normalizeLiveScoringConfig, puttingStationPoints, type LiveScoringConfig } from "./live-format.js";
import { locationsFromRecord, locationsToRecord, type LivePlayerLocation } from "./live-locations.js";
import { addGuest, adminAddPlayer, adminMoveCard, adminReopen, adminUnlockCard, approveJoin, declineJoin, join, removePlayer, updatePairs } from "./live-roster.js";
import { claimCtp, finishCard, forgetCtp, overlayMap, pingLocation, saveThrows, score, watchCard, watchScore } from "./live-scoring-ops.js";
import { mineData, publicSnapshot } from "./live-snapshot.js";
import { broadcast, cardLocations, handleLiveSharing, handleLiveWebSocket, handleLiveWebSocketMessage, isSocketActor, sendAll } from "./live-sockets.js";
import { resolvedHoles } from "./live-state.js";
import { j, type CtpVoteBody, type LiveDoHost, type LiveEnv, type LiveMeta, type LiveSocket, type LiveState, type OverrideBody, type PairAssignmentBody, type RemoveBody, type ScoreBody, type StartBody, type WeatherBody } from "./live-types.js";
import { ensureWeather, runWeatherAlarm } from "./live-weather.js";
import { memberPhotoLink, sanitizeProfilePhoto } from "./profile-photo.js";
import { getLayoutRatingBaseline } from "./rating-store.js";
import { assignCards, type PlayerState } from "./scoring.js";
import { readShotLedgers } from "./shot-ledgers.js";
import { initializeRoundSharing } from "./spectator-access.js";
import type { WatchScope, WatchScoreOperation } from "./watch-do.js";
import { createWeatherState } from "./weather.js";

export class LiveEventDO {
  private state: LiveState;
  private env: LiveEnv;
  private loaded = false;
  private meta: LiveMeta | null = null;
  private players: PlayerState[] = [];
  private liveCtps: LiveCtpStore = {};
  private locations = new Map<number, LivePlayerLocation>();
  private ratingBaseline: { ssa: number; ppt: number } | null = null;
  private ratingBaselineToken = 0;
  private warmedLayoutId: number | null | undefined = undefined;
  private readonly host: LiveDoHost;

  constructor(state: LiveState, env: LiveEnv) {
    this.state = state;
    this.env = env;
    const self = this;
    this.host = {
      get state() { return self.state; },
      get env() { return self.env; },
      get meta() { return self.meta; },
      set meta(value) { self.meta = value; },
      get players() { return self.players; },
      set players(value) { self.players = value; },
      get liveCtps() { return self.liveCtps; },
      set liveCtps(value) { self.liveCtps = value; },
      get locations() { return self.locations; },
      set locations(value) { self.locations = value; },
      get ratingBaseline() { return self.ratingBaseline; },
      set ratingBaseline(value) { self.ratingBaseline = value; },
      get warmedLayoutId() { return self.warmedLayoutId; },
      set warmedLayoutId(value) { self.warmedLayoutId = value; },
      load: () => self.load(),
      persist: (extra) => self.persist(extra),
      persistLocations: () => self.persistLocations(),
      exclusive: (callback) => self.exclusive(callback),
      warmRatingBaseline: () => self.warmRatingBaseline(),
      snapshot: () => self.snapshot(),
      broadcast: () => broadcast(self.host),
      sendAll: (obj, cardId) => sendAll(self.host, obj, cardId),
    };
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.meta = (await this.state.storage.get<LiveMeta>("meta")) ?? null;
    this.players = (await this.state.storage.get<PlayerState[]>("players")) ?? [];
    this.liveCtps = (await this.state.storage.get<LiveCtpStore>("liveCtps")) ?? {};
    this.locations = locationsFromRecord(await this.state.storage.get("locations"));
    normalizeScorecards(this.players, this.meta?.holes ?? []);
    await this.refreshPhotoLinks();
    this.loaded = true;
    if (this.warmedLayoutId === undefined) this.warmRatingBaseline();
  }

  /** Keep each member's photo link in step with their photo (computed only when a photo is new or changed). */
  private async refreshPhotoLinks(): Promise<void> {
    await Promise.all(this.players.map(async (player) => {
      const photo = player.photo ?? null;
      const of = photo ? photo.length + ":" + photo.slice(-24) : null;
      if (player.photoRefOf === of && (player.photoRef || !of)) return;
      player.photoRef = await memberPhotoLink(this.env.JWT_SECRET, player.memberId, photo).catch(() => null);
      player.photoRefOf = of;
    }));
  }

  private async persist(extra?: Record<string, unknown>): Promise<void> {
    await this.refreshPhotoLinks();
    if (this.meta) {
      this.meta.rev = (this.meta.rev ?? 0) + 1;
      this.meta.updatedAt = new Date().toISOString();
    }
    if (extra) {
      await this.state.storage.put({ meta: this.meta, players: this.players, liveCtps: this.liveCtps, ...extra });
    } else {
      await this.state.storage.put("meta", this.meta);
      await this.state.storage.put("players", this.players);
      await this.state.storage.put("liveCtps", this.liveCtps);
    }
  }

  private async persistLocations(): Promise<void> {
    await this.state.storage.put("locations", locationsToRecord(this.locations));
  }

  private exclusive<T>(callback: () => Promise<T>): Promise<T> {
    return this.state.blockConcurrencyWhile ? this.state.blockConcurrencyWhile(callback) : callback();
  }

  private warmRatingBaseline(): void {
    const layoutId = this.meta?.layoutId ?? null;
    const token = ++this.ratingBaselineToken;
    this.warmedLayoutId = layoutId;
    if (layoutId == null) {
      this.ratingBaseline = null;
      return;
    }
    // The club field's calibration for this layout (PDGA layout baselines are gone: temporary caching only).
    void getLayoutRatingBaseline(this.env.DB, layoutId, resolvedHoles(this.meta), this.meta?.startedAt).then((row) => {
      if (token !== this.ratingBaselineToken) return;
      const next = row ? { ssa: row.ssa, ppt: row.ppt } : null;
      const changed = next?.ssa !== this.ratingBaseline?.ssa || next?.ppt !== this.ratingBaseline?.ppt;
      this.ratingBaseline = next;
      if (changed && next && this.meta?.status === "live") broadcast(this.host);
    }).catch(() => {
      if (token === this.ratingBaselineToken) this.warmedLayoutId = undefined;
    });
  }

  /** DO alarm handler (Cloudflare invokes by name): refresh weather + reschedule while live; clear the
   *  alarm once the round is final/none or past the max-age bound. */
  async alarm(): Promise<void> {
    return runWeatherAlarm(this.host);
  }

  async fetch(request: Request): Promise<Response> {
    await this.load();
    const action = new URL(request.url).pathname.split("/").filter(Boolean).pop();
    // Identity is set by the Worker AFTER it authenticates the caller — the DO trusts these headers and
    // never reads identity from the request body for authorization (the body is spoofable).
    const authMember = request.headers.get("X-Auth-Member");
    const authAdmin = request.headers.get("X-Auth-Admin") === "true";
    if (action === "ws") return handleLiveWebSocket(this.host, request, authMember, authAdmin);
    if (action === "sharing") {
      const code = this.meta?.roundCode || request.headers.get("X-Round-Code");
      return code ? handleLiveSharing(this.host, request, code, authMember) : j({ error: "not_found" }, 404);
    }
    if (action === "mine") return this.mine(authMember); // a player's own card (authed read)
    if (action === "summary" && request.method === "GET") return j(this.summary()); // Admin › Live rounds (Worker-only path)
    if (request.method === "GET") return j({ ...this.snapshot(), observedAt: Date.now() }); // public leaderboard/scorecard (no identity)
    const body = await request.json().catch(() => ({}));
    if (action === "watch-card") return watchCard(this.host, body as { scope?: WatchScope; deviceId?: string }, authMember);
    if (action === "watch-score") return this.exclusive(() => watchScore(this.host, body as { scope: WatchScope; deviceId: string; op: WatchScoreOperation }, authMember));
    if (action === "start") return this.exclusive(() => this.start(body as StartBody));
    if (action === "score") return score(this.host, body as ScoreBody, authMember, authAdmin);
    if (action === "ctp") return claimCtp(this.host, body as CtpVoteBody, authMember, authAdmin);
    if (action === "ctp-forget") return forgetCtp(this.host, body as { ctpId?: number }, authAdmin);
    if (action === "location") return pingLocation(this.host, body, authMember);
    if (action === "map-overlay") return overlayMap(this.host, body as { hole?: unknown; kind?: unknown; lat?: unknown; lng?: unknown }, authMember);
    if (action === "throws") return saveThrows(this.host, body, authMember, authAdmin);
    if (action === "join") return join(this.host, authMember, (body as { name?: string; photo?: unknown }).name, (body as { photo?: unknown }).photo);
    if (action === "approve-join") return approveJoin(this.host, body as { id?: unknown }, authMember);
    if (action === "decline-join") return declineJoin(this.host, body as { id?: unknown }, authMember);
    if (action === "guest") return addGuest(this.host, authMember, (body as { name?: string; team?: string }).name, (body as { team?: string }).team); // add a non-member to my card (+ pair label for doubles)
    if (action === "add-player") return this.exclusive(() => adminAddPlayer(this.host, body as Record<string, unknown>, authAdmin));
    if (action === "move-card") return this.exclusive(() => adminMoveCard(this.host, body as Record<string, unknown>, authAdmin));
    if (action === "unlock-card") return this.exclusive(() => adminUnlockCard(this.host, body as { cardId?: string | null }, authAdmin));
    if (action === "reopen") return this.exclusive(() => adminReopen(this.host, authAdmin));
    if (action === "change-layout") return this.exclusive(() => adminChangeLayout(this.host, body as Record<string, unknown>, authAdmin));
    if (action === "remove") return removePlayer(this.host, body as RemoveBody, authMember, authAdmin); // drop a player (accidental/left/no-show/DNF)
    if (action === "pairs") return updatePairs(this.host, body as PairAssignmentBody, authMember, authAdmin);
    if (action === "cancel") return cancel(this.host, authAdmin); // admin: scrap a mis-started round, reset to none
    if (action === "weather") return ensureWeather(this.host, body as WeatherBody); // one-time weather backfill
    if (action === "override") return override(this.host, body as OverrideBody, authAdmin);
    if (action === "finalize") return this.exclusive(() => finalize(this.host, authMember, authAdmin, (body as { force?: boolean }).force === true));
    if (action === "finish-card") return this.exclusive(() => finishCard(this.host, body as { playerIndex?: number; recovery?: unknown }, authMember, authAdmin));
    return j({ error: "not_found" }, 404);
  }

  /** A small, name-only view for the admin's live round list: no scores, no member ids. */
  private summary() {
    const meta = this.meta;
    if (!meta) return { status: "none" };
    const players = this.players.filter((player) => !player.removed);
    const scored = new Set<number>();
    for (const player of players) {
      for (const [hole, strokes] of Object.entries(player.scores ?? {})) if (Number.isFinite(Number(strokes))) scored.add(Number(hole));
    }
    return {
      status: meta.status, courseName: meta.courseName ?? "", layoutName: meta.layoutName ?? "", startedAt: meta.startedAt || null,
      lastActivity: meta.updatedAt ?? meta.startedAt ?? null, players: players.map((player) => player.name),
      holes: meta.holes.length, holesScored: scored.size,
    };
  }

  private snapshot() {
    return publicSnapshot(this.meta, this.players, this.liveCtps, this.locations, this.ratingBaseline);
  }

  private async start(b: StartBody): Promise<Response> {
    const holes = (Array.isArray(b.holes) ? b.holes : [])
      .filter((h) => h && typeof h.hole === "number" && typeof h.par === "number")
      .map((h) => {
        const points = puttingStationPoints(h.points);
        return {
          hole: h.hole,
          par: h.par,
          distance_ft: h.distance_ft ?? null,
          ...(points != null && points > 1 ? { points } : {}),
          tee_sign_id: h.tee_sign_id ?? null,
          tee: holeMarker(h.tee),
          target: holeMarker(h.target),
        };
      });
    if (holes.length === 0 || (!b.eventId && !b.casual)) return j({ error: "invalid_start" }, 400);
    if (b.casual && b.roundCode && this.meta) return j({ error: "code_taken" }, 409);
    if (!b.casual && this.meta) {
      if (this.meta.status === "final") return j({ error: "round_already_final" }, 409);
      if (this.meta.status === "live") return j({ error: "already_started" }, 409);
    }
    let roundConfig: LiveScoringConfig;
    try {
      roundConfig = normalizeLiveScoringConfig(b.liveScoringConfig);
    } catch (error) {
      if (isLiveFormatError(error)) return j({ error: "invalid_live_scoring_config", code: error.code, message: error.message }, 400);
      throw error;
    }
    if (b.casual && b.roundCode && b.createdBy) await initializeRoundSharing(this.env.DB, b.roundCode);
    this.meta = { eventId: b.eventId ?? 0, casual: !!b.casual, roundCode: b.roundCode ?? null, courseId: b.courseId ?? null, layoutId: b.layoutId ?? null, createdBy: b.createdBy ?? null, courseName: b.courseName ?? null, layoutName: b.layoutName ?? null, udiscCourseId: b.udiscCourseId ?? null, holes, status: "live", startedAt: b.startedAt ?? "", recoveryRoundId: crypto.randomUUID(), weather: createWeatherState(b.weatherLocation ?? null), roundConfig, overrides: {}, ctpBuyInRequired: b.ctpBuyInRequired === true };
    this.liveCtps = {};
    this.locations = new Map();
    this.players = (Array.isArray(b.players) ? b.players : []).map((p) => ({
      memberId: p.memberId ?? null,
      name: String(p.name ?? "Player"),
      division: p.division ?? null,
      team: p.team ?? p.pairLabel ?? null,
      startingHole: p.startingHole ?? null,
      cardId: p.cardId ?? null,
      ctpEligible: p.ctpEligible !== false,
      scores: {},
      scorecards: {},
      photo: sanitizeProfilePhoto(p.photo),
    }));
    assignCards(this.players, b.cardSize); // group into cards (by starting hole, else buckets of 4)
    await this.persist({ locations: {} });
    // Take the FIRST weather reading OFF the round-start path: fire the alarm immediately rather than
    // blocking the start response on an Open-Meteo fetch. The alarm populates + broadcasts weather a moment
    // later, and then reschedules itself every 5 min for the life of the round.
    if (this.meta?.weather) await this.state.storage.setAlarm(Date.now());
    this.ratingBaseline = null;
    this.warmedLayoutId = undefined;
    this.warmRatingBaseline();
    broadcast(this.host);
    return j(this.snapshot());
  }

  private async mine(authMember: string | null): Promise<Response> {
    const meta = this.meta;
    if (!meta) return j({ error: "not_live" }, 409);
    const onCard = isSocketActor(this.host, authMember);
    if (!onCard && meta.status !== "live") return j({ error: "not_live" }, 409);
    if (!onCard && meta.casual) {
      const pending = authMember ? meta.joinRequests?.find((request) => request.memberId === authMember) : null;
      const pendingJoin = pending ? { id: pending.id, name: pending.name, cardId: pending.cardId } : null;
      return j({ status: "live", cardId: null, playerIndex: null, cardmates: [], pendingJoin });
    }
    const ledgers = onCard ? await readShotLedgers(this.state.storage, meta, this.players, authMember) : {};
    if (this.meta !== meta) return j({ error: "not_live" }, 409);
    return j(mineData(meta, this.players, authMember, this.liveCtps, cardLocations(this.host, authMember), this.ratingBaseline, ledgers));
  }

  webSocketMessage(socket: LiveSocket, message: string | ArrayBuffer): void {
    handleLiveWebSocketMessage(socket, message);
  }
}
