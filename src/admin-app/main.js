import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { AdminDialogs } from "./admin-dialogs.js";
import { AdminAuthGate } from "./auth-gate.js";
import { AdminMessage } from "./message.js";
import { AdminNavigation } from "./navigation.js";
import { AdminPageChrome } from "./page-chrome.js";
import { AdminPaneVisibility } from "./pane-visibility.js";
import { AdminTodayDashboard } from "./today-dashboard.js";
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

mountLazyTab("events", [
  { id: "adminEventsListReactApp", load: () => import("./events-list.js").then((m) => m.AdminEventsList) },
], {
  replayEvents: [
    "gvdg:admin-events-list",
    "gvdg:admin-fundraisers-list",
    "gvdg:admin-meetings-list",
  ],
});

const todayMount = document.getElementById("adminTodayReactApp");
if (todayMount) {
  flushSync(() => createRoot(todayMount).render(h(AdminTodayDashboard)));
}

mountLazyPane("adminMoreReactApp", "more", () => import("./more-page.js").then((m) => m.AdminMorePage));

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
    "gvdg:admin-event-clone-request",
  ],
  wakeEvents: ["gvdg:admin-event-form-edit", "gvdg:admin-event-clone-request"],
});

mountLazyPane("adminDonationsReactApp", "donations", () => import("./donations-panel.js").then((m) => m.AdminDonationsPanel));
mountLazyPane("adminSheetImportReactApp", "sheets", () => import("./sheet-import-panel.js").then((m) => m.AdminSheetImport));

mountLazyTab("import", [
  { id: "adminImportControlsReactApp", load: () => import("./import-controls.js").then((m) => m.AdminImportControls) },
  { id: "adminImportCandidatesReactApp", load: () => import("./import-candidates-list.js").then((m) => m.AdminImportCandidatesList) },
], {
  replayEvents: [
    "gvdg:admin-csv-import-result",
    "gvdg:admin-udisc-events-import-result",
    "gvdg:admin-import-candidates",
    "gvdg:admin-import-candidate-create-result",
    "gvdg:admin-udisc-save-result",
  ],
});

mountLazyTab("courses", [
  { id: "adminCoursesListReactApp", load: () => import("./courses-list.js").then((m) => m.AdminCoursesList) },
  { id: "adminCourseFormReactApp", load: () => import("./course-form.js").then((m) => m.AdminCourseForm) },
], {
  replayEvents: [
    "gvdg:admin-courses-list",
    "gvdg:admin-course-create-result",
    "gvdg:admin-nearby-courses-import-result",
  ],
});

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

mountLazyTab("leagues-mgmt", [
  { id: "adminLeagueFormReactApp", load: () => import("./club-content-forms.js").then((m) => m.AdminLeagueForm) },
  { id: "adminLeagueNightFormReactApp", load: () => import("./league-night-form.js").then((m) => m.AdminLeagueNightForm) },
  { id: "adminLeaguesListReactApp", load: () => import("./club-content-lists.js").then((m) => m.AdminLeaguesList) },
], {
  replayEvents: [
    "gvdg:admin-courses-list",
    "gvdg:admin-leagues-list",
    "gvdg:admin-event-form-layouts",
    "gvdg:admin-league-night-result",
    "gvdg:admin-league-create-result",
  ],
});

mountLazyPane("adminWorkdaysReactApp", "workdays", () => import("./workdays-panel.js").then((m) => m.AdminWorkdaysPanel));
mountLazyPane("adminAnnouncementsReactApp", "announcements", () => import("./announcements-panel.js").then((m) => m.AdminAnnouncementsPanel));
mountLazyPane("adminBagTagsReactApp", "bag-tags", () => import("./bag-tags-panel.js").then((m) => m.AdminBagTagsPanel));

mountLazyTab("fundraisers", [
  { id: "adminFundraiserFormReactApp", load: () => import("./club-content-forms.js").then((m) => m.AdminFundraiserForm) },
  { id: "adminFundraisersListReactApp", load: () => import("./club-content-lists.js").then((m) => m.AdminFundraisersList) },
], {
  replayEvents: [
    "gvdg:admin-fundraisers-list",
    "gvdg:admin-fundraiser-create-result",
  ],
});

mountLazyTab("meetings", [
  { id: "adminMeetingFormReactApp", load: () => import("./club-content-forms.js").then((m) => m.AdminMeetingForm) },
  { id: "adminMeetingsListReactApp", load: () => import("./club-content-lists.js").then((m) => m.AdminMeetingsList) },
], {
  replayEvents: [
    "gvdg:admin-meetings-list",
    "gvdg:admin-meeting-create-result",
  ],
});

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
    "gvdg:admin-members-search-request",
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
  { id: "adminOrdersListReactApp", load: () => import("./orders-list.js").then((m) => m.AdminOrdersList) },
], {
  replayEvents: [
    "gvdg:admin-orders-list",
    "gvdg:admin-order-action-result",
  ],
});

mountLazyTab("wallets", [
  { id: "adminWalletBalancesReactApp", load: () => import("./wallet-balances.js").then((m) => m.AdminWalletBalances) },
  { id: "adminWalletRecentReactApp", load: () => import("./wallet-recent-list.js").then((m) => m.AdminWalletRecentList) },
  { id: "adminWalletFormReactApp", load: () => import("./wallet-form.js").then((m) => m.AdminWalletAdjustmentForm) },
], {
  replayEvents: [
    "gvdg:admin-wallet-roster",
    "gvdg:admin-auth-gate",
    "gvdg:admin-active-tab",
    "gvdg:admin-wallet-adjustment-result",
    "gvdg:admin-wallet-balances-refresh",
    "gvdg:admin-wallet-member",
  ],
  wakeEvents: ["gvdg:admin-wallet-member"],
});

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
