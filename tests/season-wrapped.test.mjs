import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { availableWrappedYears, buildSeasonWrapped, seasonWrappedSharePost } from "../src/members-app/season-wrapped-model.js";
import { BLOG_CATEGORY_LABELS, buildBlogShareText, shareCardFilename } from "../src/shared/blog-share-card.js";

const SAMPLE_RESULTS = [
  { id: 1, event_name: "Winter Classic", event_date: "2026-11-08", course_name: "Ayden Park", place: 1, total: 51, to_par: -3, rating: 952 },
  { id: 2, event_name: "Summer Open", event_date: "2026-07-12", course_name: "Ayden Park", place: 2, total: 53, to_par: -1, rating: 938 },
  { id: 3, event_name: "Spring Opener", event_date: "2026-03-15", course_name: "West Meadowbrook Park", place: 5, total: 56, to_par: 2, rating: 912 },
  { id: 4, event_name: "Fall Finale", event_date: "2025-10-10", course_name: "ECU North", place: 3, total: 54, to_par: 0, rating: 920 },
];

const SAMPLE_CASUAL = [
  { id: 10, round_code: "C1", course_name: "Ayden Park", finalized_at: "2026-08-22T18:00:00Z", total: 50, to_par: -4 },
];

const SAMPLE_RATINGS = {
  competitive: {
    rounds: [
      { date: "2026-03-15", rating: 912 },
      { date: "2026-05-01", rating: 920 },
      { date: "2026-07-12", rating: 938 },
      { date: "2026-11-08", rating: 952 },
      { date: "2025-10-10", rating: 920 },
    ],
  },
};

test("defaults to prior calendar year (2026) on 2027-01-01 and computes season highlights", () => {
  const now = new Date("2027-01-01T14:00:00Z");
  assert.deepEqual(availableWrappedYears({ results: SAMPLE_RESULTS, casual: SAMPLE_CASUAL, ratings: SAMPLE_RATINGS }), [2026, 2025]);
  const wrapped = buildSeasonWrapped({
    results: SAMPLE_RESULTS,
    casual: SAMPLE_CASUAL,
    ratings: SAMPLE_RATINGS,
    memberName: "Blake Poland",
    pdgaNo: "123456",
    now,
  });
  assert.ok(wrapped);
  assert.equal(wrapped.year, 2026);
  assert.equal(wrapped.eventRounds, 3);
  assert.equal(wrapped.casualRounds, 1);
  assert.equal(wrapped.totalRounds, 4);
  assert.equal(wrapped.wins, 1);
  assert.equal(wrapped.podiums, 2);
  assert.equal(wrapped.bestFinish, 1);
  assert.deepEqual(wrapped.bestRound, {
    label: "Ayden Park",
    toPar: -4,
    total: 50,
    rating: null,
    date: "2026-08-22",
  });
  assert.equal(wrapped.peakRating, 952);
  assert.equal(wrapped.avgRating, 931);
  assert.equal(wrapped.ratingDelta, 29);
  assert.deepEqual(wrapped.favoriteCourse, { name: "Ayden Park", count: 3 });
});

test("supports switching to an earlier year and suppresses sparse current-year-only data", () => {
  const now = new Date("2027-01-02T14:00:00Z");
  const prior = buildSeasonWrapped({
    results: SAMPLE_RESULTS,
    casual: SAMPLE_CASUAL,
    ratings: SAMPLE_RATINGS,
    memberName: "Blake Poland",
    targetYear: 2025,
    now,
  });
  assert.equal(prior?.year, 2025);
  assert.equal(prior?.eventRounds, 1);
  assert.equal(prior?.podiums, 1);

  const sparseCurrent = buildSeasonWrapped({
    results: [{ id: 9, event_date: "2027-01-01", to_par: 1 }],
    now,
  });
  assert.equal(sparseCurrent, null);

  const busyCurrent = buildSeasonWrapped({
    results: [
      { id: 1, event_date: "2027-01-05", to_par: 1 },
      { id: 2, event_date: "2027-01-12", to_par: -1 },
      { id: 3, event_date: "2027-01-19", to_par: -2 },
    ],
    now,
  });
  assert.equal(busyCurrent?.year, 2027);
  assert.equal(busyCurrent?.totalRounds, 3);
});

test("seasonWrappedSharePost uses strict public-safe allow-list and works with blog share helpers", () => {
  const wrapped = buildSeasonWrapped({
    results: SAMPLE_RESULTS,
    casual: SAMPLE_CASUAL,
    ratings: SAMPLE_RATINGS,
    memberName: "Blake Poland",
    pdgaNo: "123456",
    now: new Date("2027-01-01T14:00:00Z"),
  });
  const post = seasonWrappedSharePost(wrapped);
  assert.equal(BLOG_CATEGORY_LABELS.season_wrapped, "Season Wrapped");
  assert.equal(post.category, "season_wrapped");
  assert.equal(post.visibility, "public");
  assert.equal(post.slug, "wrapped-2026-123456");
  assert.equal(post.highlights.length, 3);
  assert.equal("email" in post, false);
  assert.equal("phone" in post, false);
  const text = buildBlogShareText(post, "https://gvdgclub.com");
  assert.ok(text.includes("Season Wrapped:"));
  assert.ok(text.includes("https://gvdgclub.com/gvdg-members.html#season"));
  assert.equal(shareCardFilename(post), "wrapped-2026-123456-share.png");
});

test("Season Wrapped CSS in members-sections.css stays token-only without hardcoded hex colors", () => {
  const css = readFileSync(new URL("../members-sections.css", import.meta.url), "utf8");
  const idx = css.indexOf("/* Season Wrapped Year-in-Review");
  assert.ok(idx > 0);
  const section = css.slice(idx);
  assert.equal(/#[0-9a-f]{3,8}/i.test(section), false);
});
