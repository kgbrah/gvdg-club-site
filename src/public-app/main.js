import React from "react";
import { createRoot } from "react-dom/client";

import { PublicPageChrome } from "./page-chrome.js";
import { CrottsWidget } from "../shared/crotts-widget.js";
import { installOutsideLinkHandoff } from "../shared/outside-link.js";
import { renewMemberSession } from "../shared/member-session.js";
import { resolveApiBase } from "../shared/api-base.js";

// Keep a signed-in member signed in while they use the app (a fresh 30-day session once a day).
void renewMemberSession({ apiBase: resolveApiBase({ datasetKeys: ["authBase"] }) });

// Sign-up links (PDGA join/renew, event registration, Disc Golf Scene, PayPal) leave the installed app and in-app
// browsers (Facebook, Instagram…) for the phone's own browser, where people are already signed in.
// Does nothing in a normal browser tab.
installOutsideLinkHandoff();

if (import.meta.env.DEV && import.meta.env.VITE_DISABLE_REACT_DEVTOOLS !== "1") {
  import("react-scan").then(({ scan }) => scan({ enabled: true })).catch(() => {});
}

const h = React.createElement;
const pageChromeMount = document.getElementById("publicReactPageChrome");
const blogMount = document.getElementById("blogReactApp");
const proShopMount = document.getElementById("proShopReactApp");
const ryderCupMount = document.getElementById("ryderCupReactApp");
const eventsStatusMount = document.getElementById("status");
const eventsHasMount = Boolean(
  document.getElementById("eventsViewControllerReactApp")
  || eventsStatusMount
  || document.getElementById("liveNowSection")
  || document.getElementById("calendarEvents")
  || document.getElementById("hub")
  || document.getElementById("clubEventsSection")
  || document.getElementById("registerSection")
  || document.getElementById("previousResultsSection")
  || document.getElementById("leaguesSection")
  || document.getElementById("bagTagsSection")
  || document.getElementById("leagueDetailSection")
  || document.getElementById("detail")
  || document.getElementById("fundraisersSection")
  || document.getElementById("meetingsSection")
  || document.getElementById("eventsLastUpdatedReactApp"),
);
const lostFoundMount = document.getElementById("lostFoundReactApp");
const crottsMount = document.getElementById("crottsReactApp");

if (pageChromeMount) {
  createRoot(pageChromeMount).render(h(PublicPageChrome));
}

if (ryderCupMount) {
  import("./ryder-cup-app.js").then(({ RyderCupApp }) => {
    createRoot(ryderCupMount).render(h(RyderCupApp));
  }).catch(() => {
    ryderCupMount.textContent = "Ryder Cup standings didn't load. Check your connection and reload the page.";
  });
}

if (blogMount) {
  import("./blog-app.js").then(({ BlogApp }) => {
    createRoot(blogMount).render(h(BlogApp));
  }).catch(() => {
    blogMount.textContent = "The blog page didn't load. Check your connection and reload the page.";
  });
}

if (eventsHasMount) {
  import("./events-page-entry.js").then(({ mountEventsPage }) => {
    mountEventsPage();
  }).catch(() => {
    if (eventsStatusMount) {
      eventsStatusMount.textContent = "Events didn't load. Check your connection and reload the page.";
    }
  });
}

// A guest's sign-in link from one of our emails: signs them in here, no second code (the pages refresh on sign-in).
if (proShopMount || lostFoundMount) {
  import("./market-api.js").then(({ consumeGuestLink }) => consumeGuestLink()).catch(() => {});
}

if (proShopMount) {
  import("./pro-shop-app.js").then(({ ProShopApp }) => {
    createRoot(proShopMount).render(h(ProShopApp));
  }).catch(() => {
    proShopMount.textContent = "The pro shop didn't load. Check your connection and reload the page.";
  });
}

// Lost & Found is its own chunk: no other public page downloads it.
if (lostFoundMount) {
  import("./lf-app.js").then(({ LostFoundApp }) => {
    createRoot(lostFoundMount).render(h(LostFoundApp));
  }).catch(() => {
    lostFoundMount.textContent = "Lost & Found didn't load. Check your connection and reload the page.";
  });
}

if (crottsMount) {
  createRoot(crottsMount).render(h(CrottsWidget));
}
