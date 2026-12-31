import React from "react";
import { Bell, BookOpen, HandHeart, Mail, Tag } from "lucide-react";

import { selectDashboardTab } from "./dashboard-shell.js";
import { plural } from "./format.js";
import { useInboxSummary } from "./inbox-summary.js";
import { useSessionToken } from "./session-token.js";

const h = React.createElement;

export function InboxHomeAlert() {
  const token = useSessionToken();
  const inbox = useInboxSummary(token);
  const market = inbox.market > 0 ? h("button", {
    type: "button",
    className: "member-inbox-alert",
    "data-member-market-alert": String(inbox.market),
    onClick: () => selectDashboardTab("marketplace"),
    key: "market",
  }, [
    h(Tag, { size: 20, "aria-hidden": true, key: "icon" }),
    h("span", { className: "member-inbox-alert-copy", key: "copy" }, [
      h("strong", { key: "title" }, "A deal is waiting on you"),
      h("small", { key: "detail" }, `${inbox.market} ${plural(inbox.market, "marketplace item needs", "marketplace items need")} you`),
    ]),
  ]) : null;
  const waiting = inbox.lostFound?.waiting || 0;
  const lostFound = waiting > 0 ? h("button", {
    type: "button",
    className: "member-inbox-alert",
    "data-member-lost-found-alert": String(waiting),
    onClick: () => selectDashboardTab("lost-found"),
    key: "lost-found",
  }, [
    h(HandHeart, { size: 20, "aria-hidden": true, key: "icon" }),
    h("span", { className: "member-inbox-alert-copy", key: "copy" }, [
      h("strong", { key: "title" }, "Lost & Found needs you"),
      h("small", { key: "detail" }, `${waiting} ${plural(waiting, "disc is", "discs are")} waiting on you`),
    ]),
  ]) : null;
  const extras = market || lostFound ? [market, lostFound].filter(Boolean) : null;
  const alerts = extras ? [...extras] : [];
  if (inbox.unread > 0) {
    alerts.push(h("button", {
      type: "button",
      className: "member-inbox-alert",
      "data-member-messages-alert": String(inbox.unread),
      onClick: () => selectDashboardTab("messages"),
      key: "messages",
    }, [
      h(Mail, { size: 20, "aria-hidden": true, key: "icon" }),
      h("span", { className: "member-inbox-alert-copy", key: "copy" }, [
        h("strong", { key: "title" }, "New direct messages"),
        h("small", { key: "detail" }, `${inbox.unread} ${plural(inbox.unread, "unread message", "unread messages")}`),
      ]),
    ]));
  }
  const blogMentions = inbox.blogMentions || 0;
  if (blogMentions > 0) {
    alerts.push(h("button", {
      type: "button",
      className: "member-inbox-alert",
      "data-member-blog-alert": String(blogMentions),
      onClick: () => selectDashboardTab("notices"),
      key: "blog-mentions",
    }, [
      h(BookOpen, { size: 20, "aria-hidden": true, key: "icon" }),
      h("span", { className: "member-inbox-alert-copy", key: "copy" }, [
        h("strong", { key: "title" }, "You're in the Club Blog"),
        h("small", { key: "detail" }, `${blogMentions} ${plural(blogMentions, "new writeup mentions you", "new writeups mention you")}`),
      ]),
    ]));
  }
  const otherUnseen = Math.max(0, inbox.unseen - blogMentions);
  if (otherUnseen > 0) {
    alerts.push(h("button", {
      type: "button",
      className: "member-inbox-alert",
      "data-member-notices-alert": String(otherUnseen),
      onClick: () => selectDashboardTab("notices"),
      key: "notices",
    }, [
      h(Bell, { size: 20, "aria-hidden": true, key: "icon" }),
      h("span", { className: "member-inbox-alert-copy", key: "copy" }, [
        h("strong", { key: "title" }, "Club updates"),
        h("small", { key: "detail" }, `${otherUnseen} ${plural(otherUnseen, "new notification", "new notifications")}`),
      ]),
    ]));
  }
  if (!alerts.length) return null;
  return h(React.Fragment, null, alerts);
}
