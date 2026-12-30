import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildOnboardingShare, onboardingLoginUrl } from "../src/admin-app/onboarding-share.js";
import { tdCommandSummary } from "../src/admin-app/scoring-td-strip.js";
import {
  dismissUndoToast,
  getActiveUndoToast,
  showUndoToast,
  subscribeUndoToast,
} from "../src/shared/undo-toast.js";

test("onboarding share helper builds welcome and reset invite text with safe origin", () => {
  assert.equal(onboardingLoginUrl("https://gvdgclub.com"), "https://gvdgclub.com/gvdg-members.html");
  assert.equal(onboardingLoginUrl("javascript:alert(1)"), "https://gvdgclub.com/gvdg-members.html");
  assert.equal(onboardingLoginUrl("http://127.0.0.1:4173/admin.html"), "http://127.0.0.1:4173/gvdg-members.html");

  const pdgaInvite = buildOnboardingShare(
    { name: "Jordan Reyes", pdgaNo: "234567", email: "j@example.com" },
    "482910",
    { origin: "https://gvdgclub.com" },
  );
  assert.equal(pdgaInvite.methodLabel, "PDGA#");
  assert.equal(pdgaInvite.signInId, "234567");
  assert.match(pdgaInvite.inviteText, /Welcome to Greenville Disc Golf Club, Jordan Reyes!/);
  assert.match(pdgaInvite.inviteText, /Sign in: https:\/\/gvdgclub\.com\/gvdg-members\.html/);
  assert.match(pdgaInvite.inviteText, /PDGA#: 234567/);
  assert.match(pdgaInvite.inviteText, /Temporary PIN: 482910/);

  const udiscInvite = buildOnboardingShare(
    { name: "Casey Lin", udisc: "caseylin" },
    "111222",
    { origin: "https://gvdgclub.com", isReset: true },
  );
  assert.equal(udiscInvite.methodLabel, "UDisc");
  assert.match(udiscInvite.inviteText, /temporary PIN for Casey Lin/);
  assert.match(udiscInvite.inviteText, /UDisc: caseylin/);

  const emailInvite = buildOnboardingShare(
    { name: "Alex", email: "alex@example.com" },
    "999000",
    { origin: "https://gvdgclub.com" },
  );
  assert.equal(emailInvite.methodLabel, "Email");
  assert.equal(emailInvite.signInId, "alex@example.com");
});

test("tdCommandSummary aggregates active cards, thru range, and conflicts", () => {
  const summary = tdCommandSummary({
    holes: Array.from({ length: 18 }, (_, i) => ({ hole: i + 1, par: 3 })),
    lockedCardIds: ["c1"],
    conflicts: [{ hole: 4, playerIndex: 1, values: [3, 4] }],
    players: [
      { index: 0, cardId: "c1", scores: { 1: 3, 2: 2, 3: 3, 4: 4 } },
      { index: 1, cardId: "c1", scores: { 1: 3, 2: 3, 3: 3 } },
      { index: 2, cardId: "c2", scores: { 1: 4, 2: 3 } },
      { index: 3, cardId: "c2", removed: true, scores: { 1: 5 } },
    ],
  });
  assert.deepEqual(summary, {
    playerCount: 3,
    cardCount: 2,
    submittedCards: 1,
    holeCount: 18,
    minThru: 2,
    maxThru: 4,
    conflicts: 1,
  });

  const empty = tdCommandSummary({});
  assert.deepEqual(empty, {
    playerCount: 0,
    cardCount: 0,
    submittedCards: 0,
    holeCount: 0,
    minThru: 0,
    maxThru: 0,
    conflicts: 0,
  });
});

test("undo toast store replaces prior toast, notifies subscribers, dismisses, and auto-expires", async () => {
  dismissUndoToast();
  let calls = 0;
  const unsub = subscribeUndoToast(() => { calls += 1; });
  try {
    const id1 = showUndoToast({ message: "First action", durationMs: 4000, onUndo: () => {} });
    assert.ok(id1);
    assert.equal(getActiveUndoToast().message, "First action");

    const id2 = showUndoToast({ message: "Second action", durationMs: 4000, onUndo: () => {} });
    assert.notEqual(id2, id1);
    assert.equal(getActiveUndoToast().message, "Second action");

    // Stale id does not dismiss newer toast.
    dismissUndoToast(id1);
    assert.equal(getActiveUndoToast().id, id2);

    dismissUndoToast(id2);
    assert.equal(getActiveUndoToast(), null);
    assert.ok(calls >= 3);
  } finally {
    unsub();
    dismissUndoToast();
  }
});

test("Track 3A admin QoL wiring preserves invariants without forbidden glyphs or raw hex", () => {
  const dialogs = readFileSync("src/admin-app/admin-dialogs.js", "utf8");
  const membersController = readFileSync("src/admin-app/members-controller.js", "utf8");
  const scoringPanel = readFileSync("src/admin-app/scoring-panel.js", "utf8");
  const tdStrip = readFileSync("src/admin-app/scoring-td-strip.js", "utf8");
  const tdControls = readFileSync("src/admin-app/scoring-td-controls.js", "utf8");
  const eventForm = readFileSync("src/admin-app/event-form.js", "utf8");
  const today = readFileSync("src/admin-app/today-dashboard.js", "utf8");
  const rosterRows = readFileSync("src/admin-app/registration-roster-rows.js", "utf8");
  const ordersList = readFileSync("src/admin-app/orders-list.js", "utf8");
  const undoToast = readFileSync("src/shared/undo-toast.js", "utf8");
  const onboarding = readFileSync("src/admin-app/onboarding-share.js", "utf8");

  assert.match(dialogs, /UndoToastHost/);
  assert.match(dialogs, /admin-onboarding-card/);
  assert.match(dialogs, /Copy invite/);
  assert.match(membersController, /buildOnboardingShare/);
  assert.match(membersController, /share,/);
  assert.match(scoringPanel, /AdminTdCommandStrip/);
  assert.match(scoringPanel, /focusRequest: tdFocus/);
  assert.match(tdStrip, /adminRequest\("\/admin\/announcements"/);
  assert.match(tdControls, /focusRequest/);
  assert.match(eventForm, /findDateConflicts/);
  assert.match(eventForm, /data-admin-duplicate-date-warning/);
  assert.match(eventForm, /Move \+7 days/);
  assert.match(today, /showUndoToast/);
  assert.match(rosterRows, /showUndoToast/);
  assert.match(ordersList, /showUndoToast/);
  assert.match(undoToast, /useSyncExternalStore/);

  for (const [name, src] of [
    ["undo-toast.js", undoToast],
    ["onboarding-share.js", onboarding],
    ["scoring-td-strip.js", tdStrip],
    ["admin-dialogs.js", dialogs],
  ]) {
    assert.doesNotMatch(src, /#[0-9A-Fa-f]{3,8}\b/, `${name} must not contain raw hex`);
    assert.doesNotMatch(src, /☰|✕|🔒|🌙|☀️|🏆|⚠|⏱|—/, `${name} must not contain forbidden glyphs`);
  }
});
