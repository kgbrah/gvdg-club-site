import type { D1Like } from "./db-types.js";

export async function listLeagues(db: D1Like) {
  return (await db.prepare("SELECT * FROM leagues ORDER BY season DESC, name").all()).results;
}

export async function createLeague(
  db: D1Like,
  l: { name: string; season?: string | null; format?: string | null; description?: string | null; created_by?: string | null },
) {
  return db
    .prepare("INSERT INTO leagues (name, season, format, description, created_by) VALUES (?, ?, ?, ?, ?) RETURNING *")
    .bind(l.name, l.season ?? null, l.format ?? null, l.description ?? null, l.created_by ?? null)
    .first();
}

export async function getLeague(db: D1Like, id: number) {
  return db.prepare("SELECT * FROM leagues WHERE id = ?").bind(id).first();
}

export async function updateLeague(
  db: D1Like,
  id: number,
  l: { name?: string | null; season?: string | null; format?: string | null; description?: string | null },
) {
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (l.name !== undefined) { sets.push("name = ?"); binds.push(l.name); }
  if (l.season !== undefined) { sets.push("season = ?"); binds.push(l.season); }
  if (l.format !== undefined) { sets.push("format = ?"); binds.push(l.format); }
  if (l.description !== undefined) { sets.push("description = ?"); binds.push(l.description); }
  if (!sets.length) return getLeague(db, id);
  binds.push(id);
  return db.prepare(`UPDATE leagues SET ${sets.join(", ")} WHERE id = ? RETURNING *`).bind(...binds).first();
}

export async function deleteLeague(db: D1Like, id: number) {
  const attached = (await db.prepare("SELECT id, source, status FROM events WHERE league_id = ?").bind(id).all()).results as { id?: number; source?: string | null; status?: string | null }[];
  if (attached.some((event) => event.status === "live")) throw new Error("league_live");
  const imported = attached.filter((event) => event.source === "udisc" && event.id != null).map((event) => Number(event.id));
  if (imported.length) {
    const marks = imported.map(() => "?").join(", ");
    await db.prepare(`UPDATE layout_ssa SET source_event_id = NULL WHERE source_event_id IN (${marks})`).bind(...imported).run();
    await db.prepare(`DELETE FROM events WHERE id IN (${marks})`).bind(...imported).run();
  }
  await db.prepare("UPDATE events SET league_id = NULL, updated_at = datetime('now') WHERE league_id = ?").bind(id).run();
  for (const sql of [
    "DELETE FROM bag_tag_league_ladder WHERE league_id = ?",
    "DELETE FROM bag_tag_league_state WHERE league_id = ?",
    "DELETE FROM bag_tag_league_links WHERE league_id = ?",
    "DELETE FROM bag_tag_challenges WHERE league_id = ?",
    "DELETE FROM bag_tag_moves WHERE league_id = ?",
  ]) {
    try { await db.prepare(sql).bind(id).run(); } catch { /* optional bag-tag tables in partial test schemas */ }
  }
  await db.prepare("DELETE FROM leagues WHERE id = ?").bind(id).run();
}

export async function listLeagueEvents(db: D1Like, leagueId: number) {
  return (await db.prepare("SELECT * FROM events WHERE league_id = ? ORDER BY date DESC, id DESC").bind(leagueId).all()).results;
}

// Every non-cancelled round for a league that still has a round in the last 120 days or ahead.
export async function listLeagueSchedule(db: D1Like) {
  return (
    await db
      .prepare(
        `SELECT l.id AS league_id, l.name AS league_name, l.season, l.format AS league_format,
                e.id, e.name, e.date, e.status, e.external_url, e.starts_at, e.type,
                COALESCE(c.registration_open, 0) AS registration_open
         FROM leagues l
         JOIN events e ON e.league_id = l.id
         LEFT JOIN event_config c ON c.event_id = e.id
         WHERE e.status != 'cancelled'
           AND l.id IN (
             SELECT DISTINCT league_id FROM events
             WHERE league_id IS NOT NULL
               AND status != 'cancelled'
               AND (date IS NULL AND status IN ('scheduled', 'live') OR date >= date('now', '-120 days'))
           )
         ORDER BY l.season DESC, l.name, e.date, e.id`,
      )
      .all()
  ).results;
}

