import { normalizeMapMarkKind } from "./course-map-marks.js";
import { holeMarker } from "./db-courses.js";
import { replacePlayerHoleMarks } from "./db-hole-shot-marks.js";
import { sanitizeDiscColor } from "./disc-color-routes.js";
import { shotRoundKey } from "./hole-shot-marks.js";
import { finalize } from "./live-admin-ops.js";
import { playerScorerId, recordScoreTargetVote } from "./live-consensus.js";
import { canCastCtpVote, dropLiveCtp, recordCtpVote, retractCtpVote } from "./live-ctp.js";
import { isLoggedInMemberId, locationMoved, locationOnCourse, parseLocationBody } from "./live-locations.js";
import { checkLiveRecovery, liveRecoveryId, matchesLiveRecoveryScope, recordLiveRecovery } from "./live-recovery.js";
import { mineData } from "./live-snapshot.js";
import { cardLocations } from "./live-sockets.js";
import { attestationForCard, canEnterScorecard, cardKey, findPlayer, invalidScoreTargetsResponse, isCardLocked, issuesForCard, resolvedHoles, scoreTargetForBody, scorecardIssues, scoringState, targetAnchor } from "./live-state.js";
import { j, type CtpVoteBody, type LiveDoHost, type LiveEnv, type LiveMeta, type ScoreBody } from "./live-types.js";
import { parseThrowsBody } from "./play-stats.js";
import { sanitizeProfilePhoto } from "./profile-photo.js";
import { hasShotLedgerEdit, saveShotLedger } from "./shot-ledgers.js";
import { addWatchReceipt, beginWatchScore, checkWatchScore, readWatchCard, watchActor, watchReceiptKey, type WatchReceipts, type WatchScope, type WatchScoreOperation, type WatchWrite } from "./watch-do.js";

export async function watchCard(host: LiveDoHost, b: { scope?: WatchScope; deviceId?: string }, authMember: string | null): Promise<Response> {
  const receipts = b.scope && b.deviceId
    ? await host.state.storage.get<WatchReceipts>(watchReceiptKey(b.scope.roundId, b.deviceId))
    : undefined;
  return readWatchCard(host.meta, host.players, authMember, liveRecoveryId(host.meta), b.scope, receipts?.at(-1)?.sequence);
}

export async function watchScore(host: LiveDoHost, b: { scope: WatchScope; deviceId: string; op: WatchScoreOperation }, authMember: string | null): Promise<Response> {
  if (!b.scope || !b.deviceId || !b.op) return j({ error: "invalid_watch_score" }, 400);
  const key = watchReceiptKey(b.scope.roundId, b.deviceId);
  // The durable storage read gates other events. Check scope and mutate before the next await.
  const receipts = (await host.state.storage.get<WatchReceipts>(key)) ?? [];
  const actor = watchActor(host.meta, host.players, authMember, liveRecoveryId(host.meta), b.scope);
  if (actor instanceof Response) return actor;
  const { op } = b;
  const replay = beginWatchScore(receipts, op);
  if (replay) return replay;
  return score(host, { targetId: op.targetId, hole: op.hole, strokes: op.strokes, scorerIndex: actor.actorIndex }, authMember, false, { op, key, receipts });
}

