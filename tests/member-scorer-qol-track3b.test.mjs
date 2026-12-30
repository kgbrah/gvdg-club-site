import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { findTools, MEMBER_DESTINATIONS, readAppRoute } from "../src/shared/app-navigation.js";
import { createCoursePackStore } from "../src/shared/course-packs.js";
import { markNoticesSeenLocal } from "../src/members-app/messages-panel.js";
import {
  collectLayoutSatelliteUrls,
  computePreRoundReadiness,
  readMapPackMeta,
  removeMapPackMeta,
  warmPreRoundPack,
} from "../src/score-app/pre-round-pack.js";

const read = (path) => readFileSync(path, "utf8");

function memoryStorage() {
  const rows = new Map();
  return {
    rows,
    getItem: (key) => (rows.has(key) ? rows.get(key) : null),
    setItem: (key, value) => rows.set(key, String(value)),
    removeItem: (key) => rows.delete(key),
  };
}

function memoryDriver() {
  const rows = new Map();
  return {
    rows,
    get: async (key) => structuredClone(rows.get(key)),
    put: async (pack) => rows.set(pack.key, structuredClone(pack)),
    list: async () => [...rows.values()].map((row) => structuredClone(row)),
    remove: async (key) => rows.delete(key),
  };
}

const sampleTee = { lat: 35.60, lng: -77.37, label: "Long" };
const sampleTarget = { lat: 35.601, lng: -77.369, label: "A" };
const sampleCourse = { id: 42, name: "Rocky Ford", location: "Greenville, NC", ...sampleTee };
const mappedLayout = {
  id: 7,
  course_id: 42,
  name: "Blue Tees",
  revision: "rev-1",
  holes: [
    { hole: 1, par: 3, tee: sampleTee, target: sampleTarget },
    { hole: 2, par: 4, tee: { lat: 35.602, lng: -77.369 }, target: { lat: 35.603, lng: -77.368 } },
  ],
};
const unmappedLayout = {
  id: 8,
  course_id: 42,
  name: "Temp",
  revision: "rev-a",
  holes: [{ hole: 1, par: 3 }],
};

test("Bell notifications and Envelope messages are separate destinations with no auto-clear", () => {
  assert.ok(MEMBER_DESTINATIONS.some((row) => row.key === "messages" && row.hash === "messages"));
  assert.ok(MEMBER_DESTINATIONS.some((row) => row.key === "notices" && row.hash === "notices"));
  assert.equal(readAppRoute("member", { hash: "#notices", search: "" }).tab, "notices");
  assert.equal(readAppRoute("member", { hash: "#messages", search: "" }).tab, "messages");
  assert.ok(findTools("notifications").some((item) => item.key === "notices"));

  const memberChrome = read("src/members-app/page-chrome.js");
  assert.match(memberChrome, /name: "messages"[\s\S]*?selectDashboardTab\("messages"\)/);
  assert.match(memberChrome, /name: "notices"[\s\S]*?selectDashboardTab\("notices"\)/);

  const adminChrome = read("src/admin-app/page-chrome.js");
  assert.match(adminChrome, /NOTICES_HREF = "gvdg-members\.html" \+ appHref\("member", "notices"\)/);
  assert.match(adminChrome, /name: "messages"[\s\S]*?href: MESSAGES_HREF/);
  assert.match(adminChrome, /name: "notices"[\s\S]*?href: NOTICES_HREF/);

  const homeAlert = read("src/members-app/inbox-home-alert.js");
  assert.match(homeAlert, /data-member-messages-alert/);
  assert.match(homeAlert, /selectDashboardTab\("messages"\)/);
  assert.match(homeAlert, /data-member-notices-alert/);
  assert.match(homeAlert, /selectDashboardTab\("notices"\)/);

  const panel = read("src/members-app/messages-panel.js");
  const inboxStart = panel.indexOf("function InboxView");
  const inboxEnd = panel.indexOf("export function MemberMessagesPanel");
  const inboxSource = panel.slice(inboxStart, inboxEnd);
  assert.doesNotMatch(inboxSource, /\/me\/notices/);
  assert.doesNotMatch(inboxSource, /notices\/seen/);

  const noticesStart = panel.indexOf("export function MemberNoticesPanel");
  const noticesSource = panel.slice(noticesStart);
  assert.match(noticesSource, /Mark all read/);
  assert.match(noticesSource, /data-notices-mark-all/);
  assert.match(noticesSource, /body: \{ ids: \[notice\.id\] \}/);
  // Ensure POST /me/notices/seen only occurs inside markAllRead and openNotice, never in useEffect.
  const effectSlice = noticesSource.slice(noticesSource.indexOf("React.useEffect"), noticesSource.indexOf("const unseenCount"));
  assert.doesNotMatch(effectSlice, /notices\/seen/);

  const sample = [
    { id: 1, seen: false },
    { id: 2, seen: false },
    { id: 3, seen: true },
  ];
  assert.deepEqual(markNoticesSeenLocal(sample, [2]).map((r) => r.seen), [false, true, true]);
  assert.deepEqual(markNoticesSeenLocal(sample, null).map((r) => r.seen), [true, true, true]);
  assert.deepEqual(sample.map((r) => r.seen), [false, false, true]);
});

