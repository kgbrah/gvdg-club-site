import type { Env } from "./env.js";
import * as db from "./db.js";
import { json, readJson } from "./http.js";
import { asInt, asStr, jsonStringArray } from "./input.js";
import { RYDER_CUP_LEAGUE_ID } from "./ryder-board.js";
import { broadcastClubAnnouncement } from "./club-announcements.js";

export async function handleAdminLeagues(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
  adminId: string,
  id: number | null,
): Promise<Response | null> {
  if (method === "POST" && seg.length === 2) {
    const b = await readJson(request);
    const name = b && asStr(b.name, 120);
    if (!b || !name) return json({ error: "invalid_league" }, 400, origin);
    if (b.source === "udisc") {
      const existing = await env.DB.prepare("SELECT * FROM leagues WHERE name = ? COLLATE NOCASE LIMIT 1").bind(name).first();
      if (existing) return json({ league: existing, duplicate: true }, 200, origin);
    }
    const format = b.format == null || b.format === "" ? null : asStr(b.format, 40);
    if (b.format != null && b.format !== "" && !format) return json({ error: "invalid_league" }, 400, origin);
    const row = await db.createLeague(env.DB, { name, season: asStr(b.season, 40), format, description: asStr(b.description, 2000), created_by: adminId });
    return json({ league: row }, 201, origin);
  }
  if (method === "PATCH" && seg.length === 3 && id != null) {
    const b = (await readJson(request)) ?? {};
    const patch: { name?: string | null; season?: string | null; format?: string | null; description?: string | null } = {};
    if ("name" in b) {
      const name = asStr(b.name, 120);
      if (!name) return json({ error: "invalid_league" }, 400, origin);
      patch.name = name;
    }
    if ("season" in b) patch.season = b.season == null || b.season === "" ? null : asStr(b.season, 40);
    if ("format" in b) {
      const format = b.format == null || b.format === "" ? null : asStr(b.format, 40);
      if (b.format != null && b.format !== "" && !format) return json({ error: "invalid_league" }, 400, origin);
      patch.format = format;
    }
    if ("description" in b) patch.description = b.description == null || b.description === "" ? null : asStr(b.description, 2000);
    const row = await db.updateLeague(env.DB, id, patch);
    return row ? json({ league: row }, 200, origin) : json({ error: "not_found" }, 404, origin);
  }
  if (method === "DELETE" && seg.length === 3 && id != null) {
    if (id === RYDER_CUP_LEAGUE_ID) return json({ error: "protected" }, 409, origin);
    try {
      await db.deleteLeague(env.DB, id);
    } catch (error) {
      if (error instanceof Error && error.message === "league_live") return json({ error: "league_live" }, 409, origin);
      return json({ error: "delete_failed" }, 409, origin);
    }
    return json({ ok: true }, 200, origin);
  }
  return null;
}

