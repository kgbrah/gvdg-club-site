// LiveEventDO — one Durable Object per in-progress event. Holds the live scorecard (layout pars +
// players + per-hole strokes) in DO storage, accepts score submissions, pushes leaderboard updates to
// WebSocket viewers, and on finalize writes results to D1 and marks the event final.
//
// The Worker verifies identities before forwarding. Card membership and spectator sharing are
// enforced here for live sockets so a visibility change also cuts off already-connected viewers.

import { getLayoutRatingBaseline } from "./rating-store.js";
import { readJson, RequestBodyTooLargeError } from "./http.js";
import { cardHasScoredHole, type JoinRequest } from "./live-join.js";
import { addWatchReceipt, beginWatchScore, checkWatchScore, readWatchCard, watchActor, watchReceiptKey, type WatchReceipts, type WatchScope, type WatchScoreOperation, type WatchWrite } from "./watch-do.js";
import { holeMarker } from "./db-courses.js";
import { normalizeScorecards, playerScorerId, purgeScorerVotes, purgeScoreTargetScorerVotes, recordScoreTargetVote } from "./live-consensus.js";
import { canCastCtpVote, dropLiveCtp, reconcileLiveCtpsAfterRemoval, recordCtpVote, retractCtpVote, type LiveCtpStore } from "./live-ctp.js";
import { isLiveFormatError, normalizeLiveScoringConfig, normalizePairLabel, puttingStationPoints, type LiveScoringConfig } from "./live-format.js";
import { finalizeLiveEvent } from "./live-finalize.js";
import { isLoggedInMemberId, locationMoved, locationOnCourse, locationsFromRecord, locationsToRecord, parseLocationBody, type LivePlayerLocation } from "./live-locations.js";
import { normalizeMapMarkKind } from "./course-map-marks.js";
import { sanitizeDiscColor } from "./disc-color-routes.js";
import { memberPhotoLink, sanitizeProfilePhoto } from "./profile-photo.js";
import { parseThrowsBody } from "./play-stats.js";
import { replacePlayerHoleMarks } from "./db-hole-shot-marks.js";
import { shotRoundKey } from "./hole-shot-marks.js";
import { hasShotLedgerEdit, readShotLedgers, saveShotLedger } from "./shot-ledgers.js";
import { updateLivePairs } from "./live-pairs.js";
import { checkLiveRecovery, liveRecoveryId, matchesLiveRecoveryScope, recordLiveRecovery } from "./live-recovery.js";
import { mineData, publicSnapshot } from "./live-snapshot.js";
import { attestationForCard, canEnterScorecard, cardKey, findPlayer, invalidScoreTargetsResponse, isCardLocked, issuesForCard, resolvedHoles, scoreTargetForBody, scorecardIssues, scoringState, targetAnchor } from "./live-state.js";
import { j, type CtpVoteBody, type LiveEnv, type LiveMeta, type LiveSocket, type LiveState, type OverrideBody, type PairAssignmentBody, type RemoveBody, type ScoreBody, type StartBody, type WeatherBody } from "./live-types.js";
import { archivedRoundActor, initializeRoundSharing, isRoundVisibility, readRoundSharing, roundViewerAccess, SCORER_SOCKET, SPECTATOR_SOCKET, spectatorSnapshot, updateRoundSharing } from "./spectator-access.js";
import { assignCards, type PlayerState } from "./scoring.js";
import { createWeatherState, refreshWeatherState, WEATHER_REFRESH_MS } from "./weather.js";

// Stop the background weather alarm for a round "live" longer than this — a safety bound so an abandoned
// (started, never finalized) round can't keep polling Open-Meteo indefinitely.
const WEATHER_MAX_AGE_MS = 12 * 60 * 60 * 1000;

