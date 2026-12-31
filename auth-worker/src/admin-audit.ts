import type { Env } from "./env.js";
import { json } from "./http.js";
import { getMember } from "./roster.js";

export interface AdminAuditEntry {
  actorId: string;
  actorName?: string | null;
  action: string;
  category: string;
  targetId?: string | null;
  summary: string;
  meta?: Record<string, unknown> | null;
}

const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 50;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function clip(value: string | null | undefined, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/** Build a clean, non-sensitive summary for automatic admin route logging (never logs bodies/secrets). */
export function summarizeAdminRoute(method: string, seg: string[]): { action: string; category: string; targetId: string | null; summary: string } {
  const category = (seg[1] || "admin").slice(0, 40);
  const path = "/" + seg.join("/");
  const action = `${method} ${path}`.slice(0, 120);
  const targetId = seg[2] ? decodeSafe(seg[2]).slice(0, 80) : null;
  const tail = seg.slice(3).map(decodeSafe).filter(Boolean).join(" / ");
  const verb = method === "DELETE" ? "Deleted" : method === "PATCH" || method === "PUT" ? "Updated" : "Action on";
  const parts = [verb, category];
  if (targetId) parts.push(`#${targetId}`);
  if (tail) parts.push(`(${tail})`);
  return { action, category, targetId, summary: parts.join(" ").slice(0, 200) };
}

function decodeSafe(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

/** Best-effort D1 audit log write. Never throws so stub DBs or transient errors never block admin work. */
export async function recordAdminAudit(env: Env, entry: AdminAuditEntry): Promise<void> {
  if (!env?.DB || typeof env.DB.prepare !== "function") return;
  try {
    let actorName = clip(entry.actorName, 80);
    if (!actorName && env.ROSTER && entry.actorId) {
      const m = await getMember(env.ROSTER, entry.actorId).catch(() => null);
      actorName = clip(m?.name, 80);
    }
    const metaJson = entry.meta ? JSON.stringify(entry.meta).slice(0, 600) : null;
    await env.DB.prepare(
      `INSERT INTO admin_audit_log (actor_id, actor_name, action, category, target_id, summary, meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        entry.actorId.slice(0, 80),
        actorName,
        entry.action.slice(0, 120),
        entry.category.slice(0, 40),
        clip(entry.targetId, 80),
        entry.summary.slice(0, 240),
        metaJson,
      )
      .run();
  } catch {
    /* best-effort */
  }
}

export async function handleAdminAudit(
  request: Request,
  env: Env,
  origin: string | null,
  method: string,
  seg: string[],
): Promise<Response | null> {
  if (method !== "GET" || seg.length !== 2) return null;
  const url = new URL(request.url);
  const category = (url.searchParams.get("category") || "").trim().slice(0, 40);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
  const rawFrom = (url.searchParams.get("from") || "").trim();
  const rawTo = (url.searchParams.get("to") || "").trim();
  const from = ISO_DAY.test(rawFrom) ? rawFrom : "";
  const to = ISO_DAY.test(rawTo) ? rawTo : "";
  const rawLimit = parseInt(url.searchParams.get("limit") || String(DEFAULT_LIMIT), 10);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(MAX_LIMIT, rawLimit)) : DEFAULT_LIMIT;

  const where: string[] = [];
  const binds: unknown[] = [];
  if (category) {
    where.push("category = ?");
    binds.push(category);
  }
  if (from) {
    where.push("substr(created_at, 1, 10) >= ?");
    binds.push(from);
  }
  if (to) {
    where.push("substr(created_at, 1, 10) <= ?");
    binds.push(to);
  }
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    where.push("(lower(summary) LIKE ? OR lower(action) LIKE ? OR lower(COALESCE(actor_name, actor_id)) LIKE ? OR lower(COALESCE(target_id, '')) LIKE ?)");
    binds.push(like, like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  try {
    const rows = await env.DB.prepare(
      `SELECT id, created_at, actor_id, actor_name, action, category, target_id, summary, meta_json
       FROM admin_audit_log
       ${clause}
       ORDER BY id DESC
       LIMIT ?`,
    )
      .bind(...binds, limit)
      .all<{
        id: number;
        created_at: string;
        actor_id: string;
        actor_name: string | null;
        action: string;
        category: string;
        target_id: string | null;
        summary: string;
        meta_json: string | null;
      }>();

    const cats = await env.DB.prepare(
      "SELECT DISTINCT category FROM admin_audit_log ORDER BY category ASC",
    ).all<{ category: string }>();

    const entries = (rows.results ?? []).map((r) => {
      let meta: Record<string, unknown> | null = null;
      if (r.meta_json) {
        try { meta = JSON.parse(r.meta_json) as Record<string, unknown>; } catch { meta = null; }
      }
      return {
        id: r.id,
        createdAt: r.created_at,
        actorId: r.actor_id,
        actorName: r.actor_name,
        action: r.action,
        category: r.category,
        targetId: r.target_id,
        summary: r.summary,
        meta,
      };
    });

    return json({
      entries,
      categories: (cats.results ?? []).map((c) => c.category).filter(Boolean),
    }, 200, origin);
  } catch {
    return json({ entries: [], categories: [] }, 200, origin);
  }
}
