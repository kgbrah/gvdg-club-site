import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("a live round can be shared by code and an unmapped hole can be pinned", () => {
  const view = [
    "src/score-app/scorecard-view.js",
    "src/score-app/scorecard-tools-sheet.js",
    "src/score-app/scorecard-media.js",
    "src/score-app/scorecard-pad.js",
  ].map((p) => readFileSync(p, "utf8")).join("\n");
  const controller = [
    "src/score-app/score-controller.js",
    "src/score-app/score-round-setup-controller.js",
    "src/score-app/score-share-watch-controller.js",
  ].map((p) => readFileSync(p, "utf8")).join("\n");
  const home = readFileSync("src/members-app/overview-dashboard.js", "utf8");
  assert.match(view, /Invite to score/);
  assert.match(view, /Use Round tools to mark the tee or pin/);
  assert.match(view, /"aria-label": "Survey this hole"[\s\S]*"Mark tee"[\s\S]*"Mark pin"/);
  assert.match(view, /Sign in to drop the tee and basket/);
  assert.match(controller, /function shareJoinCode\(\)/);
  assert.match(controller, /Join my card — code /);
  assert.match(controller, /onShareCode: ROUND_CODE && S.status === 'live' \? shareJoinCode : null/);
  assert.match(view, /Use \" \+ value/);
  assert.match(readFileSync("src/score-app/setup-flow.js", "utf8"), /Jump back in/);
  assert.match(controller, /function forgetRecentRound/);
  assert.match(controller, /forgetRecentRound\(ROUND_CODE\)/);
  assert.match(controller, /function pruneLeftRounds/);
  assert.doesNotMatch(view, /pointReady\(props\.gpsFix\)/);
  assert.doesNotMatch(readFileSync("src/shared/hole-map.js", "utf8"), /here: props\.here/);
  assert.match(readFileSync("src/shared/hole-map-model.js", "utf8"), /export function projectLooseHoleMap/);
  assert.match(home, /data-react-home-pdga/);
  assert.match(readFileSync("src/members-app/pdga-events-panel.js", "utf8"), /AddToCalendarButton/);
  assert.match(readFileSync("src/members-app/registration-events.js", "utf8"), /calendarEventFromClub/);
});