const fundraiserPatchInput = (b: Record<string, unknown>) => {
  const patch: db.FundraiserPatch = {};
  if ("title" in b) {
    const title = asStr(b.title, 200);
    if (!title) return null;
    patch.title = title;
  }
  if ("body_md" in b) patch.body_md = b.body_md == null || b.body_md === "" ? null : asStr(b.body_md, 20000);
  if ("goal_cents" in b) {
    if (b.goal_cents == null || b.goal_cents === "") patch.goal_cents = null;
    else {
      const v = asInt(b.goal_cents);
      if (v == null || v < 0) return null;
      patch.goal_cents = v;
    }
  }
  if ("raised_cents" in b) {
    if (b.raised_cents == null || b.raised_cents === "") patch.raised_cents = 0;
    else {
      const v = asInt(b.raised_cents);
      if (v == null || v < 0) return null;
      patch.raised_cents = v;
    }
  }
  if ("paypal_url" in b) {
    if (b.paypal_url == null || b.paypal_url === "") patch.paypal_url = null;
    else {
      const paypal = asStr(b.paypal_url, 1000);
      if (!paypal || !/^https:\/\//.test(paypal)) return null;
      patch.paypal_url = paypal;
    }
  }
  if ("status" in b) {
    if (b.status !== "active" && b.status !== "closed") return null;
    patch.status = b.status;
  }
  if ("starts_at" in b) patch.starts_at = b.starts_at == null || b.starts_at === "" ? null : asStr(b.starts_at, 40);
  if ("ends_at" in b) patch.ends_at = b.ends_at == null || b.ends_at === "" ? null : asStr(b.ends_at, 40);
  return patch;
};

export async function handleAdminFundraisers(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
  adminId: string,
  id: number | null,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  if (method === "POST" && seg.length === 2) {
    const b = await readJson(request);
    const v = b && fundraiserPatchInput(b);
    if (!v || !v.title) return json({ error: "invalid_fundraiser" }, 400, origin);
    const row = await db.createFundraiser(env.DB, { ...v, title: v.title, status: v.status ?? "active", created_by: adminId });
    const rowId = asInt((row as { id?: unknown } | null)?.id);
    if (rowId != null && (v.status ?? "active") === "active" && (b as Record<string, unknown>).notify_members !== false) {
      await broadcastClubAnnouncement(ctx, env, {
        kind: "announcement",
        title: `Club campaign: ${v.title}`.slice(0, 80),
        body: (v.body_md?.trim() || "New club fundraiser posted — open the app to view.").slice(0, 180),
        href: "/gvdg-members.html#home",
        refKey: `fundraiser-${rowId}`,
        tag: `fundraiser-${rowId}`,
      });
    }
    return json({ fundraiser: row }, 201, origin);
  }
  if (method === "PATCH" && seg.length === 3 && id != null) {
    const b = (await readJson(request)) ?? {};
    const v = fundraiserPatchInput(b);
    if (!v) return json({ error: "invalid_fundraiser" }, 400, origin);
    const row = await db.updateFundraiser(env.DB, id, v);
    return row ? json({ fundraiser: row }, 200, origin) : json({ error: "not_found" }, 404, origin);
  }
  if (method === "DELETE" && seg.length === 3 && id != null) {
    await db.deleteFundraiser(env.DB, id);
    return json({ ok: true }, 200, origin);
  }
  return null;
}

export async function handleAdminMeetings(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
  adminId: string,
  id: number | null,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  if (method === "POST" && seg.length === 2) {
    const b = await readJson(request);
    const date = b && asStr(b.date, 40), title = b && asStr(b.title, 200);
    if (!b || !date || !title) return json({ error: "invalid_meeting" }, 400, origin);
    const row = await db.createMeeting(env.DB, { date, title, minutes_md: asStr(b.minutes_md, 50000), action_items: jsonStringArray(b.action_items, 100), attendees: jsonStringArray(b.attendees, 100), created_by: adminId });
    const rowId = asInt((row as { id?: unknown } | null)?.id);
    if (rowId != null && (b as Record<string, unknown>).notify_members !== false) {
      await broadcastClubAnnouncement(ctx, env, {
        kind: "announcement",
        title: `Meeting minutes: ${title}`.slice(0, 80),
        body: `${date} club meeting notes are now posted.`.slice(0, 180),
        href: "/gvdg-members.html#club",
        refKey: `meeting-${rowId}`,
        tag: `meeting-${rowId}`,
      });
    }
    return json({ meeting: row }, 201, origin);
  }
  if (method === "PATCH" && seg.length === 3 && id != null) {
    const b = (await readJson(request)) ?? {};
    const patch: db.MeetingPatch = {};
    if ("date" in b) {
      const d = asStr(b.date, 40);
      if (!d) return json({ error: "invalid_meeting" }, 400, origin);
      patch.date = d;
    }
    if ("title" in b) {
      const t = asStr(b.title, 200);
      if (!t) return json({ error: "invalid_meeting" }, 400, origin);
      patch.title = t;
    }
    if ("minutes_md" in b) patch.minutes_md = b.minutes_md == null || b.minutes_md === "" ? null : asStr(b.minutes_md, 50000);
    if ("action_items" in b) patch.action_items = b.action_items == null ? null : jsonStringArray(b.action_items, 100);
    if ("attendees" in b) patch.attendees = b.attendees == null ? null : jsonStringArray(b.attendees, 100);
    const row = await db.updateMeeting(env.DB, id, patch);
    return row ? json({ meeting: row }, 200, origin) : json({ error: "not_found" }, 404, origin);
  }
  if (method === "DELETE" && seg.length === 3 && id != null) {
    await db.deleteMeeting(env.DB, id);
    return json({ ok: true }, 200, origin);
  }
  return null;
}
