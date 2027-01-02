import { describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import { signSession } from "../src/jwt.js";
import { buildPdgaSyncedResults } from "../src/pdga-results-sync.js";
import type { PdgaLiveRoundBlock } from "../src/pdga-live-api.js";

describe("buildPdgaSyncedResults", () => {
  it("aggregates multi-round scores, computes hole breakdowns, and matches roster members by PDGA# or unique name", () => {
    const r1: PdgaLiveRoundBlock = {
      division: "MPO", pool: null, liveRoundId: 1, teeTimes: false, shotgunTime: null, holesCount: 2,
      scores: [
        {
          resultId: 101, scoreId: 1, roundId: 1, pdgaNumber: "80024", name: "Kyle G.", shortName: "Kyle",
          profileUrl: null, division: "MPO", pool: null, rating: 960, runningPlace: 1, tied: false, previousPlace: null,
          toPar: -2, parThruRound: -2, roundToPar: -2, roundScore: 5, roundRating: 970, played: 2, completed: true, dnf: false,
          holeScores: [2, 3], holePars: [3, 4],
        },
        {
          resultId: 102, scoreId: 2, roundId: 1, pdgaNumber: null, name: "Jordan Reyes", shortName: "Jordan",
          profileUrl: null, division: "MPO", pool: null, rating: 940, runningPlace: 2, tied: false, previousPlace: null,
          toPar: 0, parThruRound: 0, roundToPar: 0, roundScore: 7, roundRating: 940, played: 2, completed: true, dnf: false,
          holeScores: [3, 4], holePars: [3, 4],
        },
      ],
    };
    const r2: PdgaLiveRoundBlock = {
      ...r1,
      scores: [
        { ...r1.scores[0]!, roundScore: 6, roundRating: 950, runningPlace: 1, toPar: -3, holeScores: [3, 3], holePars: [3, 4] },
        { ...r1.scores[1]!, roundScore: 8, roundRating: 920, runningPlace: 2, toPar: 1, holeScores: [4, 4], holePars: [3, 4] },
      ],
    };
    const rows = buildPdgaSyncedResults(
      1053,
      [
        { division: "MPO", round: 1, blocks: [r1] },
        { division: "MPO", round: 2, blocks: [r2] },
      ],
      [
        { memberId: "m_80024", name: "Kyle Gray", pdgaNo: "80024" },
        { memberId: "m_jr", name: "Jordan Reyes", pdgaNo: null },
      ],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      event_id: 1053,
      member_id: "m_80024",
      place: 1,
      total: 11,
      to_par: -3,
      rating: 960,
      scoring_group: JSON.stringify({ label: "MPO" }),
    });
    expect(JSON.parse(rows[0]!.breakdown!)).toMatchObject({ birdies: 3, pars: 1 });
    expect(rows[1]).toMatchObject({
      member_id: "m_jr",
      place: 2,
      total: 15,
      to_par: 1,
      rating: 930,
    });
  });
});

describe("POST /admin/events/:id/pdga-sync-results", () => {
  it("returns 400 when event is not linked to a PDGA event", async () => {
    const SECRET = "z".repeat(40);
    const kv = (init: Record<string, string> = {}) => {
      const m = new Map(Object.entries(init));
      return {
        get: async (k: string) => m.get(k) ?? null,
        put: async (k: string, v: string) => void m.set(k, v),
        delete: async (k: string) => void m.delete(k),
        list: async () => ({ keys: [], list_complete: true }),
      };
    };
    const db = {
      prepare: () => ({
        bind() { return this; },
        first: async () => ({ pdga_event_id: null }),
        all: async () => ({ results: [], success: true }),
        run: async () => ({ success: true }),
      }),
    };
    const env = {
      ROSTER: kv({ "member:m_admin": JSON.stringify({ memberId: "m_admin", name: "Admin", isAdmin: true, pinHash: "x", mustChangePin: false }) }),
      RATELIMIT: kv(),
      DB: db,
      JWT_SECRET: SECRET,
      ALLOWED_ORIGINS: "http://localhost:8080",
    } as unknown as Parameters<typeof worker.fetch>[1];
    const token = await signSession({ sub: "m_admin", mustChangePin: false }, SECRET, 900);
    const res = await worker.fetch(new Request("https://w/admin/events/42/pdga-sync-results", {
      method: "POST",
      headers: { Origin: "http://localhost:8080", authorization: "Bearer " + token },
    }), env);
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("not_pdga_event");
    vi.restoreAllMocks();
  });
});
