import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  blogShareUrl,
  buildBlogShareText,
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

test("wrapCanvasLines wraps words cleanly and ellipsizes overflow at maxLines", () => {
  const ctx = { measureText: (s) => ({ width: s.length * 10 }) };
  const lines = wrapCanvasLines(ctx, "Greenville Disc Golf Club hosts an unforgettable championship weekend", 160, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith("…"));
  assert.ok(lines.every((l) => ctx.measureText(l).width <= 160));
});

test("blog share card modules obey repo safety, token, and glyph invariants", () => {
  for (const file of ["src/shared/blog-share-card.js", "src/public-app/blog-app.js"]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, `${file} failed invariant`);
  }
  const css = readFileSync("blog-page.css", "utf8");
  assert.doesNotMatch(css.slice(css.indexOf("dialog.blog-share-dialog")), /#[0-9a-fA-F]{3,8}\b/, "share dialog CSS must use tokens only");
});