// Leagues that are "active": they have a currently-live round OR a finalized round within the last 60 days.
// Drives the club standings shown on member dashboards; auto-appears/disappears as play happens.
export async function listActiveLeagues(db: D1Like) {
  return (
    await db
      .prepare(
        `SELECT * FROM leagues WHERE id IN (
           SELECT DISTINCT league_id FROM events
           WHERE league_id IS NOT NULL
             AND (status = 'live' OR (status = 'final' AND COALESCE(date, substr(created_at, 1, 10)) >= date('now', '-60 days')))
         ) ORDER BY season DESC, name`,
      )
      .all()
  ).results;
}

// Events currently being scored live (any league or standalone) — for the inline live leaderboards on the dashboard.
export async function listLiveEvents(db: D1Like) {
  return (
    await db
      .prepare("SELECT id, type, name, status, format, date, course_id, layout_id, league_id FROM events WHERE status = 'live' ORDER BY date DESC, id DESC")
      .all()
  ).results;
}

export async function leagueResultRows(db: D1Like, leagueId: number) {
  return (
    await db
      .prepare(
        "SELECT r.event_id, r.member_id, r.name, r.place, r.to_par, r.match_result, r.scoring_group, r.breakdown FROM results r JOIN events e ON e.id = r.event_id WHERE e.league_id = ? AND e.status = 'final'",
      )
      .bind(leagueId)
      .all()
  ).results;
}

export async function listCurrentLeagues(db: D1Like) {
  return (
    await db
      .prepare(
        `SELECT * FROM leagues WHERE id IN (
           SELECT DISTINCT league_id FROM events
           WHERE league_id IS NOT NULL
             AND status != 'cancelled'
             AND (date >= date('now', '-120 days') OR (date IS NULL AND status IN ('scheduled', 'live')))
         ) ORDER BY season DESC, name LIMIT 12`,
      )
      .all()
  ).results;
}

export async function leagueResultRowsForLeagues(db: D1Like, leagueIds: readonly number[]) {
  const unique = [...new Set(leagueIds.filter(Number.isSafeInteger))];
  const byLeague = new Map<number, Record<string, unknown>[]>();
  if (!unique.length) return byLeague;
  const chunks: number[][] = [];
  for (let i = 0; i < unique.length; i += 80) chunks.push(unique.slice(i, i + 80));
  const pages = await Promise.all(
    chunks.map((chunk) =>
      db
        .prepare(
          `SELECT e.league_id, r.event_id, r.member_id, r.name, r.place, r.to_par, r.match_result, r.scoring_group, r.breakdown
             FROM results r JOIN events e ON e.id = r.event_id
            WHERE e.league_id IN (${chunk.map(() => "?").join(",")}) AND e.status = 'final'`,
        )
        .bind(...chunk)
        .all(),
    ),
  );
  for (const res of pages) {
    for (const row of (res?.results ?? []) as Record<string, unknown>[]) {
      const lid = Number(row.league_id);
      if (!Number.isSafeInteger(lid)) continue;
      const list = byLeague.get(lid) ?? [];
      list.push(row);
      byLeague.set(lid, list);
    }
  }
  return byLeague;
}

export async function listEventsForLeagues(db: D1Like, leagueIds: readonly number[]) {
  const unique = [...new Set(leagueIds.filter(Number.isSafeInteger))];
  const byLeague = new Map<number, Record<string, unknown>[]>();
  if (!unique.length) return byLeague;
  const chunks: number[][] = [];
  for (let i = 0; i < unique.length; i += 80) chunks.push(unique.slice(i, i + 80));
  const pages = await Promise.all(
    chunks.map((chunk) =>
      db
        .prepare(
          `SELECT * FROM events WHERE league_id IN (${chunk.map(() => "?").join(",")}) ORDER BY date DESC, id DESC`,
        )
        .bind(...chunk)
        .all(),
    ),
  );
  for (const res of pages) {
    for (const row of (res?.results ?? []) as Record<string, unknown>[]) {
      const lid = Number(row.league_id);
      if (!Number.isSafeInteger(lid)) continue;
      const list = byLeague.get(lid) ?? [];
      list.push(row);
      byLeague.set(lid, list);
    }
  }
  return byLeague;
}