export async function score(host: LiveDoHost, b: ScoreBody, authMember: string | null, authAdmin: boolean, watch?: WatchWrite): Promise<Response> {
  if (!host.meta || (host.meta.status !== "live" && b.recovery === undefined)) return j({ error: "not_live" }, 409);
  const hole = Number(b.hole);
  if (!host.meta.holes.some((h) => h.hole === hole)) return j({ error: "bad_hole" }, 400);
  // JSON null withdraws the vote (hole goes unstarted if nobody else scored it). Narrow with
  // !== null: a `!clear &&` boolean does not narrow `number | null` for the 1–30 range check.
  const strokes = b.strokes === null ? null : Number(b.strokes);
  const holePar = resolvedHoles(host.meta).find((candidate) => candidate.hole === hole)?.par;
  const putting = host.meta.roundConfig?.scoringStyle === "putting";
  const minStrokes = putting ? 0 : 1;
  const maxStrokes = putting ? Math.min(10, holePar ?? 5) : 30;
  if (strokes !== null && (!Number.isInteger(strokes) || strokes < minStrokes || strokes > maxStrokes)) return j({ error: "bad_strokes" }, 400);
  const scoring = scoringState(host.meta, host.players);
  if (scoring.globalError) return invalidScoreTargetsResponse(scoring.globalError); // whole round unscorable (bad config)
  const target = scoreTargetForBody(b, host.players, scoring.targets);
  const anchor = target ? targetAnchor(host.players, target) : null;
  // Isolate a broken pair/card: block ONLY submissions touching a broken player (the target's anchor, else
  // the body player, else the scorer's own slot). A healthy pair keeps scoring even sharing a card — or a
  // single-card casual round — with a broken one.
  if (scoring.brokenPlayers.length) {
    const broken = new Set(scoring.brokenPlayers);
    const bodyPlayer = findPlayer(b, host.players);
    const touchedIndex = anchor
      ? anchor.index
      : bodyPlayer
        ? host.players.indexOf(bodyPlayer)
        : authMember
          ? host.players.findIndex((p) => p.memberId === authMember && !p.removed)
          : -1;
    if (touchedIndex >= 0 && broken.has(touchedIndex)) {
      const err = scoring.cardErrors.find((e) => e.playerIndexes.includes(touchedIndex)) ?? scoring.error;
      if (err) return invalidScoreTargetsResponse({ code: err.code, message: err.message });
    }
  }
  if (!target || !anchor) return j({ error: b.targetId ? "no_target" : "no_player" }, 404); // a removed player is no longer scorable
  const meIndex = authMember ? host.players.findIndex((p) => p.memberId === authMember && !p.removed) : -1;
  const me = meIndex >= 0 ? host.players[meIndex] : undefined;
  // Authorize from the Worker-trusted identity ONLY: an admin may score anyone; otherwise the
  // submitter must be a player on the SAME card as the target. Body identity is for targeting, not auth.
  if (!authAdmin) {
    if (!me) return j({ error: "not_on_card" }, 403);
    if ((me.cardId ?? null) !== (anchor.player.cardId ?? null)) return j({ error: "wrong_card" }, 403);
  }
  if (b.scorerIndex != null && (!Number.isInteger(b.scorerIndex) || b.scorerIndex < 0)) return j({ error: "bad_scorer" }, 400);
  const scorerIndex = typeof b.scorerIndex === "number" ? b.scorerIndex : authAdmin ? anchor.index : meIndex;
  const scorer = host.players[scorerIndex];
  if (!scorer || scorer.removed) return j({ error: "bad_scorer" }, 400);
  if ((scorer.cardId ?? null) !== (anchor.player.cardId ?? null)) return j({ error: "scorer_wrong_card" }, 403);
  if (!authAdmin && !canEnterScorecard(scorer, authMember)) return j({ error: "wrong_scorer" }, 403);
  const recovery = checkLiveRecovery(b.recovery, host.meta, me, meIndex, ["score", scorerIndex, target.id, hole]);
  if (typeof recovery === "string") return j({ error: recovery }, recovery === "invalid_recovery" ? 400 : 409);
  if (recovery?.duplicate) return j(host.snapshot());
  if (host.meta.status !== "live") return j({ error: "not_live" }, 409);
  if (!authAdmin && isCardLocked(host.meta.lockedCardIds, anchor.player.cardId)) return j({ error: "card_locked" }, 409);
  const scorerId = playerScorerId(scorerIndex);
  const previous = anchor.player.scorecards?.[hole]?.[scorerId] ?? null;
  if (recovery && recovery.previous !== undefined && recovery.previous !== previous) return j({ error: "recovery_edit_conflict" }, 409);
  if (watch) {
    const rejected = checkWatchScore(watch.op, target, anchor.player, scorerId);
    if (rejected) return rejected;
  }
  const conflict = recordScoreTargetVote({ players: host.players, target, scorerId, hole, strokes });
  if (!isCardLocked(host.meta.lockedCardIds, anchor.player.cardId) && host.meta.cardAttestations) {
    const key = cardKey(anchor.player.cardId);
    if (host.meta.cardAttestations[key]?.length) {
      const next = { ...host.meta.cardAttestations };
      delete next[key];
      host.meta.cardAttestations = next;
    }
  }
  recordLiveRecovery(me, recovery);
  await host.persist(watch ? { [watch.key]: addWatchReceipt(watch.receipts, watch.op) } : undefined);
  if (conflict) {
    host.sendAll({ type: "conflict", ...conflict, from: conflict.values[0] ?? null, to: conflict.values[1] ?? null }, conflict.cardId);
  }
  host.broadcast();
  return watch ? j({ sequence: watch.op.sequence }) : j(host.snapshot());
}

