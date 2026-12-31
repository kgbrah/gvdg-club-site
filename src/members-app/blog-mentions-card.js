// Compact Member Home card listing recent Club Blog writeups mentioning the signed-in player.
import React from "react";
import { BookOpen, ChevronRight } from "lucide-react";

import { requestJson } from "./api.js";
import { formatEventDay } from "./format.js";

const h = React.createElement;
const CATEGORY_LABELS = {
  tournament: "Tournament",
  league_round: "Sunday Baggers",
  ryder_cup: "Ryder Cup",
  casual_round: "Casual Round",
  league_recap: "League Recap",
};

export function BlogMentionsCard({ token }) {
  const [posts, setPosts] = React.useState([]);

  React.useEffect(() => {
    if (!token) {
      setPosts([]);
      return undefined;
    }
    const controller = new AbortController();
    requestJson("/blog/mentions?limit=3", { token, signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setPosts(Array.isArray(data?.posts) ? data.posts : []);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [token]);

  if (!token || !posts.length) return null;

  return h("section", {
    className: "player-card blog-mentions-card",
    "data-react-home-blog-mentions": "ready",
    "aria-label": "In the Club Blog",
  }, [
    h("div", { className: "blog-mentions-head", key: "head" }, [
      h("span", { className: "blog-mentions-title-wrap", key: "left" }, [
        h(BookOpen, { "aria-hidden": true, key: "icon", size: 18 }),
        h("h2", { key: "title" }, "In the Club Blog"),
      ]),
      h("a", { className: "blog-mentions-all", href: "gvdg-blog.html", key: "all" }, "All stories"),
    ]),
    h("div", { className: "blog-mentions-list", key: "list" }, posts.map((post) => {
      const meta = [
        CATEGORY_LABELS[post.category] || "Club Recap",
        formatEventDay(post.publishedAt),
        post.visibility === "card" ? "Card only" : "",
      ].filter(Boolean).join(" · ");
      return h("a", {
        className: "dash-event blog-mentions-row",
        href: `gvdg-blog.html#story/${encodeURIComponent(post.slug)}`,
        key: post.slug,
      }, [
        h("div", { className: "dash-event-copy", key: "copy" }, [
          h("div", { className: "dash-event-name", key: "title" }, post.headline),
          meta ? h("div", { className: "dash-event-date", key: "meta" }, meta) : null,
        ]),
        h(ChevronRight, { "aria-hidden": true, className: "blog-mentions-chevron", key: "arrow", size: 18 }),
      ]);
    })),
  ]);
}
