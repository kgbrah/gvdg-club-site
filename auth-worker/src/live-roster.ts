import { purgeScorerVotes, purgeScoreTargetScorerVotes } from "./live-consensus.js";
import { reconcileLiveCtpsAfterRemoval } from "./live-ctp.js";
import { normalizePairLabel } from "./live-format.js";
import { cardHasScoredHole, type JoinRequest } from "./live-join.js";
import { locationsToRecord } from "./live-locations.js";
import { updateLivePairs } from "./live-pairs.js";
import { mineData } from "./live-snapshot.js";
import { cardLocations } from "./live-sockets.js";
import { cardKey, isCardLocked, scoringState } from "./live-state.js";
import { j, type LiveDoHost, type PairAssignmentBody, type RemoveBody } from "./live-types.js";
import { scheduleWeatherAlarm } from "./live-weather.js";
import { sanitizeProfilePhoto } from "./profile-photo.js";
import type { PlayerState } from "./scoring.js";

/** Casual round: the authenticated caller joins (added once, on the single card "c0"). No-op if already in.
 *  After the card has a scored hole, a new player waits until someone already on the card approves. */
export async function join(host: LiveDoHost, authMember: string | null, name?: string, photoRaw?: unknown): Promise<Response> {
  if (!host.meta || host.meta.status !== "live") return j({ error: "round_not_live" }, 409);
  if (!authMember) return j({ error: "unauthorized" }, 401);
  const photo = sanitizeProfilePhoto(photoRaw);
  const displayName = String(name || "Player").slice(0, 60);
  const existing = host.players.find((player) => player.memberId === authMember);
  if (existing && !existing.removed) {
    if (photo && existing.photo !== photo) {
      existing.photo = photo;
      await host.persist();
      host.broadcast();
    }
    return j(mineData(host.meta, host.players, authMember, host.liveCtps, cardLocations(host, authMember), host.ratingBaseline));
  }
  const cardId = existing?.cardId ?? (host.meta.casual ? "c0" : (host.players.find((player) => !player.removed)?.cardId ?? host.players[0]?.cardId ?? "c0"));
  const activeOnCard = host.players.some((player) => !player.removed && (player.cardId ?? null) === (cardId ?? null));
  if (host.meta.casual && activeOnCard && cardHasScoredHole(host.players, cardId ?? null)) {
    return holdJoin(host, { memberId: authMember, name: displayName, photo, cardId: cardId ?? "c0" });
  }
  admitPlayer(host, { memberId: authMember, name: displayName, photo, cardId: cardId ?? "c0", existing });
  await host.persist();
  host.broadcast();
  return j(mineData(host.meta, host.players, authMember, host.liveCtps, cardLocations(host, authMember), host.ratingBaseline));
}

export async function holdJoin(host: LiveDoHost, input: { memberId: string; name: string; photo: string | null; cardId: string }): Promise<Response> {
  if (!host.meta) return j({ error: "round_not_live" }, 409);
  const requests = host.meta.joinRequests ?? [];
  let request = requests.find((row) => row.memberId === input.memberId);
  if (!request) {
    if (requests.filter((row) => row.cardId === input.cardId).length >= 12) return j({ error: "join_full" }, 429);
    request = { id: crypto.randomUUID(), memberId: input.memberId, name: input.name, photo: input.photo, cardId: input.cardId };
    host.meta.joinRequests = [...requests, request];
    await host.persist();
    host.broadcast();
  } else if (request.name !== input.name || (input.photo && request.photo !== input.photo)) {
    request.name = input.name;
    if (input.photo) request.photo = input.photo;
    await host.persist();
    host.broadcast();
  }
  return j({ error: "join_pending", pendingJoin: { id: request.id, name: request.name, cardId: request.cardId } }, 202);
}

