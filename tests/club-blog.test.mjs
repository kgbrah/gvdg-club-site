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

  assert.ok(existsSync("auth-worker/migrations/0089_blog_casual_rounds.sql"));
  const roundsRoutes = readFileSync("auth-worker/src/club-rounds-routes.ts", "utf8");
  assert.match(roundsRoutes, /generateCasualBlogPost/);
  assert.match(roundsRoutes, /finish-card/);
  const spectator = readFileSync("auth-worker/src/spectator-access.ts", "utf8");
  assert.match(spectator, /UPDATE club_blog_posts SET visibility/);
  const messages = readFileSync("src/members-app/messages-panel.js", "utf8");
  assert.match(messages, /export function blogStoryHref/);
  const homeAlert = readFileSync("src/members-app/inbox-home-alert.js", "utf8");
  assert.match(homeAlert, /data-member-blog-alert/);
  const overview = readFileSync("src/members-app/overview-dashboard.js", "utf8");
  assert.match(overview, /BlogMentionsCard/);
  const blogApp = readFileSync("src/public-app/blog-app.js", "utf8");
  assert.match(blogApp, /Casual Rounds/);
  assert.match(blogApp, /Card only/);

  for (const file of [
    "src/public-app/blog-app.js",
    "src/public-app/blog-api.js",
    "src/members-app/scouting-report-card.js",
    "src/members-app/blog-mentions-card.js",
    "src/members-app/inbox-home-alert.js",
    "src/members-app/messages-panel.js",
    "src/admin-app/announcements-panel.js",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|appendChild|[☰✕🔒🌙☀️🏆⚠⏱🥏📅📍✅]/, file);
  }
});

test("blogStoryHref only allows safe relative Club Blog story links", async () => {
  const { blogStoryHref } = await import("../src/members-app/messages-panel.js");
  assert.equal(blogStoryHref("/gvdg-blog.html#story/casual-abc123"), "/gvdg-blog.html#story/casual-abc123");
  assert.equal(blogStoryHref("/gvdg-blog.html#story/event-1049"), "/gvdg-blog.html#story/event-1049");
  assert.equal(blogStoryHref("https://evil.example/gvdg-blog.html#story/x"), null);
  assert.equal(blogStoryHref("/gvdg-blog.html#story/a\\b"), null);
  assert.equal(blogStoryHref("/gvdg-members.html#events"), null);
  assert.equal(blogStoryHref("/gvdg-blog.html#story/<script>"), null);
});
