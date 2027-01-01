import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  blogShareUrl,
  buildBlogShareText,
  eventResultsSharePost,
  formatShareDate,
  scoutingSharePost,
  shareCardFilename,
  wrapCanvasLines,
} from "../src/shared/blog-share-card.js";

test("blog share helpers build safe URLs, captions, filenames, and skip private card-only rounds", () => {
  const post = {
    slug: "hangover-classic-2027",
    category: "tournament",
    headline: "Hangover Classic Recap",
    dek: "A crisp 65-par battle at West Meadowbrook.",
    highlights: [
      { label: "Winner", value: "Alice (-8)" },
      { label: "Field", value: "42 players" },
    ],
    visibility: "public",
  };
  assert.equal(blogShareUrl(post, "https://gvdgclub.com/"), "https://gvdgclub.com/gvdg-blog.html#story/hangover-classic-2027");
  assert.equal(shareCardFilename(post), "hangover-classic-2027-share.png");
  const text = buildBlogShareText(post, "https://gvdgclub.com");
  assert.match(text, /Tournament: Hangover Classic Recap/);
  assert.match(text, /Winner: Alice \(-8\)/);
  assert.match(text, /gvdg-blog\.html#story\/hangover-classic-2027/);

  assert.equal(buildBlogShareText({ ...post, visibility: "card" }, "https://gvdgclub.com"), "");
});

test("scoutingSharePost keeps strictly public-safe stats and never leaks private fields", () => {
  const card = scoutingSharePost({
    memberId: "m_alice",
    memberName: "Alice Green",
    pdgaNo: "123456",
    headline: "Alice Green — Steady Climber",
    email: "secret@example.com",
    privateNote: "Internal TD note",
    writeup: "Long narrative that should not appear on the PNG.",
    metrics: [
      { label: "Rating", value: "942" },
      { label: "Wins", value: "3" },
      { label: "Avg", value: "-4.2" },
      { label: "Extra", value: "ignored" },
    ],
    generatedAt: "2026-12-30T12:00:00Z",
  });
  assert.equal(card.category, "scouting");
  assert.equal(card.footerLabel, "PDGA & Club Stats");
  assert.equal(card.highlights.length, 3);
  assert.equal(blogShareUrl(card, "https://gvdgclub.com"), "https://gvdgclub.com/gvdg-blog.html#scouting");
  const serialized = JSON.stringify(card) + buildBlogShareText(card, "https://gvdgclub.com");
  assert.doesNotMatch(serialized, /secret@example\.com|Internal TD note|Long narrative/);
  assert.match(buildBlogShareText(card, "https://gvdgclub.com"), /Player Scouting: Alice Green/);
});

test("eventResultsSharePost formats stroke, putting, matchplay, and small-field results safely", () => {
  const stroke = eventResultsSharePost(
    { id: 1053, name: "Hangover Classic", date: "2027-01-01", format: "stroke" },
    { name: "West Meadowbrook" },
    [
      { place: 1, name: "Alice", to_par: -8, total: 46 },
      { place: 2, name: "Bob", to_par: -5, total: 49 },
    ],
  );
  assert.equal(stroke.category, "event_results");
  assert.equal(blogShareUrl(stroke, "https://gvdgclub.com"), "https://gvdgclub.com/events.html#event/1053");
  assert.deepEqual(stroke.highlights, [
    { label: "Winner", value: "Alice (-8)" },
    { label: "2nd Place", value: "Bob (-5)" },
    { label: "Field", value: "2 players" },
  ]);

  const putting = eventResultsSharePost(
    { id: 44, name: "Winter Putting", date: "2026-12-10", format: "putting", weightedPutting: true },
    { name: "Pitt Street" },
    [
      { place: 1, name: "Cara", total: 24 },
      { place: 2, name: "Dan", total: 21 },
      { place: 3, name: "Eve", total: 19 },
    ],
  );
  assert.equal(putting.highlights[0].value, "Cara (24 pts)");

  const match = eventResultsSharePost(
    { id: 55, name: "Match Bracket", date: "2026-11-15", format: "matchplay" },
    { name: "Ayden Park" },
    [{ place: 1, name: "Fin", matchLabel: "3 & 2" }],
  );
  assert.equal(match.highlights[0].value, "Fin (3 & 2)");
});

test("formatShareDate keeps date-only strings on the exact calendar day across timezones", () => {
  assert.equal(formatShareDate("2026-12-31"), "Dec 31, 2026");
  assert.equal(formatShareDate("2027-01-01"), "Jan 1, 2027");
  assert.equal(formatShareDate("2027-01-01T15:00:00Z"), "Jan 1, 2027");
  assert.equal(formatShareDate(""), "");
});

test("wrapCanvasLines wraps words cleanly and ellipsizes overflow at maxLines", () => {
  const ctx = { measureText: (s) => ({ width: s.length * 10 }) };
  const lines = wrapCanvasLines(ctx, "Greenville Disc Golf Club hosts an unforgettable championship weekend", 160, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith("…"));
  assert.ok(lines.every((l) => ctx.measureText(l).width <= 160));
});

test("share card modules obey repo safety, token, and glyph invariants", () => {
  for (const file of [
    "src/shared/blog-share-card.js",
    "src/shared/share-card-dialog.js",
    "src/public-app/blog-app.js",
    "src/public-app/events-detail-app.js",
    "src/home-app/blog-strip.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, `${file} failed invariant`);
  }
  const css = readFileSync("public-polish.css", "utf8");
  assert.doesNotMatch(css.slice(css.indexOf("dialog.blog-share-dialog")), /#[0-9a-fA-F]{3,8}\b/, "share dialog CSS must use tokens only");
  const homeCss = readFileSync("home-polish-sections.css", "utf8");
  assert.doesNotMatch(homeCss.slice(homeCss.indexOf("#latest-stories")), /#[0-9a-fA-F]{3,8}\b/, "home blog strip CSS must use tokens only");
});
