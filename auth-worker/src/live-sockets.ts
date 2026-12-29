import { readJson, RequestBodyTooLargeError } from "./http.js";
import type { LivePlayerLocation } from "./live-locations.js";
import { j, type LiveDoHost, type LiveSnapshot, type LiveSocket } from "./live-types.js";
import { archivedRoundActor, isRoundVisibility, readRoundSharing, roundViewerAccess, SCORER_SOCKET, SPECTATOR_SOCKET, spectatorSnapshot, updateRoundSharing } from "./spectator-access.js";

export type SocketAudience = {
  actor: string | null;
  admin: boolean;
  includeMarked: boolean;
  hideJoinCode: boolean;
  viewerActor: string | null;
  expiresAt: number | null;
};

function expired(audience: SocketAudience | undefined): boolean {
  return typeof audience?.expiresAt === "number" && Date.now() >= audience.expiresAt;
}

export async function handleLiveSharing(host: LiveDoHost, request: Request, code: string, actor: string | null): Promise<Response> {
  if (!actor) return j({ error: "unauthorized" }, 401);
  const settings = async () => {
    const access = host.meta
      ? { owner: host.meta.casual === true && host.meta.createdBy === actor, onCard: isSocketActor(host, actor) }
      : await archivedRoundActor(host.env.DB, code, actor);
    const { owner, onCard } = access;
    if (request.method === "GET") {
      if (!owner && !onCard) return j({ error: "not_on_card" }, 403);
      const row = await readRoundSharing(host.env.DB, code);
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
    const result = await updateRoundSharing(host.env.DB, code, visibility, includeMarked);
    for (const socket of host.state.getWebSockets()) {
      if (!socketActor(host, socket)) {
        try { socket.close?.(4403, "Sharing changed"); } catch { /* already closed */ }
      }
    }
    return j({ ...result, owner: true });
  };
  return request.method === "PUT" ? host.exclusive(settings) : settings();
}

export function isSocketActor(host: LiveDoHost, actor: string | null): boolean {
  return !!actor && host.players.some((p) => !p.removed && p.memberId === actor);
}

export function socketActor(host: LiveDoHost, socket: LiveSocket): string | null {
  const attachment = socket.deserializeAttachment?.() as SocketAudience | undefined;
  if (expired(attachment)) return null;
  return attachment?.admin && !host.meta?.casual ? attachment.actor ?? null
    : isSocketActor(host, attachment?.actor ?? null) ? attachment?.actor ?? null : null;
}

export async function handleLiveWebSocket(host: LiveDoHost, request: Request, actor: string | null, admin: boolean): Promise<Response> {
  const protocol = request.headers.get("Sec-WebSocket-Protocol");
  return host.exclusive(async () => {
    const casualCode = host.meta?.roundCode || request.headers.get("X-Round-Code");
    const scoring = protocol === SCORER_SOCKET && (isSocketActor(host, actor) || (!casualCode && !!actor && admin));
    if (protocol === SCORER_SOCKET && !scoring) return j({ error: "forbidden" }, 403);
    let includeMarked = true;
    const hideJoinCode = request.headers.has("X-Watch-Key");
    let viewerActor: string | null = null;
    if (casualCode && !scoring) {
      const access = await roundViewerAccess(host.env.DB, casualCode, request.headers.get("X-Watch-Key"));
      if (!access.allowed) {
        if (!isSocketActor(host, actor)) return j({ error: "not_found" }, 404);
        viewerActor = actor;
      }
      includeMarked = access.includeMarked;
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    host.state.acceptWebSocket(server);
    const expires = request.headers.get("X-Auth-Expires");
    const expiresAt = (scoring || viewerActor) && expires !== null ? Number(expires) : null;
    server.serializeAttachment({ actor: scoring ? actor : null, admin: scoring && admin, includeMarked, hideJoinCode, viewerActor, expiresAt } satisfies SocketAudience);
    try { server.send(JSON.stringify(socketSnapshot(host, scoring ? actor : null, includeMarked, hideJoinCode, host.snapshot(), scoring && admin && !casualCode))); } catch { /* disconnected */ }
    const headers = protocol === SPECTATOR_SOCKET || protocol === SCORER_SOCKET ? { "Sec-WebSocket-Protocol": protocol } : undefined;
    return new Response(null, { status: 101, webSocket: client, headers });
  });
}

export function cardLocations(host: LiveDoHost, actor: string | null): Map<number, LivePlayerLocation> {
  const indexes = cardIndexes(host, actor);
  return new Map(Array.from(host.locations).filter(([index]) => indexes.has(index)));
}

export function cardIndexes(host: LiveDoHost, actor: string | null): Set<number> {
  const player = actor && host.players.find((row) => row.memberId === actor && !row.removed);
  if (!player) return new Set();
  const indexes = host.players.flatMap((row, index) => !row.removed && row.cardId === player.cardId ? [index] : []);
  return new Set(indexes);
}

export function socketSnapshot(
  host: LiveDoHost,
  actor: string | null,
  includeMarked = true,
  hideJoinCode = false,
  data: LiveSnapshot = host.snapshot(),
  isAdmin = false,
) {
  if (!actor) return { type: "snapshot", ...spectatorSnapshot(data, includeMarked, hideJoinCode), observedAt: Date.now() };
  if (isAdmin && !host.meta?.casual) {
    return { type: "snapshot", ...data, observedAt: Date.now() };
  }
  const indexes = cardIndexes(host, actor);
  const players = data.players.map((player) => indexes.has(player.index) ? player : { ...player, throws: {}, scorecards: {}, throwAt: null });
  const playerLocations = data.playerLocations.filter((row) => indexes.has(row.index));
  return { type: "snapshot", ...data, players, playerLocations, observedAt: Date.now() };
}

export function handleLiveWebSocketMessage(socket: LiveSocket, message: string | ArrayBuffer): void {
  const audience = socket.deserializeAttachment?.() as SocketAudience | undefined;
  if (expired(audience)) {
    socket.close?.(4403, "Session expired");
    return;
  }
  if (message === "ping") {
    try { socket.send('{"type":"pong"}'); } catch { /* disconnected */ }
  }
}

export function sendAll(host: LiveDoHost, obj: unknown, cardId: string | null): void {
  const msg = JSON.stringify(obj);
  for (const ws of host.state.getWebSockets()) {
    const actor = socketActor(host, ws);
    const audience = ws.deserializeAttachment?.() as SocketAudience | undefined;
    if (!actor) continue;
    if (audience?.admin && !host.meta?.casual) {
      try { ws.send(msg); } catch { /* disconnected */ }
      continue;
    }
    if (!host.players.some((p) => !p.removed && p.memberId === actor && p.cardId === cardId)) continue;
    try { ws.send(msg); } catch { /* disconnected */ }
  }
}

export function broadcast(host: LiveDoHost): void {
  const sockets = host.state.getWebSockets();
  if (!sockets.length) return;
  const data = host.snapshot();
  const viewer = new Map<string, string>();
  const frame = (audience: SocketAudience | undefined) => {
    const marked = audience?.includeMarked !== false;
    const hideCode = audience?.hideJoinCode === true;
    const key = String(marked) + String(hideCode);
    const existing = viewer.get(key);
    if (existing) return existing;
    const message = JSON.stringify(socketSnapshot(host, null, marked, hideCode, data));
    viewer.set(key, message);
    return message;
  };
  for (const ws of sockets) {
    const audience = ws.deserializeAttachment?.() as SocketAudience | undefined;
    const actor = socketActor(host, ws);
    try {
      if (expired(audience) || (audience?.actor && !actor) || (audience?.viewerActor && !isSocketActor(host, audience.viewerActor))) {
        ws.close?.(4403, "Card access changed");
      } else {
        const isAdminSocket = Boolean(audience?.admin && !host.meta?.casual);
        ws.send(actor ? JSON.stringify(socketSnapshot(host, actor, true, false, data, isAdminSocket)) : frame(audience));
      }
    } catch { /* disconnected */ }
  }
}