export function admitPlayer(host: LiveDoHost, input: { memberId: string; name: string; photo: string | null; cardId: string; existing?: PlayerState }): void {
  const existing = input.existing;
  if (existing) {
    if (input.photo && existing.photo !== input.photo) existing.photo = input.photo;
    if (existing.removed) {
      const existingCardId = existing.cardId ?? null;
      const teamTakenByPair = Boolean(existing.team) && host.players.filter(
        (p) => p !== existing && !p.removed && (p.cardId ?? null) === existingCardId && p.team === existing.team,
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
  host.players.push({
    memberId: input.memberId,
    name: input.name,
    division: null,
    startingHole: null,
    cardId: input.cardId,
    scores: {},
    scorecards: {},
    ctpEligible: host.meta?.ctpBuyInRequired !== true,
    photo: input.photo,
  });
}

export function joinActor(host: LiveDoHost, authMember: string | null, id: string): { request: JoinRequest } | Response {
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  if (!id) return j({ error: "not_found" }, 404);
  const me = authMember ? host.players.find((player) => player.memberId === authMember && !player.removed) : undefined;
  if (!me) return j({ error: "not_on_card" }, 403);
  const request = (host.meta.joinRequests || []).find((row) => row.id === id);
  if (!request) return j({ error: "not_found" }, 404);
  if ((request.cardId ?? null) !== (me.cardId ?? null)) return j({ error: "wrong_card" }, 403);
  return { request };
}

export async function approveJoin(host: LiveDoHost, body: { id?: unknown }, authMember: string | null): Promise<Response> {
  const id = typeof body.id === "string" ? body.id : "";
  const actor = joinActor(host, authMember, id);
  if (actor instanceof Response) return actor;
  if (!host.meta) return j({ error: "not_live" }, 409);
  if (isCardLocked(host.meta.lockedCardIds, actor.request.cardId)) return j({ error: "card_locked" }, 409);
  const existing = host.players.find((player) => player.memberId === actor.request.memberId);
  admitPlayer(host, {
    memberId: actor.request.memberId,
    name: actor.request.name,
    photo: actor.request.photo,
    cardId: actor.request.cardId,
    existing,
  });
  host.meta.joinRequests = (host.meta.joinRequests || []).filter((row) => row.id !== actor.request.id);
  await host.persist();
  host.broadcast();
  return j(mineData(host.meta, host.players, authMember, host.liveCtps, cardLocations(host, authMember), host.ratingBaseline));
}

export async function declineJoin(host: LiveDoHost, body: { id?: unknown }, authMember: string | null): Promise<Response> {
  const id = typeof body.id === "string" ? body.id : "";
  const actor = joinActor(host, authMember, id);
  if (actor instanceof Response) return actor;
  if (!host.meta) return j({ error: "not_live" }, 409);
  host.meta.joinRequests = (host.meta.joinRequests || []).filter((row) => row.id !== actor.request.id);
  await host.persist();
  host.broadcast();
  return j(mineData(host.meta, host.players, authMember, host.liveCtps, cardLocations(host, authMember), host.ratingBaseline));
}

/** Add a non-member guest to the caller's card (the caller must already be on the round). A pair label
 *  (team) may be supplied so a doubles walk-on is pairable immediately; it's stored as-is (the pairing
 *  is validated at scoring time once two players share a label), matching how start() records teams. */
export async function addGuest(host: LiveDoHost, authMember: string | null, name?: string, team?: string): Promise<Response> {
  if (!host.meta || host.meta.status !== "live") return j({ error: "round_not_live" }, 409);
  const me = authMember ? host.players.find((p) => p.memberId === authMember && !p.removed) : undefined;
  if (!me) return j({ error: "not_on_card" }, 403);
  if (isCardLocked(host.meta.lockedCardIds, me.cardId)) return j({ error: "card_locked" }, 409);
  const nm = String(name || "").trim();
  if (!nm) return j({ error: "name_required" }, 400);
  host.players.push({ memberId: null, name: nm.slice(0, 60), division: null, team: normalizePairLabel(team), startingHole: null, cardId: me.cardId ?? "c0", scores: {}, scorecards: {}, ctpEligible: host.meta.ctpBuyInRequired !== true });
  await host.persist();
  host.broadcast();
  return j(mineData(host.meta, host.players, authMember, host.liveCtps, cardLocations(host, authMember), host.ratingBaseline));
}

/** Remove a player from the card — a casual-round player who registered by accident, had to leave
 *  before the round ended, or no-showed. Authorized from the Worker-trusted identity ONLY (body
 *  identity is for targeting, never auth): an admin may remove anyone; otherwise the caller must be a
 *  member on the SAME card as the target, and may remove themselves. Targets by index, then memberId,
 *  then name; if a name is supplied it must still match the player now at that index, so a stale or
 *  shifted index can't drop the wrong person. Splicing re-indexes later players — every client
 *  re-renders from the returned card (the remover) or the broadcast snapshot. */
export async function removePlayer(host: LiveDoHost, b: RemoveBody, authMember: string | null, authAdmin: boolean): Promise<Response> {
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  let idx = -1;
  if (typeof b.index === "number" && Number.isInteger(b.index)) idx = b.index;
  else if (b.memberId) idx = host.players.findIndex((p) => !p.removed && p.memberId === b.memberId);
  else if (b.name) idx = host.players.findIndex((p) => !p.removed && p.name === b.name);
  const target = idx >= 0 ? host.players[idx] : undefined;
  if (!target || target.removed) return j({ error: "no_player" }, 404);
  if (b.name != null && target.name !== b.name) return j({ error: "player_moved" }, 409); // stale index guard
  if (!authAdmin) {
    const me = authMember ? host.players.find((p) => p.memberId === authMember && !p.removed) : undefined;
    if (!me) return j({ error: "not_on_card" }, 403);
    if ((me.cardId ?? null) !== (target.cardId ?? null)) return j({ error: "wrong_card" }, 403);
    if (isCardLocked(host.meta.lockedCardIds, me.cardId)) return j({ error: "card_locked" }, 409);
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
  host.locations.delete(idx);
  host.liveCtps = reconcileLiveCtpsAfterRemoval(host.liveCtps, host.players, idx, target.cardId ?? null, new Date().toISOString());
  const scoring = scoringState(host.meta, host.players);
  if (scoring.error) purgeScorerVotes(host.players, idx, host.meta.holes);
  else purgeScoreTargetScorerVotes(host.players, idx, host.meta.holes, scoring.targets); // drop this player's votes on cardmates + re-derive consensus, so a leaver can't pin a hole in permanent conflict
  await host.persist({ locations: locationsToRecord(host.locations) });
  host.broadcast();
  return j(mineData(host.meta, host.players, authMember, host.liveCtps, cardLocations(host, authMember), host.ratingBaseline));
}

/** Admin: add a late arrival / walk-on member or guest onto an active live event card. */
export async function adminAddPlayer(host: LiveDoHost, b: Record<string, unknown>, authAdmin: boolean): Promise<Response> {
  if (!authAdmin) return j({ error: "forbidden" }, 403);
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  const name = String(b.name ?? "").trim().slice(0, 60);
  if (!name) return j({ error: "name_required" }, 400);
  const memberId = typeof b.memberId === "string" && b.memberId.trim() ? b.memberId.trim().slice(0, 80) : null;
  if (memberId && host.players.some((p) => !p.removed && p.memberId === memberId)) {
    return j({ error: "already_in_round" }, 409);
  }
  const startingHole = typeof b.startingHole === "number" && Number.isInteger(b.startingHole) && b.startingHole >= 1 ? b.startingHole : null;
  const rawCard = typeof b.cardId === "string" && b.cardId.trim() ? b.cardId.trim().slice(0, 32) : null;
  const cardId = rawCard ?? (startingHole != null ? `h${startingHole}` : (host.players.find((p) => !p.removed)?.cardId ?? "c0"));
  const division = typeof b.division === "string" && b.division.trim() ? b.division.trim().slice(0, 60) : null;
  const team = normalizePairLabel(typeof b.team === "string" ? b.team : typeof b.pairLabel === "string" ? b.pairLabel : undefined);
  host.players.push({
    memberId,
    name,
    division,
    team,
    startingHole,
    cardId,
    ctpEligible: b.ctpEligible === true ? true : host.meta.ctpBuyInRequired !== true,
    scores: {},
    scorecards: {},
    photo: sanitizeProfilePhoto(b.photo),
  });
  // Adding someone to a locked card unlocks it so scores can be entered for them.
  const cKey = cardKey(cardId);
  if (Array.isArray(host.meta.lockedCardIds)) host.meta.lockedCardIds = host.meta.lockedCardIds.filter((k) => k !== cKey);
  if (host.meta.cardAttestations) delete host.meta.cardAttestations[cKey];
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

/** Admin: move a player to another card mid-round (updates cardId / startingHole, reconciles CTPs, unlocks affected cards). */
export async function adminMoveCard(host: LiveDoHost, b: Record<string, unknown>, authAdmin: boolean): Promise<Response> {
  if (!authAdmin) return j({ error: "forbidden" }, 403);
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  let idx = -1;
  if (typeof b.index === "number" && Number.isInteger(b.index)) idx = b.index;
  else if (typeof b.memberId === "string" && b.memberId) idx = host.players.findIndex((p) => !p.removed && p.memberId === b.memberId);
  const target = idx >= 0 ? host.players[idx] : undefined;
  if (!target || target.removed) return j({ error: "no_player" }, 404);
  const startingHole = typeof b.startingHole === "number" && Number.isInteger(b.startingHole) && b.startingHole >= 1 ? b.startingHole : null;
  const rawCard = typeof b.cardId === "string" && b.cardId.trim() ? b.cardId.trim().slice(0, 32) : null;
  const nextCardId = rawCard ?? (startingHole != null ? `h${startingHole}` : null);
  if (!nextCardId) return j({ error: "card_required" }, 400);
  const prevCardId = target.cardId ?? null;
  target.cardId = nextCardId;
  if (startingHole != null) target.startingHole = startingHole;
  if (prevCardId !== nextCardId) {
    host.liveCtps = reconcileLiveCtpsAfterRemoval(host.liveCtps, host.players, idx, prevCardId, new Date().toISOString());
    for (const cid of [prevCardId, nextCardId]) {
      const k = cardKey(cid);
      if (Array.isArray(host.meta.lockedCardIds)) host.meta.lockedCardIds = host.meta.lockedCardIds.filter((x) => x !== k);
      if (host.meta.cardAttestations) delete host.meta.cardAttestations[k];
    }
  }
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

/** Admin: unlock a locked card (or all cards when cardId omitted) so cardmates can correct scores. */
export async function adminUnlockCard(host: LiveDoHost, b: { cardId?: string | null }, authAdmin: boolean): Promise<Response> {
  if (!authAdmin) return j({ error: "forbidden" }, 403);
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  if (b.cardId == null || b.cardId === "") {
    host.meta.lockedCardIds = [];
    host.meta.cardAttestations = {};
  } else {
    const k = cardKey(b.cardId);
    host.meta.lockedCardIds = (host.meta.lockedCardIds || []).filter((x) => x !== k);
    if (host.meta.cardAttestations) delete host.meta.cardAttestations[k];
  }
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

/** Admin: reopen an accidentally finalized round back to live so scores/cards can be fixed and re-finalized. */
export async function adminReopen(host: LiveDoHost, authAdmin: boolean): Promise<Response> {
  if (!authAdmin) return j({ error: "forbidden" }, 403);
  if (!host.meta) return j({ error: "not_started" }, 409);
  if (host.meta.status !== "final") return j({ error: "not_final" }, 409);
  host.meta.status = "live";
  host.meta.lockedCardIds = [];
  host.meta.cardAttestations = {};
  await host.persist();
  if (host.meta.weather) await scheduleWeatherAlarm(host);
  host.broadcast();
  return j(host.snapshot());
}

export async function updatePairs(host: LiveDoHost, b: PairAssignmentBody, authMember: string | null, authAdmin: boolean): Promise<Response> {
  if (!authAdmin && authMember) {
    const me = host.players.find((p) => p.memberId === authMember && !p.removed);
    if (me && isCardLocked(host.meta?.lockedCardIds, me.cardId)) return j({ error: "card_locked" }, 409);
  }
  const result = updateLivePairs({ meta: host.meta, players: host.players, body: b, authMember, authAdmin });
  if (!result.ok) return j(result.body, result.status);
  if (result.changed) {
    host.players = result.players;
    await host.persist();
    host.broadcast();
  }
  return j(mineData(host.meta, host.players, authMember, host.liveCtps, cardLocations(host, authMember), host.ratingBaseline));
}
