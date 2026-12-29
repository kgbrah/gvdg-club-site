import type { Env } from "./env.js";
import { requireAuth } from "./authz.js";
import { json, readJson } from "./http.js";

const DISC_KEY = (id: string) => `disc-color:${id}`;
const DISC_IDS = new Set([
  "orange",
  "blue",
  "gold",
  "forest",
  "white",
  "ink",
  "fire",
  "pink",
  "teal",
  "purple",
  "multicolor",
  "tiedye",
]);

export function sanitizeDiscColor(raw: unknown): string | null {
  const id = String(raw || "").trim().toLowerCase();
  return DISC_IDS.has(id) ? id : null;
}

const PREF_KIND = "disc-color";

async function readDiscColorRaw(env: Env, memberId: string): Promise<string | null> {
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT value FROM member_preferences WHERE member_id = ? AND kind = ?")
        .bind(memberId, PREF_KIND)
        .first<{ value?: string }>();
      if (row && typeof row.value === "string") return row.value;
    } catch {
      /* partial test schemas without member_preferences fall back to KV */
    }
  }
  return await env.ROSTER.get(DISC_KEY(memberId));
}

async function writeDiscColorRaw(env: Env, memberId: string, value: string): Promise<void> {
  if (env.DB) {
    try {
      const row = await env.DB.prepare(
        "INSERT INTO member_preferences (member_id, kind, value, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(member_id, kind) DO UPDATE SET value = excluded.value, updated_at = datetime('now') RETURNING member_id",
      ).bind(memberId, PREF_KIND, value).first<{ member_id?: string }>();
      if (row?.member_id === memberId) return;
    } catch {
      /* partial test schemas without member_preferences fall back to KV */
    }
  }
  await env.ROSTER.put(DISC_KEY(memberId), value);
}

async function deleteDiscColorRaw(env: Env, memberId: string): Promise<void> {
  if (env.DB) {
    try {
      await env.DB.prepare("DELETE FROM member_preferences WHERE member_id = ? AND kind = ?")
        .bind(memberId, PREF_KIND).run();
    } catch {
      /* optional in partial test schemas */
    }
  }
  const key = DISC_KEY(memberId);
  if ((await env.ROSTER.get(key)) !== null) await env.ROSTER.delete(key);
}

export async function handleDiscColor(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
): Promise<Response> {
  const claims = await requireAuth(request, env);
  if (!claims) return json({ error: "unauthorized" }, 401, origin);

  if (method === "GET") {
    const stored = await readDiscColorRaw(env, claims.sub);
    return json({ discColor: sanitizeDiscColor(stored) }, 200, origin);
  }

  if (method === "DELETE") {
    await deleteDiscColorRaw(env, claims.sub);
    return json({ discColor: null }, 200, origin);
  }

  if (method === "PUT") {
    const body = await readJson(request);
    const discColor = sanitizeDiscColor(body?.discColor ?? body?.color ?? body);
    if (!discColor) return json({ error: "invalid_disc_color" }, 400, origin);
    await writeDiscColorRaw(env, claims.sub, discColor);
    return json({ discColor }, 200, origin);
  }

  return json({ error: "method_not_allowed" }, 405, origin);
}