type SocketAudience = { actor: string | null; admin: boolean; includeMarked: boolean; hideJoinCode: boolean; viewerActor: string | null; expiresAt: number | null };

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

  constructor(state: LiveState, env: LiveEnv) {
    this.state = state;
    this.env = env;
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

  /** Fetch latest weather and fold into meta WITHOUT persisting — the caller persists once. */
  private async refreshWeatherNow(): Promise<void> {
    if (this.meta?.weather) this.meta.weather = await refreshWeatherState(this.meta.weather);
  }
  /** Ensure a weather-refresh alarm is scheduled for a live, weather-tracked round (idempotent — never stacks). */
  private async scheduleWeatherAlarm(): Promise<void> {
    if (this.meta?.status !== "live" || !this.meta.weather) return;
    if ((await this.state.storage.getAlarm()) == null) await this.state.storage.setAlarm(Date.now() + WEATHER_REFRESH_MS);
  }
  /** DO alarm handler (Cloudflare invokes by name): refresh weather + reschedule while live; clear the
   *  alarm once the round is final/none or past the max-age bound. */
  async alarm(): Promise<void> {
    await this.load();
    const startedMs = Date.parse(this.meta?.startedAt ?? "");
    const stale = Number.isFinite(startedMs) && Date.now() - startedMs > WEATHER_MAX_AGE_MS;
    if (this.meta?.status !== "live" || !this.meta.weather || stale) {
      await this.state.storage.deleteAlarm();
      return;
    }
    // The alarm MUST NOT throw: an uncaught error here retries + wedges the Durable Object, making every
    // subsequent request (score/cancel/finalize) fail with "internal error". Guard the refresh + broadcast,
    // and always reschedule while the round is live so a transient hiccup doesn't stop weather updates.
    try {
      this.meta.weather = await refreshWeatherState(this.meta.weather);
      // Persist WITHOUT bumping rev: a weather refresh is not a scoring change, so it must not force every
      // scorekeeper's client to re-render the scorecard (which would reset scroll + any open dropdown). The
      // snapshot keeps its current rev; clients apply the new weather in-place off this same-rev broadcast.
      await this.state.storage.put("meta", this.meta);
      this.broadcast();
    } catch (error) {
      console.error(JSON.stringify({ message: "weather_alarm_failed", eventId: this.meta?.eventId ?? null, error: error instanceof Error ? error.message : String(error) }));
    }
    await this.state.storage.setAlarm(Date.now() + WEATHER_REFRESH_MS);
  }
  /** One-time weather backfill for a live round that started before it had a location (or before weather
   *  tracking existed): record the location, take an initial reading, and start the refresh alarm. */
  private async ensureWeather(b: WeatherBody): Promise<Response> {
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    if (!this.meta.weather && b.weatherLocation) {
      this.meta.weather = createWeatherState(b.weatherLocation);
      await this.refreshWeatherNow();
      await this.persist();
      await this.scheduleWeatherAlarm();
      this.broadcast();
      return j(this.snapshot());
    }
    await this.scheduleWeatherAlarm();
    return j(this.snapshot());
  }

  async fetch(request: Request): Promise<Response> {
    await this.load();
    const action = new URL(request.url).pathname.split("/").filter(Boolean).pop();
    // Identity is set by the Worker AFTER it authenticates the caller — the DO trusts these headers and
    // never reads identity from the request body for authorization (the body is spoofable).
    const authMember = request.headers.get("X-Auth-Member");
    const authAdmin = request.headers.get("X-Auth-Admin") === "true";
    if (action === "ws") return this.handleWs(request, authMember, authAdmin);
    if (action === "sharing") {
      const code = this.meta?.roundCode || request.headers.get("X-Round-Code");
      return code ? this.sharing(request, code, authMember) : j({ error: "not_found" }, 404);
    }
    if (action === "mine") return this.mine(authMember); // a player's own card (authed read)
    if (action === "summary" && request.method === "GET") return j(this.summary()); // Admin › Live rounds (Worker-only path)
    if (request.method === "GET") return j({ ...this.snapshot(), observedAt: Date.now() }); // public leaderboard/scorecard (no identity)
    const body = await request.json().catch(() => ({}));
    if (action === "watch-card") return this.watchCard(body as { scope?: WatchScope; deviceId?: string }, authMember);
    if (action === "watch-score") return this.exclusive(() => this.watchScore(body as { scope: WatchScope; deviceId: string; op: WatchScoreOperation }, authMember));
    if (action === "start") return this.exclusive(() => this.start(body as StartBody));
    if (action === "score") return this.score(body as ScoreBody, authMember, authAdmin);
    if (action === "ctp") return this.claimCtp(body as CtpVoteBody, authMember, authAdmin);
    if (action === "ctp-forget") return this.forgetCtp(body as { ctpId?: number }, authAdmin);
    if (action === "location") return this.pingLocation(body, authMember);
    if (action === "map-overlay") return this.overlayMap(body as { hole?: unknown; kind?: unknown; lat?: unknown; lng?: unknown }, authMember);
    if (action === "throws") return this.saveThrows(body, authMember, authAdmin);
    if (action === "join") return this.join(authMember, (body as { name?: string; photo?: unknown }).name, (body as { photo?: unknown }).photo);
    if (action === "approve-join") return this.approveJoin(body as { id?: unknown }, authMember);
    if (action === "decline-join") return this.declineJoin(body as { id?: unknown }, authMember);
    if (action === "guest") return this.addGuest(authMember, (body as { name?: string; team?: string }).name, (body as { team?: string }).team); // add a non-member to my card (+ pair label for doubles)
    if (action === "add-player") return this.exclusive(() => this.adminAddPlayer(body as Record<string, unknown>, authAdmin));
    if (action === "move-card") return this.exclusive(() => this.adminMoveCard(body as Record<string, unknown>, authAdmin));
    if (action === "unlock-card") return this.exclusive(() => this.adminUnlockCard(body as { cardId?: string | null }, authAdmin));
    if (action === "reopen") return this.exclusive(() => this.adminReopen(authAdmin));
    if (action === "change-layout") return this.exclusive(() => this.adminChangeLayout(body as Record<string, unknown>, authAdmin));
    if (action === "remove") return this.removePlayer(body as RemoveBody, authMember, authAdmin); // drop a player (accidental/left/no-show/DNF)
    if (action === "pairs") return this.updatePairs(body as PairAssignmentBody, authMember, authAdmin);
    if (action === "cancel") return this.cancel(authAdmin); // admin: scrap a mis-started round, reset to none
    if (action === "weather") return this.ensureWeather(body as WeatherBody); // one-time weather backfill
    if (action === "override") return this.override(body as OverrideBody, authAdmin);
    if (action === "finalize") return this.exclusive(() => this.finalize(authMember, authAdmin, (body as { force?: boolean }).force === true));
    if (action === "finish-card") return this.exclusive(() => this.finishCard(body as { playerIndex?: number; recovery?: unknown }, authMember, authAdmin));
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
    this.broadcast();
    return j(this.snapshot());
  }

  private findPlayer(b: ScoreBody): PlayerState | undefined {
    return findPlayer(b, this.players);
  }

  private async watchCard(b: { scope?: WatchScope; deviceId?: string }, authMember: string | null): Promise<Response> {
    const receipts = b.scope && b.deviceId
      ? await this.state.storage.get<WatchReceipts>(watchReceiptKey(b.scope.roundId, b.deviceId))
      : undefined;
    return readWatchCard(this.meta, this.players, authMember, liveRecoveryId(this.meta), b.scope, receipts?.at(-1)?.sequence);
  }

  private async watchScore(b: { scope: WatchScope; deviceId: string; op: WatchScoreOperation }, authMember: string | null): Promise<Response> {
    if (!b.scope || !b.deviceId || !b.op) return j({ error: "invalid_watch_score" }, 400);
    const key = watchReceiptKey(b.scope.roundId, b.deviceId);
    // The durable storage read gates other events. Check scope and mutate before the next await.
    const receipts = (await this.state.storage.get<WatchReceipts>(key)) ?? [];
    const actor = watchActor(this.meta, this.players, authMember, liveRecoveryId(this.meta), b.scope);
    if (actor instanceof Response) return actor;
    const { op } = b;
    const replay = beginWatchScore(receipts, op);
    if (replay) return replay;
    return this.score({ targetId: op.targetId, hole: op.hole, strokes: op.strokes, scorerIndex: actor.actorIndex }, authMember, false, { op, key, receipts });
  }

  private async score(b: ScoreBody, authMember: string | null, authAdmin: boolean, watch?: WatchWrite): Promise<Response> {
    if (!this.meta || (this.meta.status !== "live" && b.recovery === undefined)) return j({ error: "not_live" }, 409);
    const hole = Number(b.hole);
    if (!this.meta.holes.some((h) => h.hole === hole)) return j({ error: "bad_hole" }, 400);
    // JSON null withdraws the vote (hole goes unstarted if nobody else scored it). Narrow with
    // !== null: a `!clear &&` boolean does not narrow `number | null` for the 1–30 range check.
    const strokes = b.strokes === null ? null : Number(b.strokes);
    const holePar = resolvedHoles(this.meta).find((candidate) => candidate.hole === hole)?.par;
    const putting = this.meta.roundConfig?.scoringStyle === "putting";
    const minStrokes = putting ? 0 : 1;
    const maxStrokes = putting ? Math.min(10, holePar ?? 5) : 30;
    if (strokes !== null && (!Number.isInteger(strokes) || strokes < minStrokes || strokes > maxStrokes)) return j({ error: "bad_strokes" }, 400);
    const scoring = scoringState(this.meta, this.players);
    if (scoring.globalError) return invalidScoreTargetsResponse(scoring.globalError); // whole round unscorable (bad config)
    const target = scoreTargetForBody(b, this.players, scoring.targets);
    const anchor = target ? targetAnchor(this.players, target) : null;
    // Isolate a broken pair/card: block ONLY submissions touching a broken player (the target's anchor, else
    // the body player, else the scorer's own slot). A healthy pair keeps scoring even sharing a card — or a
    // single-card casual round — with a broken one.
    if (scoring.brokenPlayers.length) {
      const broken = new Set(scoring.brokenPlayers);
      const bodyPlayer = this.findPlayer(b);
      const touchedIndex = anchor
        ? anchor.index
        : bodyPlayer
          ? this.players.indexOf(bodyPlayer)
          : authMember
            ? this.players.findIndex((p) => p.memberId === authMember && !p.removed)
            : -1;
      if (touchedIndex >= 0 && broken.has(touchedIndex)) {
        const err = scoring.cardErrors.find((e) => e.playerIndexes.includes(touchedIndex)) ?? scoring.error;
        if (err) return invalidScoreTargetsResponse({ code: err.code, message: err.message });
      }
    }
    if (!target || !anchor) return j({ error: b.targetId ? "no_target" : "no_player" }, 404); // a removed player is no longer scorable
    const meIndex = authMember ? this.players.findIndex((p) => p.memberId === authMember && !p.removed) : -1;
    const me = meIndex >= 0 ? this.players[meIndex] : undefined;
    // Authorize from the Worker-trusted identity ONLY: an admin may score anyone; otherwise the
    // submitter must be a player on the SAME card as the target. Body identity is for targeting, not auth.
    if (!authAdmin) {
      if (!me) return j({ error: "not_on_card" }, 403);
      if ((me.cardId ?? null) !== (anchor.player.cardId ?? null)) return j({ error: "wrong_card" }, 403);
    }
    if (b.scorerIndex != null && (!Number.isInteger(b.scorerIndex) || b.scorerIndex < 0)) return j({ error: "bad_scorer" }, 400);
    const scorerIndex = typeof b.scorerIndex === "number" ? b.scorerIndex : authAdmin ? anchor.index : meIndex;
    const scorer = this.players[scorerIndex];
    if (!scorer || scorer.removed) return j({ error: "bad_scorer" }, 400);
    if ((scorer.cardId ?? null) !== (anchor.player.cardId ?? null)) return j({ error: "scorer_wrong_card" }, 403);
    if (!authAdmin && !canEnterScorecard(scorer, authMember)) return j({ error: "wrong_scorer" }, 403);
    const recovery = checkLiveRecovery(b.recovery, this.meta, me, meIndex, ["score", scorerIndex, target.id, hole]);
    if (typeof recovery === "string") return j({ error: recovery }, recovery === "invalid_recovery" ? 400 : 409);
    if (recovery?.duplicate) return j(this.snapshot());
    if (this.meta.status !== "live") return j({ error: "not_live" }, 409);
    if (!authAdmin && isCardLocked(this.meta.lockedCardIds, anchor.player.cardId)) return j({ error: "card_locked" }, 409);
    const scorerId = playerScorerId(scorerIndex);
    const previous = anchor.player.scorecards?.[hole]?.[scorerId] ?? null;
    if (recovery && recovery.previous !== undefined && recovery.previous !== previous) return j({ error: "recovery_edit_conflict" }, 409);
    if (watch) {
      const rejected = checkWatchScore(watch.op, target, anchor.player, scorerId);
      if (rejected) return rejected;
    }
    const conflict = recordScoreTargetVote({ players: this.players, target, scorerId, hole, strokes });
    if (!isCardLocked(this.meta.lockedCardIds, anchor.player.cardId) && this.meta.cardAttestations) {
      const key = cardKey(anchor.player.cardId);
      if (this.meta.cardAttestations[key]?.length) {
        const next = { ...this.meta.cardAttestations };
        delete next[key];
        this.meta.cardAttestations = next;
      }
    }
    recordLiveRecovery(me, recovery);
    await this.persist(watch ? { [watch.key]: addWatchReceipt(watch.receipts, watch.op) } : undefined);
    if (conflict) {
      this.sendAll({ type: "conflict", ...conflict, from: conflict.values[0] ?? null, to: conflict.values[1] ?? null }, conflict.cardId);
    }
    this.broadcast();
    return watch ? j({ sequence: watch.op.sequence }) : j(this.snapshot());
  }

  private async mine(authMember: string | null): Promise<Response> {
    const meta = this.meta;
    if (!meta) return j({ error: "not_live" }, 409);
    const onCard = this.isSocketActor(authMember);
    if (!onCard && meta.status !== "live") return j({ error: "not_live" }, 409);
    if (!onCard && meta.casual) {
      const pending = authMember ? meta.joinRequests?.find((request) => request.memberId === authMember) : null;
      const pendingJoin = pending ? { id: pending.id, name: pending.name, cardId: pending.cardId } : null;
      return j({ status: "live", cardId: null, playerIndex: null, cardmates: [], pendingJoin });
    }
    const ledgers = onCard ? await readShotLedgers(this.state.storage, meta, this.players, authMember) : {};
    if (this.meta !== meta) return j({ error: "not_live" }, 409);
    return j(mineData(meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline, ledgers));
  }

  /** Casual round: the authenticated caller joins (added once, on the single card "c0"). No-op if already in.
   *  After the card has a scored hole, a new player waits until someone already on the card approves. */
  private async join(authMember: string | null, name?: string, photoRaw?: unknown): Promise<Response> {
    if (!this.meta || this.meta.status !== "live") return j({ error: "round_not_live" }, 409);
    if (!authMember) return j({ error: "unauthorized" }, 401);
    const photo = sanitizeProfilePhoto(photoRaw);
    const displayName = String(name || "Player").slice(0, 60);
    const existing = this.players.find((player) => player.memberId === authMember);
    if (existing && !existing.removed) {
      if (photo && existing.photo !== photo) {
        existing.photo = photo;
        await this.persist();
        this.broadcast();
      }
      return j(mineData(this.meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline));
    }
    const cardId = existing?.cardId ?? (this.meta.casual ? "c0" : (this.players.find((player) => !player.removed)?.cardId ?? this.players[0]?.cardId ?? "c0"));
    const activeOnCard = this.players.some((player) => !player.removed && (player.cardId ?? null) === (cardId ?? null));
    if (this.meta.casual && activeOnCard && cardHasScoredHole(this.players, cardId ?? null)) {
      return this.holdJoin({ memberId: authMember, name: displayName, photo, cardId: cardId ?? "c0" });
    }
    this.admitPlayer({ memberId: authMember, name: displayName, photo, cardId: cardId ?? "c0", existing });
    await this.persist();
    this.broadcast();
    return j(mineData(this.meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline));
  }

  private async holdJoin(input: { memberId: string; name: string; photo: string | null; cardId: string }): Promise<Response> {
    if (!this.meta) return j({ error: "round_not_live" }, 409);
    const requests = this.meta.joinRequests ?? [];
    let request = requests.find((row) => row.memberId === input.memberId);
    if (!request) {
      if (requests.filter((row) => row.cardId === input.cardId).length >= 12) return j({ error: "join_full" }, 429);
      request = { id: crypto.randomUUID(), memberId: input.memberId, name: input.name, photo: input.photo, cardId: input.cardId };
      this.meta.joinRequests = [...requests, request];
      await this.persist();
      this.broadcast();
    } else if (request.name !== input.name || (input.photo && request.photo !== input.photo)) {
      request.name = input.name;
      if (input.photo) request.photo = input.photo;
      await this.persist();
      this.broadcast();
    }
    return j({ error: "join_pending", pendingJoin: { id: request.id, name: request.name, cardId: request.cardId } }, 202);
  }

  private admitPlayer(input: { memberId: string; name: string; photo: string | null; cardId: string; existing?: PlayerState }): void {
    const existing = input.existing;
    if (existing) {
      if (input.photo && existing.photo !== input.photo) existing.photo = input.photo;
      if (existing.removed) {
        const cardKey = existing.cardId ?? null;
        const teamTakenByPair = Boolean(existing.team) && this.players.filter(
          (p) => p !== existing && !p.removed && (p.cardId ?? null) === cardKey && p.team === existing.team,
        ).length >= 2;
        existing.removed = false;
        existing.name = input.name;
        existing.scores = {};
        existing.scorecards = {};
        existing.scoredBy = {};
        existing.throws = undefined;
        existing.recoveryOrders = undefined;
        if (teamTakenByPair) existing.team = null;
      }
      return;
    }
    this.players.push({
      memberId: input.memberId,
      name: input.name,
      division: null,
      startingHole: null,
      cardId: input.cardId,
      scores: {},
      scorecards: {},
      ctpEligible: this.meta?.ctpBuyInRequired !== true,
      photo: input.photo,
    });
  }

  private joinActor(authMember: string | null, id: string): { request: JoinRequest } | Response {
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    if (!id) return j({ error: "not_found" }, 404);
    const me = authMember ? this.players.find((player) => player.memberId === authMember && !player.removed) : undefined;
    if (!me) return j({ error: "not_on_card" }, 403);
    const request = (this.meta.joinRequests || []).find((row) => row.id === id);
    if (!request) return j({ error: "not_found" }, 404);
    if ((request.cardId ?? null) !== (me.cardId ?? null)) return j({ error: "wrong_card" }, 403);
    return { request };
  }

  private async approveJoin(body: { id?: unknown }, authMember: string | null): Promise<Response> {
    const id = typeof body.id === "string" ? body.id : "";
    const actor = this.joinActor(authMember, id);
    if (actor instanceof Response) return actor;
    if (!this.meta) return j({ error: "not_live" }, 409);
    if (isCardLocked(this.meta.lockedCardIds, actor.request.cardId)) return j({ error: "card_locked" }, 409);
    const existing = this.players.find((player) => player.memberId === actor.request.memberId);
    this.admitPlayer({
      memberId: actor.request.memberId,
      name: actor.request.name,
      photo: actor.request.photo,
      cardId: actor.request.cardId,
      existing,
    });
    this.meta.joinRequests = (this.meta.joinRequests || []).filter((row) => row.id !== actor.request.id);
    await this.persist();
    this.broadcast();
    return j(mineData(this.meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline));
  }

  private async declineJoin(body: { id?: unknown }, authMember: string | null): Promise<Response> {
    const id = typeof body.id === "string" ? body.id : "";
    const actor = this.joinActor(authMember, id);
    if (actor instanceof Response) return actor;
    if (!this.meta) return j({ error: "not_live" }, 409);
    this.meta.joinRequests = (this.meta.joinRequests || []).filter((row) => row.id !== actor.request.id);
    await this.persist();
    this.broadcast();
    return j(mineData(this.meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline));
  }

  /** Add a non-member guest to the caller's card (the caller must already be on the round). A pair label
   *  (team) may be supplied so a doubles walk-on is pairable immediately; it's stored as-is (the pairing
   *  is validated at scoring time once two players share a label), matching how start() records teams. */
  private async addGuest(authMember: string | null, name?: string, team?: string): Promise<Response> {
    if (!this.meta || this.meta.status !== "live") return j({ error: "round_not_live" }, 409);
    const me = authMember ? this.players.find((p) => p.memberId === authMember && !p.removed) : undefined;
    if (!me) return j({ error: "not_on_card" }, 403);
    if (isCardLocked(this.meta.lockedCardIds, me.cardId)) return j({ error: "card_locked" }, 409);
    const nm = String(name || "").trim();
    if (!nm) return j({ error: "name_required" }, 400);
    this.players.push({ memberId: null, name: nm.slice(0, 60), division: null, team: normalizePairLabel(team), startingHole: null, cardId: me.cardId ?? "c0", scores: {}, scorecards: {}, ctpEligible: this.meta.ctpBuyInRequired !== true });
    await this.persist();
    this.broadcast();
    return j(mineData(this.meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline));
  }

  /** Remove a player from the card — a casual-round player who registered by accident, had to leave
   *  before the round ended, or no-showed. Authorized from the Worker-trusted identity ONLY (body
   *  identity is for targeting, never auth): an admin may remove anyone; otherwise the caller must be a
   *  member on the SAME card as the target, and may remove themselves. Targets by index, then memberId,
   *  then name; if a name is supplied it must still match the player now at that index, so a stale or
   *  shifted index can't drop the wrong person. Splicing re-indexes later players — every client
   *  re-renders from the returned card (the remover) or the broadcast snapshot. */
  private async removePlayer(b: RemoveBody, authMember: string | null, authAdmin: boolean): Promise<Response> {
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    let idx = -1;
    if (typeof b.index === "number" && Number.isInteger(b.index)) idx = b.index;
    else if (b.memberId) idx = this.players.findIndex((p) => !p.removed && p.memberId === b.memberId);
    else if (b.name) idx = this.players.findIndex((p) => !p.removed && p.name === b.name);
    const target = idx >= 0 ? this.players[idx] : undefined;
    if (!target || target.removed) return j({ error: "no_player" }, 404);
    if (b.name != null && target.name !== b.name) return j({ error: "player_moved" }, 409); // stale index guard
    if (!authAdmin) {
      const me = authMember ? this.players.find((p) => p.memberId === authMember && !p.removed) : undefined;
      if (!me) return j({ error: "not_on_card" }, 403);
      if ((me.cardId ?? null) !== (target.cardId ?? null)) return j({ error: "wrong_card" }, 403);
      if (isCardLocked(this.meta.lockedCardIds, me.cardId)) return j({ error: "card_locked" }, 409);
    }
    // Soft-DNF keeps the player's entered scores visible for reference while excluding them from unfinished-hole
    // checks; full removal tombstones the slot and clears scores/votes so indexes never shift.
    if (authAdmin && b.dnf === true) {
      target.dnf = true;
      target.removed = true;
    } else {
      target.removed = true;
      target.scores = {};
      target.scorecards = {};
      target.scoredBy = {};
    }
    this.locations.delete(idx);
    this.liveCtps = reconcileLiveCtpsAfterRemoval(this.liveCtps, this.players, idx, target.cardId ?? null, new Date().toISOString());
    const scoring = scoringState(this.meta, this.players);
    if (scoring.error) purgeScorerVotes(this.players, idx, this.meta.holes);
    else purgeScoreTargetScorerVotes(this.players, idx, this.meta.holes, scoring.targets); // drop this player's votes on cardmates + re-derive consensus, so a leaver can't pin a hole in permanent conflict
    await this.persist({ locations: locationsToRecord(this.locations) });
    this.broadcast();
    return j(mineData(this.meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline));
  }

  /** Admin: add a late arrival / walk-on member or guest onto an active live event card. */
  private async adminAddPlayer(b: Record<string, unknown>, authAdmin: boolean): Promise<Response> {
    if (!authAdmin) return j({ error: "forbidden" }, 403);
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    const name = String(b.name ?? "").trim().slice(0, 60);
    if (!name) return j({ error: "name_required" }, 400);
    const memberId = typeof b.memberId === "string" && b.memberId.trim() ? b.memberId.trim().slice(0, 80) : null;
    if (memberId && this.players.some((p) => !p.removed && p.memberId === memberId)) {
      return j({ error: "already_in_round" }, 409);
    }
    const startingHole = typeof b.startingHole === "number" && Number.isInteger(b.startingHole) && b.startingHole >= 1 ? b.startingHole : null;
    const rawCard = typeof b.cardId === "string" && b.cardId.trim() ? b.cardId.trim().slice(0, 32) : null;
    const cardId = rawCard ?? (startingHole != null ? `h${startingHole}` : (this.players.find((p) => !p.removed)?.cardId ?? "c0"));
    const division = typeof b.division === "string" && b.division.trim() ? b.division.trim().slice(0, 60) : null;
    const team = normalizePairLabel(typeof b.team === "string" ? b.team : typeof b.pairLabel === "string" ? b.pairLabel : undefined);
    this.players.push({
      memberId,
      name,
      division,
      team,
      startingHole,
      cardId,
      ctpEligible: b.ctpEligible === true ? true : this.meta.ctpBuyInRequired !== true,
      scores: {},
      scorecards: {},
      photo: sanitizeProfilePhoto(b.photo),
    });
    // Adding someone to a locked card unlocks it so scores can be entered for them.
    const cKey = cardKey(cardId);
    if (Array.isArray(this.meta.lockedCardIds)) this.meta.lockedCardIds = this.meta.lockedCardIds.filter((k) => k !== cKey);
    if (this.meta.cardAttestations) delete this.meta.cardAttestations[cKey];
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  /** Admin: move a player to another card mid-round (updates cardId / startingHole, reconciles CTPs, unlocks affected cards). */
  private async adminMoveCard(b: Record<string, unknown>, authAdmin: boolean): Promise<Response> {
    if (!authAdmin) return j({ error: "forbidden" }, 403);
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    let idx = -1;
    if (typeof b.index === "number" && Number.isInteger(b.index)) idx = b.index;
    else if (typeof b.memberId === "string" && b.memberId) idx = this.players.findIndex((p) => !p.removed && p.memberId === b.memberId);
    const target = idx >= 0 ? this.players[idx] : undefined;
    if (!target || target.removed) return j({ error: "no_player" }, 404);
    const startingHole = typeof b.startingHole === "number" && Number.isInteger(b.startingHole) && b.startingHole >= 1 ? b.startingHole : null;
    const rawCard = typeof b.cardId === "string" && b.cardId.trim() ? b.cardId.trim().slice(0, 32) : null;
    const nextCardId = rawCard ?? (startingHole != null ? `h${startingHole}` : null);
    if (!nextCardId) return j({ error: "card_required" }, 400);
    const prevCardId = target.cardId ?? null;
    target.cardId = nextCardId;
    if (startingHole != null) target.startingHole = startingHole;
    if (prevCardId !== nextCardId) {
      this.liveCtps = reconcileLiveCtpsAfterRemoval(this.liveCtps, this.players, idx, prevCardId, new Date().toISOString());
      for (const cid of [prevCardId, nextCardId]) {
        const k = cardKey(cid);
        if (Array.isArray(this.meta.lockedCardIds)) this.meta.lockedCardIds = this.meta.lockedCardIds.filter((x) => x !== k);
        if (this.meta.cardAttestations) delete this.meta.cardAttestations[k];
      }
    }
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  /** Admin: unlock a locked card (or all cards when cardId omitted) so cardmates can correct scores. */
  private async adminUnlockCard(b: { cardId?: string | null }, authAdmin: boolean): Promise<Response> {
    if (!authAdmin) return j({ error: "forbidden" }, 403);
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    if (b.cardId == null || b.cardId === "") {
      this.meta.lockedCardIds = [];
      this.meta.cardAttestations = {};
    } else {
      const k = cardKey(b.cardId);
      this.meta.lockedCardIds = (this.meta.lockedCardIds || []).filter((x) => x !== k);
      if (this.meta.cardAttestations) delete this.meta.cardAttestations[k];
    }
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  /** Admin: reopen an accidentally finalized round back to live so scores/cards can be fixed and re-finalized. */
  private async adminReopen(authAdmin: boolean): Promise<Response> {
    if (!authAdmin) return j({ error: "forbidden" }, 403);
    if (!this.meta) return j({ error: "not_started" }, 409);
    if (this.meta.status !== "final") return j({ error: "not_final" }, 409);
    this.meta.status = "live";
    this.meta.lockedCardIds = [];
    this.meta.cardAttestations = {};
    await this.persist();
    if (this.meta.weather) await this.scheduleWeatherAlarm();
    this.broadcast();
    return j(this.snapshot());
  }

  /** Admin: switch the layout of an in-progress round in-place (preserves entered strokes by hole number). */
  private async adminChangeLayout(b: Record<string, unknown>, authAdmin: boolean): Promise<Response> {
    if (!authAdmin) return j({ error: "forbidden" }, 403);
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    const rawHoles = Array.isArray(b.holes) ? b.holes : [];
    const holes = rawHoles
      .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === "object" && typeof (h as { hole?: unknown }).hole === "number" && typeof (h as { par?: unknown }).par === "number"))
      .map((h) => {
        const points = puttingStationPoints(h.points as number | undefined);
        return {
          hole: Number(h.hole),
          par: Number(h.par),
          distance_ft: typeof h.distance_ft === "number" ? h.distance_ft : null,
          ...(points != null && points > 1 ? { points } : {}),
          tee_sign_id: typeof h.tee_sign_id === "number" ? h.tee_sign_id : null,
          tee: holeMarker(h.tee as never),
          target: holeMarker(h.target as never),
        };
      });
    if (!holes.length) return j({ error: "invalid_layout" }, 400);
    const validHoleNums = new Set(holes.map((h) => h.hole));
    for (const player of this.players) {
      if (player.scores) {
        for (const key of Object.keys(player.scores)) {
          if (!validHoleNums.has(Number(key))) delete player.scores[Number(key)];
        }
      }
      if (player.scorecards) {
        for (const key of Object.keys(player.scorecards)) {
          if (!validHoleNums.has(Number(key))) delete player.scorecards[Number(key)];
        }
      }
    }
    this.meta.holes = holes;
    if (typeof b.layoutId === "number") this.meta.layoutId = b.layoutId;
    if (typeof b.layoutName === "string") this.meta.layoutName = b.layoutName;
    this.meta.overrides = {};
    this.ratingBaseline = null;
    this.warmedLayoutId = undefined;
    this.warmRatingBaseline();
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  private async updatePairs(b: PairAssignmentBody, authMember: string | null, authAdmin: boolean): Promise<Response> {
    if (!authAdmin && authMember) {
      const me = this.players.find((p) => p.memberId === authMember && !p.removed);
      if (me && isCardLocked(this.meta?.lockedCardIds, me.cardId)) return j({ error: "card_locked" }, 409);
    }
    const result = updateLivePairs({ meta: this.meta, players: this.players, body: b, authMember, authAdmin });
    if (!result.ok) return j(result.body, result.status);
    if (result.changed) {
      this.players = result.players;
      await this.persist();
      this.broadcast();
    }
    return j(mineData(this.meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline));
  }

  // Round-scoped single-use override of a hole's par/distance. Admin-gated at the Worker and enforced here too.
  // The layout is never mutated, so the hole reverts to its verified value once this round ends.
  private async override(b: OverrideBody, authAdmin: boolean): Promise<Response> {
    if (!authAdmin) return j({ error: "forbidden" }, 403);
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    const hole = Number(b.hole);
    if (!this.meta.holes.some((h) => h.hole === hole)) return j({ error: "bad_hole" }, 400);
    const overrides = this.meta.overrides ?? (this.meta.overrides = {});
    if (b.clear) {
      delete overrides[String(hole)];
    } else {
      const entry: { par?: number; distance_ft?: number } = {};
      const par = Number(b.par);
      const dist = Number(b.distance_ft);
      if (b.par != null && Number.isInteger(par) && par >= 1 && par <= 15) entry.par = par;
      if (b.distance_ft != null && Number.isFinite(dist) && dist >= 20 && dist <= 2000) entry.distance_ft = Math.round(dist);
      if (entry.par == null && entry.distance_ft == null) return j({ error: "empty_override" }, 400);
      overrides[String(hole)] = entry;
    }
    this.ratingBaseline = null;
    this.warmRatingBaseline();
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  /** Admin: scrap the current round entirely (mis-started, wrong layout/format, etc.) and reset the DO to
   *  an empty "none" state. The Worker route separately returns the event to "scheduled" in D1. Refused
   *  once finalized — that round's results are already written, so it must not be silently reset. */
  private async cancel(authAdmin: boolean): Promise<Response> {
    if (!authAdmin) return j({ error: "forbidden" }, 403);
    if (this.meta?.status === "final") return j({ error: "round_already_final" }, 409);
    this.meta = null;
    this.players = [];
    this.liveCtps = {};
    this.locations = new Map();
    await this.persist({ locations: {} });
    await this.state.storage.deleteAlarm(); // round reset — stop the background weather refresh
    this.broadcast(); // push the "none" snapshot so live viewers/scorekeepers see the round end
    return j(this.snapshot());
  }

  private async finalize(authMember: string | null, authAdmin: boolean, force = false): Promise<Response> {
    const meta = this.meta;
    const ledgers = meta?.status === "live" ? await readShotLedgers(this.state.storage, meta, this.players) : {};
    if (this.meta !== meta) return j({ error: "recovery_scope_changed" }, 409);
    return finalizeLiveEvent({
      meta: this.meta,
      players: this.players,
      liveCtps: this.liveCtps,
      shotLedgers: ledgers,
      env: this.env,
      authMember,
      authAdmin,
      force,
      persist: () => this.persist(),
      broadcast: () => this.broadcast(),
      onCommitted: async () => {
        this.locations = new Map();
        await this.state.storage.put("locations", {});
        await this.state.storage.deleteAlarm();
      },
    });
  }

  /** Anyone on the card can lock it once every hole has a living consensus score. */
  private async finishCard(body: { playerIndex?: number; recovery?: unknown }, authMember: string | null, authAdmin: boolean): Promise<Response> {
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    const meIndex = authMember ? this.players.findIndex((player) => player.memberId === authMember && !player.removed) : -1;
    const me = meIndex >= 0 ? this.players[meIndex] : undefined;
    if (!me && !authAdmin) return j({ error: "not_on_card" }, 403);
    const requested = Number(body.playerIndex);
    if (body.recovery !== undefined && !matchesLiveRecoveryScope(body.recovery, this.meta, me, meIndex)) {
      return j({ error: "recovery_scope_changed" }, 409);
    }
    const voterIndex = Number.isInteger(requested) ? requested : meIndex;
    const voter = voterIndex >= 0 ? this.players[voterIndex] : undefined;
    if (!voter || voter.removed) return j({ error: "no_player" }, 404);
    if (!authAdmin) {
      if (!me) return j({ error: "not_on_card" }, 403);
      if ((me.cardId ?? null) !== (voter.cardId ?? null)) return j({ error: "wrong_card" }, 403);
      if (!canEnterScorecard(voter, authMember)) return j({ error: "wrong_scorer" }, 403);
    }
    const cardId = voter.cardId ?? null;
    if (isCardLocked(this.meta.lockedCardIds, cardId)) return j(this.snapshot());
    const scoring = scoringState(this.meta, this.players);
    if (scoring.globalError) return invalidScoreTargetsResponse(scoring.globalError);
    const cardError = scoring.cardErrors.find((err) => (err.cardId ?? null) === cardId);
    if (cardError) return invalidScoreTargetsResponse(cardError);
    const issues = issuesForCard(scorecardIssues(this.meta, this.players, this.meta.holes, scoring), cardId);
    if (issues.conflicts.length || issues.missing.length) {
      return j({ error: "scorecard_incomplete", conflicts: issues.conflicts, missing: issues.missing }, 409);
    }
    const key = cardKey(cardId);
    const votes = { ...(this.meta.cardAttestations || {}) };
    const agreed = new Set(votes[key] || []);
    agreed.add(voterIndex);
    votes[key] = [...agreed];
    this.meta.cardAttestations = votes;
    const attestation = attestationForCard(this.meta.cardAttestations, this.players, cardId);
    if (!attestation.complete) {
      await this.persist();
      this.broadcast();
      return j(this.snapshot());
    }
    if (this.meta.casual) {
      const res = await this.finalize(authMember, authAdmin, false);
      if (res.status !== 200) return res;
      const fin = (await res.json().catch(() => ({}))) as { forced?: boolean };
      return j({ ...this.snapshot(), ...(fin.forced ? { forced: true } : {}) });
    }
    const locked = Array.isArray(this.meta.lockedCardIds) ? this.meta.lockedCardIds.slice() : [];
    if (!locked.includes(key)) locked.push(key);
    this.meta.lockedCardIds = locked;
    delete this.meta.cardAttestations[key];
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  private async claimCtp(b: CtpVoteBody, authMember: string | null, authAdmin: boolean): Promise<Response> {
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    if (this.meta.casual) return j({ error: "not_event_ctp" }, 409);
    const ctpId = Number(b.ctpId);
    const hole = Number(b.hole);
    if (!Number.isInteger(ctpId) || ctpId <= 0) return j({ error: "invalid_ctp" }, 400);
    if (b.retract === true) {
      const meIndex = authMember ? this.players.findIndex((player) => player.memberId === authMember && !player.removed) : -1;
      const me = meIndex >= 0 ? this.players[meIndex] : undefined;
      if (!authAdmin && !me) return j({ error: "not_on_card" }, 403);
      const scorerIndex = typeof b.scorerIndex === "number" ? b.scorerIndex : meIndex;
      const scorer = this.players[scorerIndex];
      if (!scorer || scorer.removed) return j({ error: "bad_scorer" }, 400);
      if (!authAdmin) {
        if ((me?.cardId ?? null) !== (scorer.cardId ?? null)) return j({ error: "wrong_card" }, 403);
        if (!canCastCtpVote(scorer, authMember, false)) return j({ error: "wrong_scorer" }, 403);
      }
      const retracted = retractCtpVote({
        store: this.liveCtps,
        players: this.players,
        ctpId,
        scorerIndex,
        cardId: scorer.cardId ?? null,
      });
      this.liveCtps = retracted.store;
      await this.persist();
      this.broadcast();
      return j({
        ok: true,
        leader: retracted.leader,
        snapshot: authAdmin && !me ? this.snapshot() : mineData(this.meta, this.players, authMember, this.liveCtps, this.cardLocations(authMember), this.ratingBaseline),
      });
    }
    const nomineeIndex = Number(b.nomineeIndex);
    if (!this.meta.holes.some((item) => item.hole === hole)) return j({ error: "bad_hole" }, 400);
    if (!Number.isInteger(nomineeIndex) || nomineeIndex < 0) return j({ error: "no_player" }, 400);

    const meIndex = authMember ? this.players.findIndex((player) => player.memberId === authMember && !player.removed) : -1;
    const me = meIndex >= 0 ? this.players[meIndex] : undefined;
    if (!authAdmin) {
      if (!me) return j({ error: "not_on_card" }, 403);
    }
    if (b.scorerIndex != null && (!Number.isInteger(b.scorerIndex) || b.scorerIndex < 0)) return j({ error: "bad_scorer" }, 400);
    const scorerIndex = typeof b.scorerIndex === "number" ? b.scorerIndex : authAdmin ? nomineeIndex : meIndex;
    const scorer = this.players[scorerIndex];
    if (!scorer || scorer.removed) return j({ error: "bad_scorer" }, 400);
    if (!authAdmin) {
      if ((me?.cardId ?? null) !== (scorer.cardId ?? null)) return j({ error: "wrong_card" }, 403);
      if (!canCastCtpVote(scorer, authMember, false)) return j({ error: "wrong_scorer" }, 403);
    }

    const result = recordCtpVote({
      store: this.liveCtps,
      players: this.players,
      ctp: { id: ctpId, hole, division: b.division ?? null },
      nomineeIndex,
      scorerIndex,
      now: new Date().toISOString(),
    });
    if (!result.ok) return j({ error: result.error }, result.status);
    this.liveCtps = result.store;
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  private async forgetCtp(b: { ctpId?: number }, authAdmin: boolean): Promise<Response> {
    if (!authAdmin) return j({ error: "forbidden" }, 403);
    const ctpId = Number(b.ctpId);
    if (!Number.isInteger(ctpId) || ctpId <= 0) return j({ error: "invalid_ctp" }, 400);
    const next = dropLiveCtp(this.liveCtps, ctpId);
    if (next === this.liveCtps) return j(this.snapshot());
    this.liveCtps = next;
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  private async overlayMap(body: { hole?: unknown; kind?: unknown; lat?: unknown; lng?: unknown }, authMember: string | null): Promise<Response> {
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    if (!authMember) return j({ error: "unauthorized" }, 401);
    const onCard = this.players.some((player) => player.memberId === authMember && !player.removed);
    if (!onCard) return j({ error: "not_on_card" }, 403);
    const holeNum = Number(body.hole);
    const kind = normalizeMapMarkKind(body.kind);
    const parsed = parseLocationBody(body);
    if (!Number.isInteger(holeNum) || !kind || !parsed) return j({ error: "invalid_mark" }, 400);
    const hole = this.meta.holes.find((row) => row.hole === holeNum);
    if (!hole) return j({ error: "bad_hole" }, 400);
    const label = kind === "tee" ? (hole.tee?.label || "Tee") : (hole.target?.label || "Basket");
    const marker = holeMarker({ label, lat: parsed.lat, lng: parsed.lng });
    if (kind === "tee") hole.tee = marker;
    else hole.target = marker;
    await this.persist();
    this.broadcast();
    return j(this.snapshot());
  }

  private async pingLocation(body: unknown, authMember: string | null): Promise<Response> {
    if (!this.meta || this.meta.status !== "live") return j({ error: "not_live" }, 409);
    if (!isLoggedInMemberId(authMember)) return j({ error: "members_only" }, 403);
    const parsed = parseLocationBody(body);
    if (!parsed) return j({ error: "bad_location" }, 400);
    if (!locationOnCourse(parsed.lat, parsed.lng, this.meta.holes)) return j({ error: "off_course" }, 400);
    const meIndex = this.players.findIndex((player) => player.memberId === authMember && !player.removed);
    if (meIndex < 0) return j({ error: "not_on_card" }, 403);
    const prev = this.locations.get(meIndex);
    this.locations.set(meIndex, { lat: parsed.lat, lng: parsed.lng, at: Date.now() });
    const me = this.players[meIndex];
    const photo = sanitizeProfilePhoto((body as { photo?: unknown }).photo);
    let photoChanged = false;
    if (me && photo && me.photo !== photo) {
      me.photo = photo;
      photoChanged = true;
    }
    if (photoChanged) await this.persist();
    else await this.persistLocations();
    if (photoChanged || locationMoved(prev, parsed)) this.broadcast();
    return j({ ok: true });
  }

  private async saveThrows(body: unknown, authMember: string | null, authAdmin: boolean): Promise<Response> {
    if (hasShotLedgerEdit(body)) {
      return saveShotLedger(body, authMember, {
        getRound: () => ({ meta: this.meta, players: this.players }),
        storage: this.state.storage,
        persist: (entries) => this.persist(entries),
      });
    }
    if (!this.meta) return j({ error: "not_live" }, 409);
    const parsed = parseThrowsBody(body);
    if (!parsed) return j({ error: "bad_throws" }, 400);
    if (!this.meta.holes.some((hole) => hole.hole === parsed.hole)) return j({ error: "bad_hole" }, 400);
    const meIndex = authMember ? this.players.findIndex((player) => player.memberId === authMember && !player.removed) : -1;
    const me = meIndex >= 0 ? this.players[meIndex] : undefined;
    if (!me && !authAdmin) return j({ error: "not_on_card" }, 403);
    const requested = Number((body as { scorerIndex?: unknown }).scorerIndex);
    const index = Number.isInteger(requested) ? requested : meIndex;
    const player = index >= 0 ? this.players[index] : undefined;
    if (!player || player.removed) return j({ error: "no_player" }, 404);
    if (!authAdmin) {
      if (!me) return j({ error: "not_on_card" }, 403);
      if ((me.cardId ?? null) !== (player.cardId ?? null)) return j({ error: "wrong_card" }, 403);
      if (!canEnterScorecard(player, authMember) && index !== meIndex) return j({ error: "wrong_scorer" }, 403);
    }
    const recovery = checkLiveRecovery((body as { recovery?: unknown }).recovery, this.meta, me, meIndex, ["throws", index, parsed.hole]);
    if (typeof recovery === "string") return j({ error: recovery }, recovery === "invalid_recovery" ? 400 : 409);
    if (recovery?.duplicate) return j({ ok: true, hole: parsed.hole, throws: player.throws?.[parsed.hole]?.length ?? 0, snapshot: this.snapshot() });
    if (this.meta.status !== "live") return j({ error: "not_live" }, 409);
    if (!authAdmin && isCardLocked(this.meta.lockedCardIds, player.cardId)) return j({ error: "card_locked" }, 409);
    if (recovery && recovery.previous !== undefined) {
      const previous = parseThrowsBody({ hole: parsed.hole, throws: recovery.previous });
      if (!previous || JSON.stringify(previous.throws) !== JSON.stringify(player.throws?.[parsed.hole] ?? [])) {
        return j({ error: "recovery_edit_conflict" }, 409);
      }
    }
    player.throws = { ...(player.throws || {}), [parsed.hole]: parsed.throws };
    player.throwAt = Date.now();
    const discColor = sanitizeDiscColor((body as { discColor?: unknown }).discColor);
    if (discColor) player.discColor = discColor;
    recordLiveRecovery(me, recovery);
    await this.persist();
    this.broadcast();
    void persistLiveThrows(this.env, this.meta, player.memberId, parsed.hole, parsed.throws);
    return j({ ok: true, hole: parsed.hole, throws: parsed.throws.length, ...(recovery ? { snapshot: this.snapshot() } : {}) });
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
      if (changed && next && this.meta?.status === "live") this.broadcast();
    }).catch(() => {
      if (token === this.ratingBaselineToken) this.warmedLayoutId = undefined;
    });
  }

  private exclusive<T>(callback: () => Promise<T>): Promise<T> {
    return this.state.blockConcurrencyWhile ? this.state.blockConcurrencyWhile(callback) : callback();
  }

  private async sharing(request: Request, code: string, actor: string | null): Promise<Response> {
    if (!actor) return j({ error: "unauthorized" }, 401);
    const settings = async () => {
      const access = this.meta
        ? { owner: this.meta.casual === true && this.meta.createdBy === actor, onCard: this.isSocketActor(actor) }
        : await archivedRoundActor(this.env.DB, code, actor);
      const { owner, onCard } = access;
      if (request.method === "GET") {
        if (!owner && !onCard) return j({ error: "not_on_card" }, 403);
        const row = await readRoundSharing(this.env.DB, code);
        return j({ owner, visibility: row?.visibility ?? "public", includeMarked: row ? row.include_marked === 1 : true });
      }
      if (!owner) return j({ error: "forbidden" }, 403);
      let body: Record<string, unknown> | null;
      try {
        body = await readJson(request, 1024);
      } catch (e) {
        if (e instanceof RequestBodyTooLargeError) return j({ error: "request_too_large" }, 413);
        throw e;
      }
      const { visibility, includeMarked } = (body ?? {}) as { visibility?: unknown; includeMarked?: unknown };
      if (!isRoundVisibility(visibility) || typeof includeMarked !== "boolean") return j({ error: "invalid_visibility" }, 400);
      const result = await updateRoundSharing(this.env.DB, code, visibility, includeMarked);
      for (const socket of this.state.getWebSockets()) {
        if (!this.socketActor(socket)) {
          try { socket.close?.(4403, "Sharing changed"); } catch { /* already closed */ }
        }
      }
      return j({ ...result, owner: true });
    };
    return request.method === "PUT" ? this.exclusive(settings) : settings();
  }

  private isSocketActor(actor: string | null): boolean {
    return !!actor && this.players.some((p) => !p.removed && p.memberId === actor);
  }

  private socketActor(socket: LiveSocket): string | null {
    const attachment = socket.deserializeAttachment?.() as SocketAudience | undefined;
    if (this.expired(attachment)) return null;
    return attachment?.admin && !this.meta?.casual ? attachment.actor ?? null
      : this.isSocketActor(attachment?.actor ?? null) ? attachment?.actor ?? null : null;
  }

  private expired(audience: SocketAudience | undefined): boolean {
    return typeof audience?.expiresAt === "number" && Date.now() >= audience.expiresAt;
  }

  private async handleWs(request: Request, actor: string | null, admin: boolean): Promise<Response> {
    const protocol = request.headers.get("Sec-WebSocket-Protocol");
    return this.exclusive(async () => {
      const casualCode = this.meta?.roundCode || request.headers.get("X-Round-Code");
      const scoring = protocol === SCORER_SOCKET && (this.isSocketActor(actor) || (!casualCode && !!actor && admin));
      if (protocol === SCORER_SOCKET && !scoring) return j({ error: "forbidden" }, 403);
      let includeMarked = true;
      const hideJoinCode = request.headers.has("X-Watch-Key");
      let viewerActor = null;
      if (casualCode && !scoring) {
        const access = await roundViewerAccess(this.env.DB, casualCode, request.headers.get("X-Watch-Key"));
        if (!access.allowed) {
          if (!this.isSocketActor(actor)) return j({ error: "not_found" }, 404);
          viewerActor = actor;
        }
        includeMarked = access.includeMarked;
      }
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.state.acceptWebSocket(server);
      const expires = request.headers.get("X-Auth-Expires");
      const expiresAt = (scoring || viewerActor) && expires !== null ? Number(expires) : null;
      server.serializeAttachment({ actor: scoring ? actor : null, admin: scoring && admin, includeMarked, hideJoinCode, viewerActor, expiresAt } satisfies SocketAudience);
      try { server.send(JSON.stringify(this.socketSnapshot(scoring ? actor : null, includeMarked, hideJoinCode, this.snapshot(), scoring && admin && !casualCode))); } catch { /* disconnected */ }
      const headers = protocol === SPECTATOR_SOCKET || protocol === SCORER_SOCKET ? { "Sec-WebSocket-Protocol": protocol } : undefined;
      return new Response(null, { status: 101, webSocket: client, headers });
    });
  }

  private cardLocations(actor: string | null) {
    const indexes = this.cardIndexes(actor);
    return new Map(Array.from(this.locations).filter(([index]) => indexes.has(index)));
  }

  private cardIndexes(actor: string | null): Set<number> {
    const player = actor && this.players.find((row) => row.memberId === actor && !row.removed);
    if (!player) return new Set();
    const indexes = this.players.flatMap((row, index) => !row.removed && row.cardId === player.cardId ? [index] : []);
    return new Set(indexes);
  }

  private socketSnapshot(actor: string | null, includeMarked = true, hideJoinCode = false, data = this.snapshot(), isAdmin = false) {
    if (!actor) return { type: "snapshot", ...spectatorSnapshot(data, includeMarked, hideJoinCode), observedAt: Date.now() };
    if (isAdmin && !this.meta?.casual) {
      return { type: "snapshot", ...data, observedAt: Date.now() };
    }
    const indexes = this.cardIndexes(actor);
    const players = data.players.map((player) => indexes.has(player.index) ? player : { ...player, throws: {}, scorecards: {}, throwAt: null });
    const playerLocations = data.playerLocations.filter((row) => indexes.has(row.index));
    return { type: "snapshot", ...data, players, playerLocations, observedAt: Date.now() };
  }

  webSocketMessage(socket: LiveSocket, message: string | ArrayBuffer): void {
    const audience = socket.deserializeAttachment?.() as SocketAudience | undefined;
    if (this.expired(audience)) {
      socket.close?.(4403, "Session expired");
      return;
    }
    if (message === "ping") {
      try { socket.send('{"type":"pong"}'); } catch { /* disconnected */ }
    }
  }

  private sendAll(obj: unknown, cardId: string | null): void {
    const msg = JSON.stringify(obj);
    for (const ws of this.state.getWebSockets()) {
      const actor = this.socketActor(ws);
      const audience = ws.deserializeAttachment?.() as SocketAudience | undefined;
      if (!actor) continue;
      if (audience?.admin && !this.meta?.casual) {
        try { ws.send(msg); } catch { /* disconnected */ }
        continue;
      }
      if (!this.players.some((p) => !p.removed && p.memberId === actor && p.cardId === cardId)) continue;
      try { ws.send(msg); } catch { /* disconnected */ }
    }
  }

  private broadcast(): void {
    const sockets = this.state.getWebSockets();
    if (!sockets.length) return;
    const data = this.snapshot();
    const viewer = new Map<string, string>();
    const frame = (audience: SocketAudience | undefined) => {
      const marked = audience?.includeMarked !== false;
      const hideCode = audience?.hideJoinCode === true;
      const key = String(marked) + String(hideCode);
      const existing = viewer.get(key);
      if (existing) return existing;
      const message = JSON.stringify(this.socketSnapshot(null, marked, hideCode, data));
      viewer.set(key, message);
      return message;
    };
    for (const ws of sockets) {
      const audience = ws.deserializeAttachment?.() as SocketAudience | undefined;
      const actor = this.socketActor(ws);
      try {
        if (this.expired(audience) || (audience?.actor && !actor) || (audience?.viewerActor && !this.isSocketActor(audience.viewerActor))) {
          ws.close?.(4403, "Card access changed");
        } else {
          const isAdminSocket = Boolean(audience?.admin && !this.meta?.casual);
          ws.send(actor ? JSON.stringify(this.socketSnapshot(actor, true, false, data, isAdminSocket)) : frame(audience));
        }
      } catch { /* disconnected */ }
    }
  }
}

async function persistLiveThrows(
  env: LiveEnv,
  meta: LiveMeta,
  memberId: string | null | undefined,
  hole: number,
  throws: unknown,
): Promise<void> {
  const layoutId = Number(meta.layoutId);
  if (!Number.isInteger(layoutId) || layoutId <= 0) return;
  try {
    await replacePlayerHoleMarks(env.DB, {
      layoutId,
      hole,
      roundCode: shotRoundKey(meta.roundCode, meta.eventId),
      memberId: memberId || "",
      throws,
    });
  } catch {
    /* heatmap ingest never blocks scoring */
  }
}
