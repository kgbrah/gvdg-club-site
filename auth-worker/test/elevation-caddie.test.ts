import { describe, expect, it } from "vitest";
import { enrichHolesElevation } from "../src/elevation.js";
import { parseScorableHoles } from "../src/db-courses.js";
import { sanitizeHoles } from "../src/input.js";
import { enrichHoles } from "../src/layouts.js";

describe("elevation and caddie book persistence", () => {
  it("enriches holes from Open-Meteo batch elevation and degrades gracefully on error", async () => {
    const base = [
      { hole: 1, par: 3, distance_ft: 300, tee: { label: "T1", lat: 35.61, lng: -77.36 }, target: { label: "P1", lat: 35.611, lng: -77.36 } },
    ];
    const okFetch = (async () => new Response(JSON.stringify({ elevation: [10, 16] }), { status: 200 })) as typeof fetch;
    const { holes, updated } = await enrichHolesElevation(base, { fetchImpl: okFetch });
    expect(updated).toBe(1);
    expect(holes[0]).toMatchObject({
      tee_elevation_m: 10,
      target_elevation_m: 16,
      elevation_delta_ft: 20,
      plays_like_ft: 330,
    });

    const failFetch = (async () => new Response("err", { status: 500 })) as typeof fetch;
    const fallback = await enrichHolesElevation(base, { fetchImpl: failFetch });
    expect(fallback.updated).toBe(0);
    expect(fallback.holes[0]?.elevation_delta_ft).toBeUndefined();
  });

  it("preserves elevation and caddie fields through sanitizeHoles, enrichHoles, and parseScorableHoles", () => {
    const cleaned = sanitizeHoles([{
      hole: 4,
      par: 3,
      tee: { label: "T4", lat: 35.61, lng: -77.36 },
      target: { label: "P4", lat: 35.6108, lng: -77.36 },
      tee_elevation_m: 12.4,
      target_elevation_m: 18.4,
      elevation_delta_ft: 20,
      caddie_tags: ["ob", "mando", "invalid"],
      caddie_note: "  Road beyond basket is OB.  ",
    }]);
    expect(cleaned).not.toBeNull();
    expect(cleaned![0]).toMatchObject({
      elevation_delta_ft: 20,
      caddie_tags: ["ob", "mando"],
      caddie_note: "Road beyond basket is OB.",
    });

    const enriched = enrichHoles(cleaned!);
    expect(enriched.holes[0]!.plays_like_ft).toBeGreaterThan(enriched.holes[0]!.distance_ft!);

    const scorable = parseScorableHoles(enriched.holes);
    expect(scorable[0]).toMatchObject({
      elevation_delta_ft: 20,
      caddie_tags: ["ob", "mando"],
      caddie_note: "Road beyond basket is OB.",
    });
    expect(scorable[0]!.plays_like_ft).toBe(enriched.holes[0]!.plays_like_ft);
  });
});