/** Anyone on the card can lock it once every hole has a living consensus score. */
export async function finishCard(host: LiveDoHost, body: { playerIndex?: number; recovery?: unknown }, authMember: string | null, authAdmin: boolean): Promise<Response> {
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  const meIndex = authMember ? host.players.findIndex((player) => player.memberId === authMember && !player.removed) : -1;
  const me = meIndex >= 0 ? host.players[meIndex] : undefined;
  if (!me && !authAdmin) return j({ error: "not_on_card" }, 403);
  const requested = Number(body.playerIndex);
  if (body.recovery !== undefined && !matchesLiveRecoveryScope(body.recovery, host.meta, me, meIndex)) {
    return j({ error: "recovery_scope_changed" }, 409);
  }
  const voterIndex = Number.isInteger(requested) ? requested : meIndex;
  const voter = voterIndex >= 0 ? host.players[voterIndex] : undefined;
  if (!voter || voter.removed) return j({ error: "no_player" }, 404);
  if (!authAdmin) {
    if (!me) return j({ error: "not_on_card" }, 403);
    if ((me.cardId ?? null) !== (voter.cardId ?? null)) return j({ error: "wrong_card" }, 403);
    if (!canEnterScorecard(voter, authMember)) return j({ error: "wrong_scorer" }, 403);
  }
  const cardId = voter.cardId ?? null;
  if (isCardLocked(host.meta.lockedCardIds, cardId)) return j(host.snapshot());
  const scoring = scoringState(host.meta, host.players);
  if (scoring.globalError) return invalidScoreTargetsResponse(scoring.globalError);
  const cardError = scoring.cardErrors.find((err) => (err.cardId ?? null) === cardId);
  if (cardError) return invalidScoreTargetsResponse(cardError);
  const issues = issuesForCard(scorecardIssues(host.meta, host.players, host.meta.holes, scoring), cardId);
  if (issues.conflicts.length || issues.missing.length) {
    return j({ error: "scorecard_incomplete", conflicts: issues.conflicts, missing: issues.missing }, 409);
  }
  const key = cardKey(cardId);
  const votes = { ...(host.meta.cardAttestations || {}) };
  const agreed = new Set(votes[key] || []);
  agreed.add(voterIndex);
  votes[key] = [...agreed];
  host.meta.cardAttestations = votes;
  const attestation = attestationForCard(host.meta.cardAttestations, host.players, cardId);
  if (!attestation.complete) {
    await host.persist();
    host.broadcast();
    return j(host.snapshot());
  }
  if (host.meta.casual) {
    const res = await finalize(host, authMember, authAdmin, false);
    if (res.status !== 200) return res;
    const fin = (await res.json().catch(() => ({}))) as { forced?: boolean };
    return j({ ...host.snapshot(), ...(fin.forced ? { forced: true } : {}) });
  }
  const locked = Array.isArray(host.meta.lockedCardIds) ? host.meta.lockedCardIds.slice() : [];
  if (!locked.includes(key)) locked.push(key);
  host.meta.lockedCardIds = locked;
  delete host.meta.cardAttestations[key];
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

export async function claimCtp(host: LiveDoHost, b: CtpVoteBody, authMember: string | null, authAdmin: boolean): Promise<Response> {
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  if (host.meta.casual) return j({ error: "not_event_ctp" }, 409);
  const ctpId = Number(b.ctpId);
  const hole = Number(b.hole);
  if (!Number.isInteger(ctpId) || ctpId <= 0) return j({ error: "invalid_ctp" }, 400);
  if (b.retract === true) {
    const meIndex = authMember ? host.players.findIndex((player) => player.memberId === authMember && !player.removed) : -1;
    const me = meIndex >= 0 ? host.players[meIndex] : undefined;
    if (!authAdmin && !me) return j({ error: "not_on_card" }, 403);
    const scorerIndex = typeof b.scorerIndex === "number" ? b.scorerIndex : meIndex;
    const scorer = host.players[scorerIndex];
    if (!scorer || scorer.removed) return j({ error: "bad_scorer" }, 400);
    if (!authAdmin) {
      if ((me?.cardId ?? null) !== (scorer.cardId ?? null)) return j({ error: "wrong_card" }, 403);
      if (!canCastCtpVote(scorer, authMember, false)) return j({ error: "wrong_scorer" }, 403);
    }
    const retracted = retractCtpVote({
      store: host.liveCtps,
      players: host.players,
      ctpId,
      scorerIndex,
      cardId: scorer.cardId ?? null,
    });
    host.liveCtps = retracted.store;
    await host.persist();
    host.broadcast();
    return j({
      ok: true,
      leader: retracted.leader,
      snapshot: authAdmin && !me ? host.snapshot() : mineData(host.meta, host.players, authMember, host.liveCtps, cardLocations(host, authMember), host.ratingBaseline),
    });
  }
  const nomineeIndex = Number(b.nomineeIndex);
  if (!host.meta.holes.some((item) => item.hole === hole)) return j({ error: "bad_hole" }, 400);
  if (!Number.isInteger(nomineeIndex) || nomineeIndex < 0) return j({ error: "no_player" }, 400);

  const meIndex = authMember ? host.players.findIndex((player) => player.memberId === authMember && !player.removed) : -1;
  const me = meIndex >= 0 ? host.players[meIndex] : undefined;
  if (!authAdmin) {
    if (!me) return j({ error: "not_on_card" }, 403);
  }
  if (b.scorerIndex != null && (!Number.isInteger(b.scorerIndex) || b.scorerIndex < 0)) return j({ error: "bad_scorer" }, 400);
  const scorerIndex = typeof b.scorerIndex === "number" ? b.scorerIndex : authAdmin ? nomineeIndex : meIndex;
  const scorer = host.players[scorerIndex];
  if (!scorer || scorer.removed) return j({ error: "bad_scorer" }, 400);
  if (!authAdmin) {
    if ((me?.cardId ?? null) !== (scorer.cardId ?? null)) return j({ error: "wrong_card" }, 403);
    if (!canCastCtpVote(scorer, authMember, false)) return j({ error: "wrong_scorer" }, 403);
  }

  const result = recordCtpVote({
    store: host.liveCtps,
    players: host.players,
    ctp: { id: ctpId, hole, division: b.division ?? null },
    nomineeIndex,
    scorerIndex,
    now: new Date().toISOString(),
  });
  if (!result.ok) return j({ error: result.error }, result.status);
  host.liveCtps = result.store;
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

export async function forgetCtp(host: LiveDoHost, b: { ctpId?: number }, authAdmin: boolean): Promise<Response> {
  if (!authAdmin) return j({ error: "forbidden" }, 403);
  const ctpId = Number(b.ctpId);
  if (!Number.isInteger(ctpId) || ctpId <= 0) return j({ error: "invalid_ctp" }, 400);
  const next = dropLiveCtp(host.liveCtps, ctpId);
  if (next === host.liveCtps) return j(host.snapshot());
  host.liveCtps = next;
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

export async function overlayMap(host: LiveDoHost, body: { hole?: unknown; kind?: unknown; lat?: unknown; lng?: unknown }, authMember: string | null): Promise<Response> {
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  if (!authMember) return j({ error: "unauthorized" }, 401);
  const onCard = host.players.some((player) => player.memberId === authMember && !player.removed);
  if (!onCard) return j({ error: "not_on_card" }, 403);
  const holeNum = Number(body.hole);
  const kind = normalizeMapMarkKind(body.kind);
  const parsed = parseLocationBody(body);
  if (!Number.isInteger(holeNum) || !kind || !parsed) return j({ error: "invalid_mark" }, 400);
  const hole = host.meta.holes.find((row) => row.hole === holeNum);
  if (!hole) return j({ error: "bad_hole" }, 400);
  const label = kind === "tee" ? (hole.tee?.label || "Tee") : (hole.target?.label || "Basket");
  const marker = holeMarker({ label, lat: parsed.lat, lng: parsed.lng });
  if (kind === "tee") hole.tee = marker;
  else hole.target = marker;
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

export async function pingLocation(host: LiveDoHost, body: unknown, authMember: string | null): Promise<Response> {
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  if (!isLoggedInMemberId(authMember)) return j({ error: "members_only" }, 403);
  const parsed = parseLocationBody(body);
  if (!parsed) return j({ error: "bad_location" }, 400);
  if (!locationOnCourse(parsed.lat, parsed.lng, host.meta.holes)) return j({ error: "off_course" }, 400);
  const meIndex = host.players.findIndex((player) => player.memberId === authMember && !player.removed);
  if (meIndex < 0) return j({ error: "not_on_card" }, 403);
  const prev = host.locations.get(meIndex);
  host.locations.set(meIndex, { lat: parsed.lat, lng: parsed.lng, at: Date.now() });
  const me = host.players[meIndex];
  const photo = sanitizeProfilePhoto((body as { photo?: unknown }).photo);
  let photoChanged = false;
  if (me && photo && me.photo !== photo) {
    me.photo = photo;
    photoChanged = true;
  }
  if (photoChanged) await host.persist();
  else await host.persistLocations();
  if (photoChanged || locationMoved(prev, parsed)) host.broadcast();
  return j({ ok: true });
}

export async function saveThrows(host: LiveDoHost, body: unknown, authMember: string | null, authAdmin: boolean): Promise<Response> {
  if (hasShotLedgerEdit(body)) {
    return saveShotLedger(body, authMember, {
      getRound: () => ({ meta: host.meta, players: host.players }),
      storage: host.state.storage,
      persist: (entries) => host.persist(entries),
    });
  }
  if (!host.meta) return j({ error: "not_live" }, 409);
  const parsed = parseThrowsBody(body);
  if (!parsed) return j({ error: "bad_throws" }, 400);
  if (!host.meta.holes.some((hole) => hole.hole === parsed.hole)) return j({ error: "bad_hole" }, 400);
  const meIndex = authMember ? host.players.findIndex((player) => player.memberId === authMember && !player.removed) : -1;
  const me = meIndex >= 0 ? host.players[meIndex] : undefined;
  if (!me && !authAdmin) return j({ error: "not_on_card" }, 403);
  const requested = Number((body as { scorerIndex?: unknown }).scorerIndex);
  const index = Number.isInteger(requested) ? requested : meIndex;
  const player = index >= 0 ? host.players[index] : undefined;
  if (!player || player.removed) return j({ error: "no_player" }, 404);
  if (!authAdmin) {
    if (!me) return j({ error: "not_on_card" }, 403);
    if ((me.cardId ?? null) !== (player.cardId ?? null)) return j({ error: "wrong_card" }, 403);
    if (!canEnterScorecard(player, authMember) && index !== meIndex) return j({ error: "wrong_scorer" }, 403);
  }
  const recovery = checkLiveRecovery((body as { recovery?: unknown }).recovery, host.meta, me, meIndex, ["throws", index, parsed.hole]);
  if (typeof recovery === "string") return j({ error: recovery }, recovery === "invalid_recovery" ? 400 : 409);
  if (recovery?.duplicate) return j({ ok: true, hole: parsed.hole, throws: player.throws?.[parsed.hole]?.length ?? 0, snapshot: host.snapshot() });
  if (host.meta.status !== "live") return j({ error: "not_live" }, 409);
  if (!authAdmin && isCardLocked(host.meta.lockedCardIds, player.cardId)) return j({ error: "card_locked" }, 409);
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
  await host.persist();
  host.broadcast();
  void persistLiveThrows(host.env, host.meta, player.memberId, parsed.hole, parsed.throws);
  return j({ ok: true, hole: parsed.hole, throws: parsed.throws.length, ...(recovery ? { snapshot: host.snapshot() } : {}) });
}

export async function persistLiveThrows(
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
