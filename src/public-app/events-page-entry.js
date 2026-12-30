import React from "react";
import { createRoot } from "react-dom/client";

import { EventsPreviousResultsApp } from "./events-previous-results-app.js";
import { EventsFundraisersApp, EventsMeetingsApp } from "./events-club-content-app.js";
import { EventsClubFeedApp, EventsLiveNowApp, EventsScheduleFeedApp, EventsUpcomingApp } from "./events-hub-app.js";
import { installEventsHubController } from "./events-hub-data.js";
import { EventsLastUpdatedApp } from "./events-last-updated-app.js";
import { EventsBagTagsApp } from "./events-bag-tags-app.js";
import { EventsLeaguesApp } from "./events-leagues-app.js";
import { EventsRegistrationApp } from "./events-registration-app.js";
import { currentEventsRoute, EVENTS_ROUTE_REQUEST_EVENT } from "./events-state.js";
import { EventsStatusApp } from "./events-status-app.js";
import { EventsViewController, installEventsRouteController } from "./events-view-controller.js";

const h = React.createElement;

function mountLazyRouteApp(mountEl, matchesRoute, loadComponent) {
  if (!mountEl) return;
  let mounted = false;
  let loading = null;
  let listenerActive = false;

  const stopListening = () => {
    if (!listenerActive) return;
    listenerActive = false;
    window.removeEventListener(EVENTS_ROUTE_REQUEST_EVENT, onRoute);
  };

  const ensure = () => {
    if (mounted || loading) return;
    loading = loadComponent()
      .then((Component) => {
        if (!mounted && typeof Component === "function") {
          mounted = true;
          stopListening();
          createRoot(mountEl).render(h(Component));
        }
      })
      .catch(() => {
        loading = null;
      });
  };

  const onRoute = (event) => {
    const route = event?.detail?.route ?? currentEventsRoute();
    if (matchesRoute(route)) ensure();
  };

  if (matchesRoute(currentEventsRoute())) {
    ensure();
  } else {
    listenerActive = true;
    window.addEventListener(EVENTS_ROUTE_REQUEST_EVENT, onRoute);
  }
}

export function mountEventsPage() {
  const eventsStatusMount = document.getElementById("status");
  const eventsLiveNowMount = document.getElementById("liveNowSection");
  const eventsScheduleFeedMount = document.getElementById("calendarEvents");
  const eventsUpcomingMount = document.getElementById("hub");
  const eventsClubFeedMount = document.getElementById("clubEventsSection");
  const eventsRegistrationMount = document.getElementById("registerSection");
  const eventsPreviousResultsMount = document.getElementById("previousResultsSection");
  const eventsLeaguesMount = document.getElementById("leaguesSection");
  const eventsBagTagsMount = document.getElementById("bagTagsSection");
  const eventsLeagueDetailMount = document.getElementById("leagueDetailSection");
  const eventsEventDetailMount = document.getElementById("detail");
  const eventsFundraisersMount = document.getElementById("fundraisersSection");
  const eventsMeetingsMount = document.getElementById("meetingsSection");
  const eventsLastUpdatedMount = document.getElementById("eventsLastUpdatedReactApp");
  const eventsViewControllerMount = document.getElementById("eventsViewControllerReactApp");

  if (eventsViewControllerMount) {
    installEventsHubController();
    installEventsRouteController();
    createRoot(eventsViewControllerMount).render(h(EventsViewController));
  }
  if (eventsStatusMount) createRoot(eventsStatusMount).render(h(EventsStatusApp));
  if (eventsLiveNowMount) createRoot(eventsLiveNowMount).render(h(EventsLiveNowApp));
  if (eventsScheduleFeedMount) createRoot(eventsScheduleFeedMount).render(h(EventsScheduleFeedApp));
  if (eventsUpcomingMount) createRoot(eventsUpcomingMount).render(h(EventsUpcomingApp));
  if (eventsClubFeedMount) createRoot(eventsClubFeedMount).render(h(EventsClubFeedApp));
  if (eventsRegistrationMount) createRoot(eventsRegistrationMount).render(h(EventsRegistrationApp));
  if (eventsPreviousResultsMount) createRoot(eventsPreviousResultsMount).render(h(EventsPreviousResultsApp));
  if (eventsLeaguesMount) createRoot(eventsLeaguesMount).render(h(EventsLeaguesApp));
  if (eventsBagTagsMount) createRoot(eventsBagTagsMount).render(h(EventsBagTagsApp));
  mountLazyRouteApp(
    eventsLeagueDetailMount,
    (route) => route?.view === "league",
    () => import("./events-league-detail-app.js").then((mod) => mod.EventsLeagueDetailApp),
  );
  mountLazyRouteApp(
    eventsEventDetailMount,
    (route) => route?.view === "event" || route?.view === "manage",
    () => import("./events-detail-app.js").then((mod) => mod.EventsEventDetailApp),
  );
  if (eventsFundraisersMount) createRoot(eventsFundraisersMount).render(h(EventsFundraisersApp));
  if (eventsMeetingsMount) createRoot(eventsMeetingsMount).render(h(EventsMeetingsApp));
  if (eventsLastUpdatedMount) createRoot(eventsLastUpdatedMount).render(h(EventsLastUpdatedApp));
}
