import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

test("Club Blog AI sports desk, scouting card, admin backfill, and PDGA purge are wired cleanly", () => {
  assert.ok(existsSync("auth-worker/migrations/0088_club_blog_and_scouting.sql"));
  assert.ok(existsSync("auth-worker/src/ai-client.ts"));
  assert.ok(existsSync("auth-worker/src/blog-writer.ts"));
  assert.ok(existsSync("auth-worker/src/blog-routes.ts"));
  assert.ok(existsSync("scripts/qa/blog-backfill.mjs"));
  assert.ok(existsSync(".github/workflows/blog-backfill.yml"));

  const pdgaApi = readFileSync("auth-worker/src/pdga-api.ts", "utf8");
  assert.match(pdgaApi, /DELETE FROM club_member_scouting_cache WHERE uses_pdga = 1 AND fetched_at < \?/);

  const workerIndex = readFileSync("auth-worker/src/index.ts", "utf8");
  assert.match(workerIndex, /handleBlogRoute/);
  assert.match(workerIndex, /backfillMissingBlogPosts/);

  const liveRoutes = readFileSync("auth-worker/src/club-live-routes.ts", "utf8");
  assert.match(liveRoutes, /generateEventBlogPost/);

  const seasonPage = readFileSync("src/members-app/season-page.js", "utf8");
  assert.match(seasonPage, /ScoutingReportCard/);

  const announcements = readFileSync("src/admin-app/announcements-panel.js", "utf8");
  assert.match(announcements, /\/admin\/blog\/backfill/);
  assert.match(announcements, /Backfill missing event recaps/);

  for (const file of [
    "src/public-app/blog-app.js",
    "src/members-app/scouting-report-card.js",
    "src/admin-app/announcements-panel.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, file);
  }
});