test("computePreRoundReadiness accurately reports not-saved, layout-only, outdated, and ready states", () => {
  assert.equal(computePreRoundReadiness({ pack: null, layout: mappedLayout, mapMeta: null }).state, "not-saved");
  assert.equal(
    computePreRoundReadiness({
      pack: { revision: "rev-1", assets: { schematicHoles: 2 } },
      layout: mappedLayout,
      mapMeta: null,
    }).state,
    "layout-only",
  );
  assert.equal(
    computePreRoundReadiness({
      pack: { revision: "rev-0", assets: { schematicHoles: 2 } },
      layout: mappedLayout,
      mapMeta: { revision: "rev-0", totalTiles: 4, cachedTiles: 4 },
    }).state,
    "outdated",
  );
  const mappedReady = computePreRoundReadiness({
    pack: { revision: "rev-1", assets: { schematicHoles: 2 } },
    layout: mappedLayout,
    mapMeta: { revision: "rev-1", totalTiles: 6, cachedTiles: 6 },
  });
  assert.equal(mappedReady.state, "ready");
  assert.match(mappedReady.detail, /2\/2 hole maps \(6 tiles\)/);

  const unmappedReady = computePreRoundReadiness({
    pack: { revision: "rev-a", assets: { schematicHoles: 0 } },
    layout: unmappedLayout,
    mapMeta: null,
  });
  assert.equal(unmappedReady.state, "ready");
  assert.match(unmappedReady.detail, /1 hole pars/);
});

test("warmPreRoundPack saves layout first, fetches satellite tiles with bounded concurrency, and records metadata", async () => {
  const storage = memoryStorage();
  const store = createCoursePackStore(memoryDriver());
  const urls = collectLayoutSatelliteUrls(mappedLayout);
  assert.ok(urls.length > 0);

  const events = [];
  const fetched = [];
  let inFlight = 0;
  let peakInFlight = 0;
  const wrappedStore = {
    async save(course, layout) {
      events.push("save");
      return store.save(course, layout);
    },
  };
  const progress = [];
  const result = await warmPreRoundPack({
    course: sampleCourse,
    layout: mappedLayout,
    store: wrappedStore,
    storage,
    onProgress: (step) => progress.push(step),
    fetchTile: async (url) => {
      events.push("tile");
      fetched.push(url);
      const isFirst = fetched.length === 1;
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;
      return !isFirst; // simulate 1 failed tile
    },
  });

  assert.equal(events[0], "save");
  assert.equal(result.ok, true);
  assert.equal(result.totalTiles, urls.length);
  assert.equal(result.cachedTiles, urls.length - 1);
  assert.equal(result.failedTiles, 1);
  assert.ok(peakInFlight <= 4);
  assert.equal(progress.length, urls.length);
  assert.equal(progress.at(-1).done, urls.length);

  const savedMeta = readMapPackMeta("42:7", storage);
  assert.equal(savedMeta.totalTiles, urls.length);
  assert.equal(savedMeta.cachedTiles, urls.length - 1);
  assert.equal(savedMeta.revision, "rev-1");
  assert.equal(removeMapPackMeta("42:7", storage), true);
  assert.equal(readMapPackMeta("42:7", storage), null);

  const savedPack = await store.get(42, 7);
  assert.equal(savedPack.ok, true);
  assert.equal(savedPack.pack.assets.satellite, "not-included");

  // SetupPickView receives course and renders PreRoundPackCard.
  const setupFlow = read("src/score-app/setup-flow.js");
  assert.match(setupFlow, /function SetupPickView\(\{ course, layout, defaultConfig, notice, onBack, onCreate \}\)/);
  assert.match(setupFlow, /h\(PreRoundPackCard,/);
});

test("warmPreRoundPack handles offline skip cleanly when no custom fetchTile is supplied", async () => {
  const storage = memoryStorage();
  const store = createCoursePackStore(memoryDriver());
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
  try {
    const result = await warmPreRoundPack({
      course: sampleCourse,
      layout: mappedLayout,
      store,
      storage,
    });
    assert.equal(result.ok, true);
    assert.equal(result.offlineMapsSkipped, true);
    assert.equal(result.cachedTiles, 0);
    assert.ok(result.totalTiles > 0);
  } finally {
    if (originalDescriptor) Object.defineProperty(globalThis, "navigator", originalDescriptor);
  }
});

test("member and scorer mount UndoToastHost and wire undo toasts for reversible actions", () => {
  const memberDialogs = read("src/members-app/member-dialogs.js");
  assert.match(memberDialogs, /import \{ UndoToastHost \} from "\.\.\/shared\/undo-toast\.js"/);
  assert.doesNotMatch(memberDialogs, /if \(!dialog\) return null;/);
  assert.match(memberDialogs, /h\(UndoToastHost/);

  const scoreMain = read("src/score-app/main.js");
  assert.match(scoreMain, /import \{ UndoToastHost \} from "\.\.\/shared\/undo-toast\.js"/);
  assert.match(scoreMain, /h\(UndoToastHost/);

  const practice = read("src/members-app/practice-panels.js");
  assert.match(practice, /showUndoToast\(\{[\s\S]*?message: "Archived " \+ label/);
  assert.match(practice, /showUndoToast\(\{[\s\S]*?message: "Deleted " \+ label[\s\S]*?editRecord\(workspace, "disc", snapshot\)/);
  assert.match(practice, /showUndoToast\(\{[\s\S]*?message: "Deleted " \+ what[\s\S]*?editRecord\(workspace, kind, snapshot\)/);

  const scorecard = read("src/score-app/scorecard-view.js");
  assert.match(scorecard, /showUndoToast\(\{[\s\S]*?message: "Cleared " \+ label/);
  assert.match(scorecard, /dismissUndoToast\(clearUndoRef\.current\.toastId\)/);
  assert.match(scorecard, /showUndoToast\(\{[\s\S]*?message: "Removed lie " \+ droppedNumber[\s\S]*?addThrow\(rows, dropped, 0\)/);
});
