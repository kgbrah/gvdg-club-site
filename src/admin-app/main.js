import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { AdminDialogs } from "./admin-dialogs.js";
import { AdminAuthGate } from "./auth-gate.js";
import { AdminFundraiserForm, AdminLeagueForm, AdminMeetingForm } from "./club-content-forms.js";
import { AdminFundraisersList, AdminLeaguesList, AdminMeetingsList } from "./club-content-lists.js";
import { AdminCourseForm } from "./course-form.js";
import { AdminCoursesList } from "./courses-list.js";
import { AdminEventsList } from "./events-list.js";
import { AdminImportCandidatesList } from "./import-candidates-list.js";
import { AdminImportControls } from "./import-controls.js";
import { AdminMessage } from "./message.js";
import { AdminMorePage } from "./more-page.js";
import { AdminNavigation } from "./navigation.js";
import { AdminOrdersList } from "./orders-list.js";
import { AdminPageChrome } from "./page-chrome.js";
import { AdminPaneVisibility } from "./pane-visibility.js";
import { AdminTodayDashboard } from "./today-dashboard.js";
import { AdminWalletAdjustmentForm } from "./wallet-form.js";
import { AdminWalletRecentList } from "./wallet-recent-list.js";
import { currentAdminActiveTab } from "./admin-shell-state.js";
import { destination } from "../shared/app-navigation.js";
import { startAdminController } from "./admin-controller.js";
import { CrottsWidget } from "../shared/crotts-widget.js";
import { renewMemberSession } from "../shared/member-session.js";
import { resolveApiBase } from "../shared/api-base.js";

// Keep a signed-in member signed in while they use the app (a fresh 30-day session once a day).
void renewMemberSession({ apiBase: resolveApiBase() });

if (import.meta.env.DEV && import.meta.env.VITE_DISABLE_REACT_DEVTOOLS !== "1") {
  void import("react-grab");
  void import("react-scan");
}

const h = React.createElement;

function paneKey(tab) {
  const row = destination("admin", tab);
  return row ? (row.pane || row.key) : String(tab || "");
}

function mountLazyTab(targetPane, mounts, { replayEvents = [], wakeEvents = [] } = {}) {
  const resolved = mounts
    .map((entry) => ({ ...entry, mount: document.getElementById(entry.id) }))
    .filter((entry) => entry.mount);
  if (!resolved.length) return;
  const buffered = new Map();
  const listeners = [];
  let started = false;
  const cleanupListeners = () => {
    window.removeEventListener("gvdg:admin-active-tab", onTab);
    for (const [name, fn] of listeners) window.removeEventListener(name, fn);
    listeners.length = 0;
  };
  const activate = () => {
    if (started) return;
    started = true;
    void Promise.all(resolved.map((entry) => entry.load().then((Component) => ({ ...entry, Component })))).then((loaded) => {
      cleanupListeners();
      for (const entry of loaded) {
        flushSync(() => createRoot(entry.mount).render(h(entry.Component)));
      }
      for (const [name, detail] of buffered.entries()) {
        window.dispatchEvent(new CustomEvent(name, { detail }));
      }
      buffered.clear();
    }).catch(() => { started = false; });
  };
  const onTab = (event) => {
    if (paneKey(event.detail?.tab) === targetPane) activate();
  };
  window.addEventListener("gvdg:admin-active-tab", onTab);
  const wakeSet = new Set(wakeEvents);
  for (const name of new Set([...replayEvents, ...wakeEvents])) {
    const fn = (event) => {
      buffered.delete(name);
      buffered.set(name, event.detail);
      if (wakeSet.has(name)) activate();
    };
    listeners.push([name, fn]);
    window.addEventListener(name, fn);
  }
  if (paneKey(currentAdminActiveTab()) === targetPane) activate();
}

function mountLazyPane(elementId, targetPane, loader) {
  mountLazyTab(targetPane, [{ id: elementId, load: loader }]);
}

