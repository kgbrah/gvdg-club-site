import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { signSession } from "../src/jwt.js";

const SECRET = "y".repeat(40);
const members = {
  "member:m_admin": JSON.stringify({ memberId: "m_admin", name: "Admin", isAdmin: true, pinHash: "x", mustChangePin: false }),
};
const kv = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return {
    get: async (k: string) => m.get(k) ?? null,
    put: async (k: string, v: string) => void m.set(k, v),
    delete: async (k: string) => void m.delete(k),
  };
};

const EXISTING_HOLES = JSON.stringify([
  { hole: 1, par: 3, tee: { label: "H1 tee", lat: 35.612, lng: -77.366 }, target: { label: "H1 pin", lat: 35.6128, lng: -77.366 } },
  { hole: 2, par: 3, tee: { label: "H2 tee", lat: 35.613, lng: -77.366 }, target: { label: "H2 pin", lat: 35.6139, lng: -77.366 } },
]);

describe("admin layout PATCH clears stale crowdsourced map consensus", () => {
  it("clears only the holes and pin kinds whose coordinates changed", async () => {
    const deleted: { table: string; layoutId: unknown; hole: unknown; kind: unknown }[] = [];
    const db = {
      prepare: (sql: string) => {
        let bound: unknown[] = [];
        return {
          bind(...args: unknown[]) {
            bound = args;
            return this;
          },
          all: async () => ({ results: [], success: true }),
          first: async () => {
            if (/SELECT \* FROM course_layouts WHERE id/i.test(sql) || /UPDATE course_layouts/i.test(sql)) {
              return { id: 7, course_id: 3, name: "Main", holes: EXISTING_HOLES, total_par: 6 };
            }
            return null;
          },
          run: async () => {
            const match = sql.match(/DELETE FROM (course_map_consensus|course_map_marks)/i);
            if (match) {
              deleted.push({ table: match[1]!.toLowerCase(), layoutId: bound[0], hole: bound[1], kind: bound[2] });
            }
            return { success: true };
          },
        };
      },
    };
    const env = {
      ROSTER: kv(members),
      RATELIMIT: kv(),
      DB: db,
      JWT_SECRET: SECRET,
      ALLOWED_ORIGINS: "http://localhost:8080",
    } as unknown as Parameters<typeof worker.fetch>[1];
    const token = await signSession({ sub: "m_admin", mustChangePin: false }, SECRET, 900);

    const res = await worker.fetch(new Request("https://w/admin/layouts/7", {
      method: "PATCH",
      headers: {
        Origin: "http://localhost:8080",
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        holes: [
          { hole: 1, par: 3, tee: { label: "H1 tee", lat: 35.612, lng: -77.366 }, target: { label: "H1 pin", lat: 35.61295, lng: -77.366 } },
          { hole: 2, par: 3, tee: { label: "H2 tee", lat: 35.613, lng: -77.366 }, target: { label: "H2 pin", lat: 35.6139, lng: -77.366 } },
        ],
      }),
    }), env);

    expect(res.status).toBe(200);
    expect(deleted).toEqual([
      { table: "course_map_consensus", layoutId: 7, hole: 1, kind: "target" },
      { table: "course_map_marks", layoutId: 7, hole: 1, kind: "target" },
    ]);
  });
});
