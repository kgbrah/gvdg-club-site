import type { D1Like } from "./db-types.js";

export interface BoardPostInput {
  parent_id?: number | null;
  member_id: string;
  author_name: string;
  body: string;
}

export async function getBoardFeed(db: D1Like, limit = 50): Promise<Record<string, unknown>[]> {
  const posts = (await db.prepare("SELECT * FROM board_posts WHERE parent_id IS NULL ORDER BY id DESC LIMIT ?").bind(limit).all()).results;
  const ids = posts.map((p) => p.id as number);
  let replies: Record<string, unknown>[] = [];
  if (ids.length) {
    const placeholders = ids.map(() => "?").join(",");
    replies = (await db.prepare(`SELECT * FROM board_posts WHERE parent_id IN (${placeholders}) ORDER BY id ASC`).bind(...ids).all()).results;
  }
  const byParent = new Map<number, Record<string, unknown>[]>();
  for (const r of replies) {
    const pid = r.parent_id as number;
    const parentReplies = byParent.get(pid);
    if (parentReplies) {
      parentReplies.push(r);
    } else {
      byParent.set(pid, [r]);
    }
  }
  return posts.map((p) => ({ ...p, replies: byParent.get(p.id as number) ?? [] }));
}

export async function getBoardPost(db: D1Like, id: number) {
  return db.prepare("SELECT * FROM board_posts WHERE id = ?").bind(id).first();
}

export async function createBoardPost(db: D1Like, p: BoardPostInput) {
  return db
    .prepare("INSERT INTO board_posts (parent_id, member_id, author_name, body) VALUES (?, ?, ?, ?) RETURNING *")
    .bind(p.parent_id ?? null, p.member_id, p.author_name, p.body)
    .first();
}

export async function deleteBoardPost(db: D1Like, id: number) {
  await db.prepare("DELETE FROM board_posts WHERE id = ?").bind(id).run();
}

export interface FundraiserInput {
  title: string;
  body_md?: string | null;
  goal_cents?: number | null;
  raised_cents?: number | null;
  paypal_url?: string | null;
  status?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  created_by?: string | null;
}

export async function listFundraisers(db: D1Like) {
  return (await db.prepare("SELECT * FROM fundraisers ORDER BY (status = 'active') DESC, id DESC").all()).results;
}

export async function getFundraiser(db: D1Like, id: number) {
  return db.prepare("SELECT * FROM fundraisers WHERE id = ?").bind(id).first();
}

export async function createFundraiser(db: D1Like, f: FundraiserInput) {
  return db
    .prepare(
      "INSERT INTO fundraisers (title, body_md, goal_cents, raised_cents, paypal_url, status, starts_at, ends_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(f.title, f.body_md ?? null, f.goal_cents ?? null, f.raised_cents ?? 0, f.paypal_url ?? null, f.status ?? "active", f.starts_at ?? null, f.ends_at ?? null, f.created_by ?? null)
    .first();
}

export type FundraiserPatch = { title?: string | null; body_md?: string | null; goal_cents?: number | null; raised_cents?: number | null; paypal_url?: string | null; status?: string | null; starts_at?: string | null; ends_at?: string | null };

export async function updateFundraiser(db: D1Like, id: number, f: FundraiserPatch) {
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (f.title !== undefined) { sets.push("title = ?"); binds.push(f.title); }
  if (f.body_md !== undefined) { sets.push("body_md = ?"); binds.push(f.body_md); }
  if (f.goal_cents !== undefined) { sets.push("goal_cents = ?"); binds.push(f.goal_cents); }
  if (f.raised_cents !== undefined) { sets.push("raised_cents = ?"); binds.push(f.raised_cents); }
  if (f.paypal_url !== undefined) { sets.push("paypal_url = ?"); binds.push(f.paypal_url); }
  if (f.status !== undefined) { sets.push("status = ?"); binds.push(f.status); }
  if (f.starts_at !== undefined) { sets.push("starts_at = ?"); binds.push(f.starts_at); }
  if (f.ends_at !== undefined) { sets.push("ends_at = ?"); binds.push(f.ends_at); }
  if (!sets.length) return getFundraiser(db, id);
  binds.push(id);
  return db.prepare(`UPDATE fundraisers SET ${sets.join(", ")} WHERE id = ? RETURNING *`).bind(...binds).first();
}

export async function deleteFundraiser(db: D1Like, id: number) {
  await db.prepare("DELETE FROM fundraisers WHERE id = ?").bind(id).run();
}

export interface MeetingInput {
  date: string;
  title: string;
  minutes_md?: string | null;
  action_items?: string | null;
  attendees?: string | null;
  created_by?: string | null;
}

export async function listMeetings(db: D1Like) {
  return (await db.prepare("SELECT * FROM meetings ORDER BY date DESC, id DESC").all()).results;
}

export async function getMeeting(db: D1Like, id: number) {
  return db.prepare("SELECT * FROM meetings WHERE id = ?").bind(id).first();
}

export async function createMeeting(db: D1Like, m: MeetingInput) {
  return db
    .prepare("INSERT INTO meetings (date, title, minutes_md, action_items, attendees, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING *")
    .bind(m.date, m.title, m.minutes_md ?? null, m.action_items ?? null, m.attendees ?? null, m.created_by ?? null)
    .first();
}

export type MeetingPatch = { date?: string | null; title?: string | null; minutes_md?: string | null; action_items?: string | null; attendees?: string | null };

export async function updateMeeting(db: D1Like, id: number, m: MeetingPatch) {
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (m.date !== undefined) { sets.push("date = ?"); binds.push(m.date); }
  if (m.title !== undefined) { sets.push("title = ?"); binds.push(m.title); }
  if (m.minutes_md !== undefined) { sets.push("minutes_md = ?"); binds.push(m.minutes_md); }
  if (m.action_items !== undefined) { sets.push("action_items = ?"); binds.push(m.action_items); }
  if (m.attendees !== undefined) { sets.push("attendees = ?"); binds.push(m.attendees); }
  if (!sets.length) return getMeeting(db, id);
  binds.push(id);
  return db.prepare(`UPDATE meetings SET ${sets.join(", ")} WHERE id = ? RETURNING *`).bind(...binds).first();
}

export async function deleteMeeting(db: D1Like, id: number) {
  await db.prepare("DELETE FROM meetings WHERE id = ?").bind(id).run();
}
