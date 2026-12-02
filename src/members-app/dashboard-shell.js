import React from "react";
import { CalendarDays, Home, PlayCircle, TrendingUp, Users } from "lucide-react";

import { destination, MEMBER_PRIMARY } from "../shared/app-navigation.js";
import { currentDashboardTab } from "./dashboard-router.js";
import { useInboxSummary } from "./inbox-summary.js";
import { useSessionToken } from "./session-token.js";

const h = React.createElement;
const ICONS = { overview: Home, play: PlayCircle, events: CalendarDays, season: TrendingUp, more: Users };

export function selectDashboardTab(tab, context = {}) {
  window.dispatchEvent(new CustomEvent("gvdg:select-dashboard-tab", { detail: { tab, ...context } }));
}

export function preloadDashboardTab(tab) {
  if (!tab) return;
  window.dispatchEvent(new CustomEvent("gvdg:preload-dashboard-tab", { detail: { tab } }));
}

export function requestLogout() {
  window.dispatchEvent(new CustomEvent("gvdg:member-logout-requested"));
}

export function MemberDashboardShell() {
  const token = useSessionToken();
  const inbox = useInboxSummary(token);
  const [tab, setTab] = React.useState(currentDashboardTab);
  const heading = React.useRef(null);
  const keyboardNavigation = React.useRef(false);
  const current = destination("member", tab);
  const parent = destination("member", current.group);

  React.useEffect(() => {
    function update(event) {
      if (!event.detail?.tab) return;
      setTab(event.detail.tab);
      if (event.detail.scroll) {
        requestAnimationFrame(() => {
          window.scrollTo(0, 0);
          const title = heading.current;
          if (title) title.dataset.navigationFocus = keyboardNavigation.current ? "keyboard" : "default";
          heading.current?.focus({ preventScroll: true });
        });
      }
    }
    const pointer = () => { keyboardNavigation.current = false; };
    const keyboard = () => { keyboardNavigation.current = true; };
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keyboard, true);
    window.addEventListener("gvdg:dashboard-tab-selected", update);
    window.addEventListener("gvdg:member-dashboard-ready", update);
    setTab(currentDashboardTab());
    return () => {
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", keyboard, true);
      window.removeEventListener("gvdg:dashboard-tab-selected", update);
      window.removeEventListener("gvdg:member-dashboard-ready", update);
    };
  }, []);

  React.useEffect(() => {
    document.body.dataset.memberDashboardTab = tab;
    document.title = current.label + " | GVDG Members";
    return () => {
      if (document.body.dataset.memberDashboardTab === tab) delete document.body.dataset.memberDashboardTab;
    };
  }, [tab, current.label]);

  return h("div", { className: "member-dashboard-shell-chrome", "data-member-dashboard-shell": tab }, [
    h("nav", { className: "player-app-nav", "aria-label": "Member app", key: "nav" }, MEMBER_PRIMARY.map((key) => {
      const item = destination("member", key);
      const active = current.group === key;
      const unread = key === "more" ? inbox.total : 0;
      return h("button", {
        "aria-current": active ? "page" : undefined,
        "aria-label": unread ? item.label + ", " + unread + " unread" : undefined,
        className: "player-app-nav-btn" + (active ? " active" : ""),
        type: "button",
        "data-dtab": key,
        key,
        onPointerEnter: () => preloadDashboardTab(key),
        onFocus: () => preloadDashboardTab(key),
        onClick: () => selectDashboardTab(key),
      }, [
        h(ICONS[key], { size: 22, strokeWidth: 2.2, "aria-hidden": true, key: "icon" }),
        item.label,
        unread ? h("span", { className: "member-nav-badge", "aria-hidden": true, key: "badge" }, unread > 9 ? "9+" : String(unread)) : null,
      ]);
    })),
    h("div", { className: "member-page-heading" + (current.key === "overview" ? " member-home-heading" : ""), key: "heading" }, [
      current.key !== current.group && current.group !== "play"
        ? h("button", { type: "button", className: "member-parent-link", onClick: () => selectDashboardTab(parent.key), key: "parent" }, "‹ " + parent.label)
        : null,
      h("h1", { className: "section-title player-app-title", id: "membersReactDashboardTitle", tabIndex: -1, ref: heading, key: "title" }, current.label),
    ]),
  ]);
}
