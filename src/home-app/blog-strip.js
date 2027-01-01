// Homepage: a "Latest from the Sports Desk" strip from the Club Blog. Lazy-fetches 3 public stories when
// scrolled near, and renders nothing if no public recaps are available.
import React from "react";
import { ChevronRight } from "lucide-react";

import { resolveApiBase } from "../shared/api-base.js";
import { BLOG_CATEGORY_LABELS } from "../shared/blog-share-card.js";
import { formatEventDate } from "../shared/events-model.js";

const h = React.createElement;

function useNearViewport(ref) {
  const [near, setNear] = React.useState(false);
  React.useEffect(() => {
    const node = ref.current;
    if (!node || near) return undefined;
    if (typeof IntersectionObserver !== "function") {
      setNear(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { rootMargin: "600px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, near]);
  return near;
}

export function HomeBlogStrip() {
  const sentinel = React.useRef(null);
  const near = useNearViewport(sentinel);
  const [posts, setPosts] = React.useState(null);

  React.useEffect(() => {
    if (!near) return undefined;
    const base = resolveApiBase();
    if (!base) {
      setPosts([]);
      return undefined;
    }
    const controller = new AbortController();
    fetch(`${base}/blog/posts?limit=3`, { headers: { Accept: "application/json" }, signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        const list = Array.isArray(data?.posts)
          ? data.posts.filter((row) => row && row.slug && row.visibility !== "card").slice(0, 3)
          : [];
        setPosts(list);
      })
      .catch((error) => { if (error?.name !== "AbortError") setPosts([]); });
    return () => controller.abort();
  }, [near]);

  if (!posts) return h("div", { "aria-hidden": "true", className: "blog-strip-sentinel", ref: sentinel });
  if (!posts.length) return null;

  const base = resolveApiBase();
  return h("section", { "aria-labelledby": "latestStoriesTitle", className: "section", "data-home-blog-strip": posts.length, id: "latest-stories" }, [
    h("h2", { className: "section-title visible", id: "latestStoriesTitle", key: "title" }, "Latest from the Sports Desk"),
    h("p", { className: "section-subtitle", key: "subtitle" }, "Recaps of tournaments, Sunday Baggers, Ryder Cup matches, and casual rounds."),
    h("ul", { className: "home-blog-list", key: "list" }, posts.map((post) => {
      const catLabel = BLOG_CATEGORY_LABELS[post.category] || "Club News";
      const href = `gvdg-blog.html#story/${encodeURIComponent(post.slug)}`;
      return h("li", { className: "home-blog-card", "data-home-blog-post": post.slug, key: post.slug }, [
        h("div", { className: "home-blog-meta", key: "meta" }, [
          h("span", { className: "home-blog-cat", key: "cat" }, catLabel),
          post.publishedAt ? h("time", { dateTime: post.publishedAt, key: "date" }, formatEventDate(post.publishedAt)) : null,
        ]),
        h("h3", { className: "home-blog-title", key: "title" }, h("a", { href }, post.headline)),
        post.dek ? h("p", { className: "home-blog-dek", key: "dek" }, post.dek) : null,
      ]);
    })),
    h("div", { className: "home-blog-footer", key: "footer" }, [
      h("a", { className: "view-all-link", href: "gvdg-blog.html", key: "all" }, [
        "Read all stories",
        h(ChevronRight, { "aria-hidden": "true", focusable: "false", key: "icon", size: 15, strokeWidth: 2.4 }),
      ]),
      base ? h("a", { className: "home-blog-rss", href: `${base}/blog/rss.xml`, key: "rss", rel: "noopener noreferrer", target: "_blank" }, "RSS feed") : null,
    ]),
  ]);
}