const pageChromeMount = document.getElementById("adminReactPageChromeApp");
if (pageChromeMount) {
  flushSync(() => createRoot(pageChromeMount).render(h(AdminPageChrome)));
}

const authGateMount = document.getElementById("adminAuthGateReactApp");
if (authGateMount) {
  flushSync(() => createRoot(authGateMount).render(h(AdminAuthGate)));
}

const paneVisibilityMount = document.getElementById("adminPaneVisibilityReactApp");
if (paneVisibilityMount) {
  flushSync(() => createRoot(paneVisibilityMount).render(h(AdminPaneVisibility)));
}

const navigationMount = document.getElementById("adminNavigationReactApp");
if (navigationMount) {
  flushSync(() => createRoot(navigationMount).render(h(AdminNavigation)));
}

const messageMount = document.getElementById("adminMessageReactApp");
if (messageMount) {
  flushSync(() => createRoot(messageMount).render(h(AdminMessage)));
}

const dialogsMount = document.getElementById("adminDialogsReactApp");
if (dialogsMount) {
  flushSync(() => createRoot(dialogsMount).render(h(AdminDialogs)));
}

const eventsListMount = document.getElementById("adminEventsListReactApp");
if (eventsListMount) {
  flushSync(() => createRoot(eventsListMount).render(h(AdminEventsList)));
}

const todayMount = document.getElementById("adminTodayReactApp");
if (todayMount) {
  flushSync(() => createRoot(todayMount).render(h(AdminTodayDashboard)));
}

const moreMount = document.getElementById("adminMoreReactApp");
if (moreMount) {
  flushSync(() => createRoot(moreMount).render(h(AdminMorePage)));
}

mountLazyTab("create", [
  { id: "adminEventFormReactApp", load: () => import("./event-form.js").then((m) => m.AdminEventForm) },
], {
  replayEvents: [
    "gvdg:admin-courses-list",
    "gvdg:admin-leagues-list",
    "gvdg:admin-event-form-layouts",
    "gvdg:admin-events-list",
    "gvdg:admin-event-save-result",
    "gvdg:admin-event-form-edit",
    "gvdg:admin-event-form-reset",
  ],
  wakeEvents: ["gvdg:admin-event-form-edit"],
});

mountLazyPane("adminDonationsReactApp", "donations", () => import("./donations-panel.js").then((m) => m.AdminDonationsPanel));
mountLazyPane("adminSheetImportReactApp", "sheets", () => import("./sheet-import-panel.js").then((m) => m.AdminSheetImport));

const importControlsMount = document.getElementById("adminImportControlsReactApp");
if (importControlsMount) {
  flushSync(() => createRoot(importControlsMount).render(h(AdminImportControls)));
}

const importCandidatesMount = document.getElementById("adminImportCandidatesReactApp");
if (importCandidatesMount) {
  flushSync(() => createRoot(importCandidatesMount).render(h(AdminImportCandidatesList)));
}

const coursesListMount = document.getElementById("adminCoursesListReactApp");
if (coursesListMount) {
  flushSync(() => createRoot(coursesListMount).render(h(AdminCoursesList)));
}

const courseFormMount = document.getElementById("adminCourseFormReactApp");
if (courseFormMount) {
  flushSync(() => createRoot(courseFormMount).render(h(AdminCourseForm)));
}

mountLazyTab("layouts", [
  { id: "adminLayoutsReactApp", load: () => import("./layouts-manager.js").then((m) => m.AdminLayoutsManager) },
], {
  replayEvents: [
    "gvdg:admin-courses-list",
    "gvdg:admin-course-layouts-state",
    "gvdg:admin-course-layouts-action-result",
  ],
});

mountLazyPane("adminCourseHealthReactApp", "course-health", () => import("./course-health.js").then((m) => m.AdminCourseHealth));

mountLazyTab("scoring", [
  { id: "adminScoringReactApp", load: () => import("./scoring-panel.js").then((m) => m.AdminScoringPanel) },
], {
  replayEvents: [
    "gvdg:admin-scoring-action-result",
    "gvdg:admin-scoring-events-state",
    "gvdg:admin-scoring-state",
  ],
});

