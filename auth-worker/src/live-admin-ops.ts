import { holeMarker } from "./db-courses.js";
import { finalizeLiveEvent } from "./live-finalize.js";
import { puttingStationPoints } from "./live-format.js";
import { j, type LiveDoHost, type OverrideBody } from "./live-types.js";
import { readShotLedgers } from "./shot-ledgers.js";

/** Admin: switch the layout of an in-progress round in-place (preserves entered strokes by hole number). */
export async function adminChangeLayout(host: LiveDoHost, b: Record<string, unknown>, authAdmin: boolean): Promise<Response> {
  if (!authAdmin) return j({ error: "forbidden" }, 403);
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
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
  for (const player of host.players) {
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
  host.meta.holes = holes;
  if (typeof b.layoutId === "number") host.meta.layoutId = b.layoutId;
  if (typeof b.layoutName === "string") host.meta.layoutName = b.layoutName;
  host.meta.overrides = {};
  host.ratingBaseline = null;
  host.warmedLayoutId = undefined;
  host.warmRatingBaseline();
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

// Round-scoped single-use override of a hole's par/distance. Admin-gated at the Worker and enforced here too.
// The layout is never mutated, so the hole reverts to its verified value once this round ends.
export async function override(host: LiveDoHost, b: OverrideBody, authAdmin: boolean): Promise<Response> {
  if (!authAdmin) return j({ error: "forbidden" }, 403);
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  const hole = Number(b.hole);
  if (!host.meta.holes.some((h) => h.hole === hole)) return j({ error: "bad_hole" }, 400);
  const overrides = host.meta.overrides ?? (host.meta.overrides = {});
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
  host.ratingBaseline = null;
  host.warmRatingBaseline();
  await host.persist();
  host.broadcast();
  return j(host.snapshot());
}

/** Admin: scrap the current round entirely (mis-started, wrong layout/format, etc.) and reset the DO to
 *  an empty "none" state. The Worker route separately returns the event to "scheduled" in D1. Refused
 *  once finalized — that round's results are already written, so it must not be silently reset. */
export async function cancel(host: LiveDoHost, authAdmin: boolean): Promise<Response> {
  if (!authAdmin) return j({ error: "forbidden" }, 403);
  if (host.meta?.status === "final") return j({ error: "round_already_final" }, 409);
  host.meta = null;
  host.players = [];
  host.liveCtps = {};
  host.locations = new Map();
  await host.persist({ locations: {} });
  await host.state.storage.deleteAlarm(); // round reset — stop the background weather refresh
  host.broadcast(); // push the "none" snapshot so live viewers/scorekeepers see the round end
  return j(host.snapshot());
}

export async function finalize(host: LiveDoHost, authMember: string | null, authAdmin: boolean, force = false): Promise<Response> {
  const meta = host.meta;
  const ledgers = meta?.status === "live" ? await readShotLedgers(host.state.storage, meta, host.players) : {};
  if (host.meta !== meta) return j({ error: "recovery_scope_changed" }, 409);
  return finalizeLiveEvent({
    meta: host.meta,
    players: host.players,
    liveCtps: host.liveCtps,
    shotLedgers: ledgers,
    env: host.env,
    authMember,
    authAdmin,
    force,
    persist: () => host.persist(),
    broadcast: () => host.broadcast(),
    onCommitted: async () => {
      host.locations = new Map();
      await host.state.storage.put("locations", {});
      await host.state.storage.deleteAlarm();
    },
  });
}
