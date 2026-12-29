import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path) {
  return readFileSync(path, "utf8");
}

test("shared a11y module provides announce and a React dialog hook without raw hex", () => {
  const a11y = source("src/shared/a11y.js");
  const tokens = source("tokens.css");
  assert.match(a11y, /export function announce\(/);
  assert.match(a11y, /export function useAccessibleDialog\(/);
  assert.match(a11y, /aria-live/);
  assert.match(a11y, /assertive/);
  assert.match(a11y, /ANNOUNCE_DELAY_MS = 140/);
  assert.match(a11y, /setAttribute\("inert"/);
  assert.match(a11y, /function isA11yOverlay\(/);
  assert.match(a11y, /function isTopmostOverlay\(/);
  assert.match(a11y, /function isOverlayAbove\(/);
  assert.match(a11y, /data-a11y-overlay/);
  assert.match(a11y, /classes\.contains\("overlay"\)/);
  assert.match(a11y, /endsWith\("-overlay"\)/);
  assert.match(a11y, /isOverlayAbove\(node, overlay\)\) continue/);
  assert.match(a11y, /if \(!isTopmostOverlay\(overlay\)\) return;/);
  assert.match(a11y, /DOCUMENT_POSITION_FOLLOWING/);
  assert.match(a11y, /keydown/);
  assert.match(a11y, /Escape/);
  assert.match(a11y, /touchmove/);
  assert.match(a11y, /translateY/);
  assert.match(a11y, /if \(closeOnBackdrop\)/);
  assert.doesNotMatch(a11y, /classList\.contains\("sheet"\)/);
  assert.match(a11y, /pagehide/);
  assert.match(a11y, /gvdg-a11y-announcer/);
  assert.doesNotMatch(a11y, /#[0-9A-Fa-f]{3,8}\b/);
  assert.doesNotMatch(a11y, /Date\.now\(|Math\.random\(/);
  assert.match(tokens, /#gvdg-a11y-announcer \{/);
  assert.match(tokens, /clip-path: inset\(50%\)/);
});

test("course, player, leaderboard, manage-player, confirm-scores, score-dialog, and admin dialogs use the shared a11y hook", () => {
  const course = source("src/home-app/course-modal.js");
  const crotts = source("src/shared/crotts-widget.js");
  const doubles = source("src/members-app/doubles-league-panel.js");
  const leaderboard = source("src/score-app/leaderboard-sheet.js");
  const manage = source("src/score-app/manage-players-sheet.js");
  const notifications = source("src/score-app/notifications.js");
  const adminDialogs = source("src/admin-app/admin-dialogs.js");
  const scorecard = source("src/score-app/scorecard-finish.js");
  const scoreDialogs = source("src/score-app/dialogs.js");

  for (const [name, src] of [
    ["course", course],
    ["Crotts", crotts],
    ["player", doubles],
    ["leaderboard", leaderboard],
    ["manage", manage],
    ["admin", adminDialogs],
    ["confirm", scorecard],
    ["score-dialog", scoreDialogs],
  ]) {
    assert.match(src, /useAccessibleDialog/, name);
    assert.match(src, /createPortal/, name);
    assert.match(src, /role: "dialog"/, name);
    assert.match(src, /dialog\.overlayRef|a11y\.overlayRef/, name);
    assert.match(src, /dialog\.panelRef|a11y\.panelRef/, name);
    assert.match(src, /dialog\.isolated|a11y\.isolated/, name);
    assert.match(src, /"data-a11y-overlay": "true"/, name);
  }

  assert.match(course, /labelledBy: "course-modal-title"/);
  assert.match(course, /label: "Course details"/);
  assert.match(doubles, /labelledBy: "doublesPlayerModalTitle"/);
  assert.match(leaderboard, /labelledBy: "score-leaderboard-title"/);
  assert.match(leaderboard, /label: "Live leaderboard"/);
  assert.match(manage, /labelledBy: "score-manage-players-title"/);
  assert.match(adminDialogs, /labelledBy: titleId/);
  assert.match(scorecard, /labelledBy: "score-confirm-title"/);
  assert.match(scoreDialogs, /labelledBy: titleId/);
  assert.match(notifications, /from "\.\.\/shared\/a11y\.js"/);
  assert.match(notifications, /announce\(message, \{ assertive: options\.variant === "conflict" \}\)/);
});

test("nested score confirms are not isolated by the players sheet behind them", () => {
  const a11y = source("src/shared/a11y.js");
  const manage = source("src/score-app/manage-players-sheet.js");
  const dialogs = source("src/score-app/dialogs.js");
  const controller = source("src/score-app/score-round-setup-controller.js");
  assert.match(manage, /createPortal\(/);
  assert.match(manage, /document\.body/);
  assert.match(dialogs, /createPortal\(/);
  assert.match(dialogs, /document\.body/);
  assert.match(dialogs, /score-dialog-overlay/);
  assert.match(controller, /Leave this round\?/);
  assert.match(controller, /Remove player/);
  assert.match(a11y, /Nested dialogs portal as sibling overlays/);
  assert.match(a11y, /isOverlayAbove\(node, overlay\)\) continue/);
  assert.match(a11y, /if \(!isTopmostOverlay\(overlay\)\) return;/);
});