mountLazyTab("tee-signs", [
  { id: "adminTeeSignReviewControlsReactApp", load: () => import("./tee-sign-review.js").then((m) => m.AdminTeeSignReviewControls) },
  { id: "adminTeeSignReviewReactApp", load: () => import("./tee-sign-review.js").then((m) => m.AdminTeeSignReviewList) },
], {
  replayEvents: [
    "gvdg:admin-tee-sign-review-action-result",
    "gvdg:admin-tee-sign-review",
  ],
});

const leagueFormMount = document.getElementById("adminLeagueFormReactApp");
if (leagueFormMount) {
  flushSync(() => createRoot(leagueFormMount).render(h(AdminLeagueForm)));
}

mountLazyTab("leagues-mgmt", [
  { id: "adminLeagueNightFormReactApp", load: () => import("./league-night-form.js").then((m) => m.AdminLeagueNightForm) },
], {
  replayEvents: [
    "gvdg:admin-courses-list",
    "gvdg:admin-leagues-list",
    "gvdg:admin-event-form-layouts",
    "gvdg:admin-league-night-result",
  ],
});

const leaguesListMount = document.getElementById("adminLeaguesListReactApp");
if (leaguesListMount) {
  flushSync(() => createRoot(leaguesListMount).render(h(AdminLeaguesList)));
}

mountLazyPane("adminWorkdaysReactApp", "workdays", () => import("./workdays-panel.js").then((m) => m.AdminWorkdaysPanel));
mountLazyPane("adminAnnouncementsReactApp", "announcements", () => import("./announcements-panel.js").then((m) => m.AdminAnnouncementsPanel));
mountLazyPane("adminBagTagsReactApp", "bag-tags", () => import("./bag-tags-panel.js").then((m) => m.AdminBagTagsPanel));

const fundraiserFormMount = document.getElementById("adminFundraiserFormReactApp");
if (fundraiserFormMount) {
  flushSync(() => createRoot(fundraiserFormMount).render(h(AdminFundraiserForm)));
}

const fundraisersListMount = document.getElementById("adminFundraisersListReactApp");
if (fundraisersListMount) {
  flushSync(() => createRoot(fundraisersListMount).render(h(AdminFundraisersList)));
}

const meetingFormMount = document.getElementById("adminMeetingFormReactApp");
if (meetingFormMount) {
  flushSync(() => createRoot(meetingFormMount).render(h(AdminMeetingForm)));
}

const meetingsListMount = document.getElementById("adminMeetingsListReactApp");
if (meetingsListMount) {
  flushSync(() => createRoot(meetingsListMount).render(h(AdminMeetingsList)));
}

mountLazyTab("members", [
  { id: "adminMemberApplicationsReactApp", load: () => import("./members-list.js").then((m) => m.AdminMembershipApplications) },
  { id: "adminMembersListReactApp", load: () => import("./members-list.js").then((m) => m.AdminMembersList) },
  { id: "adminMemberFormReactApp", load: () => import("./member-form.js").then((m) => m.AdminMemberForm) },
  { id: "adminMemberTempPinReactApp", load: () => import("./members-list.js").then((m) => m.AdminMemberTempPin) },
], {
  replayEvents: [
    "gvdg:admin-member-temp-pin",
    "gvdg:admin-membership-action-result",
    "gvdg:admin-membership-applications",
    "gvdg:admin-members-list",
    "gvdg:admin-member-create-result",
  ],
});

mountLazyTab("shop", [
  { id: "adminProductsListReactApp", load: () => import("./products-list.js").then((m) => m.AdminProductsList) },
  { id: "adminProductFormReactApp", load: () => import("./product-form.js").then((m) => m.AdminProductForm) },
  { id: "adminProductInventoryControlsReactApp", load: () => import("./shop-controls.js").then((m) => m.AdminProductInventoryControls) },
], {
  replayEvents: [
    "gvdg:admin-product-save-result",
    "gvdg:admin-products-list",
    "gvdg:admin-product-create-result",
    "gvdg:admin-product-repeat",
    "gvdg:admin-product-read-result",
  ],
  wakeEvents: ["gvdg:admin-product-repeat"],
});

