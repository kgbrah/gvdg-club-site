import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/env.js";
import { buildClubCalendarIcs, foldIcsLine } from "../src/club-calendar.js";

function makeKV() {
  const m = new Map<string, string>();
  return {
    get: async (k: string) => m.get(k) ?? null,
    put: async (k: string, v: string) => void m.set(k, v),
    delete: async (k: string) => void m.delete(k),
  };
}

async function makeDb() {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const prepare = (sql: string) => {
    let bound: unknown[] = [];
    const stmt = {
      bind(...args: unknown[]) { bound = args; return stmt; },
      async all() { return { results: sqlite.prepare(sql).all(...(bound as never[])), success: true }; },
      async first() { return sqlite.prepare(sql).get(...(bound as never[])) ?? null; },
      async run() {
        const info = sqlite.prepare(sql).run(...(bound as never[]));
        return { results: [], success: true, meta: { changes: info.changes } };
      },
    };
    return stmt;
  };
  return { raw: sqlite, prepare };
}

describe("club calendar RFC 5545 ICS feed", () => {
  it("folds lines past 75 UTF-8 octets cleanly", () => {
    const long = `SUMMARY:${"A".repeat(90)} — Disc Golf; Open, NC`;
    const folded = foldIcsLine(long);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    }
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
  });

  it("builds valid VCALENDAR with timed/all-day events, workdays, meetings, escaping, and zero cancelled/stale rows", () => {
    const ics = buildClubCalendarIcs({
      now: new Date("2027-01-01T15:00:00Z"),
      events: [
        { id: 1053, name: "Hangover Classic, CEP; Rated", type: "tournament", status: "scheduled", date: "2027-01-01", starts_at: "2027-01-01T14:00:00Z", course_name: "Ayden Park", layout_name: "Long" },
        { id: 1060, name: "Spring Open", type: "tournament", status: "scheduled", date: "2027-03-10", course_name: "West Meadowbrook" },
        { id: 1061, name: "Cancelled Test", type: "tournament", status: "cancelled", date: "2027-03-15" },
        { id: 900, name: "Old Event", type: "league_round", status: "final", date: "2026-10-01" },
      ],
      workdays: [
        { id: 5, title: "Brush Clearing", location_name: "Ayden Park", workday_date: "2027-01-16", start_time: "9:00 AM", karma_reward: 25, status: "open" },
        { id: 6, title: "Done Workday", location_name: "ECU North", workday_date: "2027-01-18", status: "completed" },
      ],
      meetings: [
        { id: 8, title: "January Board Meeting", date: "2027-01-12" },
      ],
    });
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("X-WR-CALNAME:Greenville Disc Golf Club\r\n");
    expect(ics).toContain("DTSTART:20270101T140000Z\r\n");
    expect(ics).toContain("DTEND:20270101T180000Z\r\n");
    expect(ics).toContain("SUMMARY:Hangover Classic\\, CEP\\; Rated\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20270310\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20270311\r\n");
    expect(ics).toContain("SUMMARY:Workday: Brush Clearing\r\n");
    expect(ics).toContain("SUMMARY:Club Meeting: January Board Meeting\r\n");
    expect(ics).not.toContain("Cancelled Test");
    expect(ics).not.toContain("Old Event");
    expect(ics).not.toContain("Done Workday");
  });

  it("serves GET /events/calendar.ics publicly with text/calendar headers and zero PII", async () => {
    const db = await makeDb();
    db.raw.prepare("INSERT INTO events (id, type, name, status, date, notes) VALUES (1053, 'tournament', 'Hangover Classic', 'scheduled', '2027-01-01', 'Check in at tee 1')").run();
    db.raw.prepare("INSERT INTO club_workdays (title, location_name, workday_date, lat, lng, karma_reward, status, created_by) VALUES ('Trail Cleanup', 'Ayden Park', '2027-02-01', 35.61234, -77.36789, 25, 'open', 'secret_admin_id')").run();
    db.raw.prepare("INSERT INTO meetings (date, title, created_by) VALUES ('2027-02-10', 'Winter Planning', 'secret_admin_id')").run();

    const env = {
      DB: db,
      ROSTER: makeKV(),
      RATELIMIT: makeKV(),
      JWT_SECRET: "x".repeat(40),
      ALLOWED_ORIGINS: "https://gvdgclub.com",
    } as unknown as Env;

    const res = await worker.fetch(new Request("https://auth.gvdgclub.com/events/calendar.ics"), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("cache-control")).toContain("max-age=900");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const text = await res.text();
    expect(text).toContain("BEGIN:VCALENDAR");
    expect(text).toContain("Hangover Classic");
    expect(text).toContain("Trail Cleanup");
    expect(text).toContain("Winter Planning");
    expect(text).not.toContain("35.61234");
    expect(text).not.toContain("secret_admin_id");
  });

  it("populates LOCATION from attached event_courses (single and multi-course)", () => {
    const ics = buildClubCalendarIcs({
      now: new Date("2027-01-01T15:00:00Z"),
      events: [
        {
          id: 1049,
          name: "Sunday Baggers Dec 27th",
          type: "league_round",
          status: "final",
          date: "2026-12-27",
          event_courses: [{ course_name: "West Meadowbrook Park", layout_name: "Gold Layout" }],
        },
        {
          id: 1070,
          name: "Two-Course Classic",
          type: "tournament",
          status: "scheduled",
          date: "2027-02-14",
          event_courses: [
            { course_name: "Course A", layout_name: "Blue" },
            { course_name: "Course B", layout_name: "White" },
          ],
        },
      ],
    });
    expect(ics).toContain("LOCATION:West Meadowbrook Park - Gold Layout\r\n");
    expect(ics).toContain("LOCATION:Course A / Course B\r\n");
  });
});
