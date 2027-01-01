import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { calendarFeedUrls } from "../src/shared/calendar-subscribe-button.js";

test("calendarFeedUrls builds https, webcal, and Google subscribe URLs safely", () => {
  const urls = calendarFeedUrls("https://auth.gvdgclub.com/");
  assert.deepEqual(urls, {
    httpsUrl: "https://auth.gvdgclub.com/events/calendar.ics",
    webcalUrl: "webcal://auth.gvdgclub.com/events/calendar.ics",
    googleSubscribeUrl: "https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2Fauth.gvdgclub.com%2Fevents%2Fcalendar.ics",
  });
  assert.equal(calendarFeedUrls(""), null);
  assert.equal(calendarFeedUrls("javascript:alert(1)"), null);
});

test("calendar subscribe CSS stays token-only without hardcoded hex colors", () => {
  const css = readFileSync(new URL("../public-polish.css", import.meta.url), "utf8");
  const idx = css.indexOf("/* Subscribable club calendar");
  assert.ok(idx > 0);
  const section = css.slice(idx);
  assert.equal(/#[0-9a-f]{3,8}/i.test(section), false);
});