mountLazyTab("orders", [
  { id: "adminOrderControlsReactApp", load: () => import("./shop-controls.js").then((m) => m.AdminOrderControls) },
], {
  replayEvents: ["gvdg:admin-orders-list"],
});

const ordersListMount = document.getElementById("adminOrdersListReactApp");
if (ordersListMount) {
  flushSync(() => createRoot(ordersListMount).render(h(AdminOrdersList)));
}

const walletRecentMount = document.getElementById("adminWalletRecentReactApp");
if (walletRecentMount) {
  flushSync(() => createRoot(walletRecentMount).render(h(AdminWalletRecentList)));
}

mountLazyPane("adminWalletBalancesReactApp", "wallets", () => import("./wallet-balances.js").then((m) => m.AdminWalletBalances));
const walletFormMount = document.getElementById("adminWalletFormReactApp");
if (walletFormMount) {
  flushSync(() => createRoot(walletFormMount).render(h(AdminWalletAdjustmentForm)));
}

mountLazyPane("adminCommunityReactApp", "review-queue", () => import("./community-panel.js").then((m) => m.AdminCommunityPanel));
mountLazyPane("adminMarketplaceReactApp", "marketplace", () => import("./marketplace-panel.js").then((m) => m.AdminMarketplacePanel));
mountLazyPane("adminLostFoundReactApp", "lost-found", () => import("./lost-found-panel.js").then((m) => m.AdminLostFoundPanel));

mountLazyTab("data-archive", [
  { id: "adminDataArchiveDestinationFormReactApp", load: () => import("./data-archive-destination-form.js").then((m) => m.AdminDataArchiveDestinationForm) },
  { id: "adminDataArchiveDestinationsReactApp", load: () => import("./data-archive-destinations-list.js").then((m) => m.AdminDataArchiveDestinationsList) },
  { id: "adminDataArchiveExportControlsReactApp", load: () => import("./data-archive-export-controls.js").then((m) => m.AdminDataArchiveExportControls) },
  { id: "adminDataArchiveExportResultReactApp", load: () => import("./data-archive-destinations-list.js").then((m) => m.AdminDataArchiveExportResult) },
], {
  replayEvents: [
    "gvdg:admin-data-archive-destination-form-edit",
    "gvdg:admin-data-archive-destination-save-result",
    "gvdg:admin-data-archive-export-result",
    "gvdg:admin-data-archive-export-run-result",
  ],
});

mountLazyPane("adminAuditLogReactApp", "data-archive", () => import("./audit-log-panel.js").then((m) => m.AdminAuditLogPanel));

mountLazyTab("registration", [
  { id: "adminRegistrationReactApp", load: () => import("./registration-panel.js").then((m) => m.AdminRegistrationPanel) },
], {
  replayEvents: [
    "gvdg:admin-registration-member-options",
    "gvdg:admin-registration-assign-result",
    "gvdg:admin-registration-ctp-add-result",
    "gvdg:admin-registration-ace-pot",
    "gvdg:admin-registration-ace-pot-action-result",
    "gvdg:admin-registration-controls",
    "gvdg:admin-registration-config-save-result",
    "gvdg:admin-registration-manual-player-add-result",
    "gvdg:admin-registration-members-list",
    "gvdg:admin-registration-roster",
    "gvdg:admin-registration-members-add-result",
    "gvdg:admin-registration-credit-result",
    "gvdg:admin-registration-ctp-credit-result",
    "gvdg:admin-registration-ctps-list",
    "gvdg:admin-registration-credits-list",
    "gvdg:admin-tournament-changed",
  ],
});

const crottsMount = document.getElementById("crottsReactApp");
if (crottsMount) {
  flushSync(() => createRoot(crottsMount).render(h(CrottsWidget)));
}

startAdminController();
