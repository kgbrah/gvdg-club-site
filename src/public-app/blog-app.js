import React from "react";
import { ArrowLeft, ChevronRight, Disc3, MoveLeft, RefreshCw, Search, Trophy } from "lucide-react";

import { resolveApiBase } from "../shared/api-base.js";
import { formatEventDate } from "../shared/events-model.js";
import { readMemberToken } from "../shared/member-session.js";
import { PdgaCredit, PdgaLink, pdgaPlayerHref } from "../shared/pdga-credit.js";

const h = React.createElement;

const CATEGORY_TABS = [
  { key: "all", label: "All Stories" },
  { key: "tournament", label: "Tournaments" },
  { key: "league_round", label: "Sunday Baggers" },
  { key: "ryder_cup", label: "Ryder Cup" },
  { key: "league_recap", label: "League Recaps" },
  { key: "scouting", label: "Player Scouting" },
];

const CATEGORY_LABELS = {
  tournament: "Tournament",
  league_round: "Sunday Baggers",
  ryder_cup: "Ryder Cup",
  league_recap: "League Recap",
};

function apiBase() {
  return resolveApiBase({ datasetKeys: ["apiBase", "authBase"] });
}

function parseBlogHash() {
  const hash = String(window.location.hash || "").replace(/^#/, "");
  if (hash.startsWith("story/")) {
    return { view: "story", slug: decodeURIComponent(hash.slice("story/".length)) };
  }
  if (hash === "scouting") return { view: "scouting", slug: "" };
  return { view: "feed", slug: "" };
}

function formatToPar(value) {
  if (value == null || !Number.isFinite(Number(value))) return "E";
  const n = Math.round(Number(value));
  return n === 0 ? "E" : n > 0 ? `+${n}` : String(n);
}

function HighlightPills({ highlights }) {
  if (!Array.isArray(highlights) || !highlights.length) return null;
  return h("div", { className: "blog-highlights" }, highlights.map((item, idx) => (
    h("span", { className: "blog-stat-pill", key: `${item.label}-${idx}` }, [
      h("span", { className: "blog-stat-label", key: "l" }, item.label),
      h("strong", { className: "blog-stat-value", key: "v" }, item.value),
    ])
  )));
}

function StoryCard({ post, onOpen }) {
  const catLabel = CATEGORY_LABELS[post.category] || "Club News";
  return h("article", { className: "blog-story-card", "data-blog-post": post.slug }, [
    h("div", { className: "blog-story-meta", key: "meta" }, [
      h("span", { className: `blog-cat-pill cat-${post.category}`, key: "cat" }, catLabel),
      h("time", { className: "blog-story-date", dateTime: post.publishedAt, key: "date" }, formatEventDate(post.publishedAt)),
    ]),
    h("h2", { className: "blog-story-title", key: "title" },
      h("button", { className: "blog-story-title-btn", onClick: () => onOpen(post.slug), type: "button" }, post.headline)),
    h("p", { className: "blog-story-dek", key: "dek" }, post.dek),
    h(HighlightPills, { highlights: post.highlights, key: "pills" }),
    h("div", { className: "blog-story-footer", key: "foot" }, [
      h("button", { className: "blog-read-btn", onClick: () => onOpen(post.slug), type: "button" }, [
        h("span", { key: "t" }, "Read recap"),
        h(ChevronRight, { "aria-hidden": "true", key: "i", size: 16 }),
      ]),
      post.eventId != null
        ? h("a", { className: "blog-archive-link", href: `events.html#event/${encodeURIComponent(post.eventId)}`, key: "ev" }, "Official results")
        : post.leagueId != null
          ? h("a", { className: "blog-archive-link", href: `events.html#league/${encodeURIComponent(post.leagueId)}`, key: "lg" }, "League standings")
          : null,
    ]),
  ]);
}

function ArticleReader({ slug, onBack }) {
  const [state, setState] = React.useState({ status: "loading", post: null });
  React.useEffect(() => {
    let active = true;
    const base = apiBase();
    if (!base || !slug) {
      setState({ status: "error", post: null });
      return undefined;
    }
    setState({ status: "loading", post: null });
    fetch(`${base}/blog/posts/${encodeURIComponent(slug)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("not_found"))))
      .then((data) => { if (active) setState({ status: "ready", post: data?.post || null }); })
      .catch(() => { if (active) setState({ status: "error", post: null }); });
    return () => { active = false; };
  }, [slug]);

  if (state.status === "loading") {
    return h("section", { className: "blog-reader-card", role: "status" }, "Loading story…");
  }
  if (state.status === "error" || !state.post) {
    return h("section", { className: "blog-reader-card" }, [
      h("p", { key: "msg" }, "That story could not be found."),
      h("button", { className: "blog-back-btn", key: "back", onClick: onBack, type: "button" }, [
        h(ArrowLeft, { "aria-hidden": "true", key: "i", size: 16 }),
        "All stories",
      ]),
    ]);
  }
  const post = state.post;
  const paragraphs = Array.isArray(post.paragraphs) && post.paragraphs.length
    ? post.paragraphs
    : String(post.body || "").split(/\n{2,}/).filter(Boolean);
  return h("article", { className: "blog-reader-card", "data-blog-reader": post.slug }, [
    h("button", { className: "blog-back-btn", key: "back", onClick: onBack, type: "button" }, [
      h(ArrowLeft, { "aria-hidden": "true", key: "i", size: 16 }),
      "All stories",
    ]),
    h("div", { className: "blog-story-meta", key: "meta" }, [
      h("span", { className: `blog-cat-pill cat-${post.category}`, key: "cat" }, CATEGORY_LABELS[post.category] || "Club News"),
      h("time", { className: "blog-story-date", dateTime: post.publishedAt, key: "date" }, formatEventDate(post.publishedAt)),
    ]),
    h("h2", { className: "blog-reader-title", key: "title" }, post.headline),
    h("p", { className: "blog-reader-dek", key: "dek" }, post.dek),
    h(HighlightPills, { highlights: post.highlights, key: "pills" }),
    h("div", { className: "blog-reader-body", key: "body" }, paragraphs.map((text, idx) => (
      h("p", { key: idx }, idx === 0 ? [
        h("strong", { className: "blog-dateline", key: "dl" }, `${post.dateline || "GREENVILLE, NC"} — `),
        text,
      ] : text)
    ))),
    h("div", { className: "blog-reader-links", key: "links" }, [
      post.eventId != null
        ? h("a", { className: "back-btn", href: `events.html#event/${encodeURIComponent(post.eventId)}`, key: "ev" }, "View official results")
        : post.leagueId != null
          ? h("a", { className: "back-btn", href: `events.html#league/${encodeURIComponent(post.leagueId)}`, key: "lg" }, "View league standings")
          : null,
    ]),
  ]);
}

function ScoutingReportView({ report, title, onRefresh, refreshing }) {
  if (!report) return null;
  const paragraphs = Array.isArray(report.paragraphs) && report.paragraphs.length
    ? report.paragraphs
    : String(report.writeup || "").split(/\n{2,}/).filter(Boolean);
  return h("article", { className: "blog-scout-card", "data-blog-scout-report": report.memberId }, [
    h("div", { className: "blog-scout-head", key: "head" }, [
      h("div", { key: "copy" }, [
        title ? h("span", { className: "blog-cat-pill cat-league_recap", key: "kicker" }, title) : null,
        h("h3", { className: "blog-scout-title", key: "name" }, report.headline || `${report.memberName} Scouting Report`),
        report.pdgaNo ? h("p", { className: "blog-scout-sub", key: "pdga" }, [
          h(PdgaLink, { href: pdgaPlayerHref(report.pdgaNo), key: "l" }, `PDGA #${report.pdgaNo}`),
        ]) : null,
      ]),
      onRefresh ? h("button", {
        className: "blog-refresh-btn",
        disabled: refreshing,
        key: "refresh",
        onClick: onRefresh,
        type: "button",
      }, [
        h(RefreshCw, { "aria-hidden": "true", key: "i", size: 15 }),
        refreshing ? "Refreshing…" : "Refresh writeup",
      ]) : null,
    ]),
    h(HighlightPills, { highlights: report.metrics, key: "metrics" }),
    h("div", { className: "blog-scout-body", key: "body" }, paragraphs.map((p, i) => h("p", { key: i }, p))),
    Array.isArray(report.recommendations) && report.recommendations.length ? h("div", { className: "blog-scout-recs", key: "recs" }, [
      h("h4", { className: "blog-scout-recs-title", key: "rt" }, "Recommended steps to lower scores"),
      h("ol", { className: "blog-scout-rec-list", key: "rl" }, report.recommendations.map((rec, idx) => (
        h("li", { className: "blog-scout-rec", key: `${rec.title}-${idx}` }, [
          h("div", { className: "blog-scout-rec-head", key: "rh" }, [
            h("strong", { key: "title" }, rec.title),
            rec.metric ? h("span", { className: "blog-scout-metric", key: "m" }, rec.metric) : null,
          ]),
          h("p", { key: "act" }, rec.action),
        ])
      ))),
    ]) : null,
    h(PdgaCredit, { key: "pdga-credit" }),
  ]);
}

function PlayerScoutingTab({ search }) {
  const token = React.useMemo(() => readMemberToken(), []);
  const [mine, setMine] = React.useState({ status: "idle", report: null, error: "" });
  const [directory, setDirectory] = React.useState({ status: "idle", members: [] });
  const [selected, setSelected] = React.useState({ status: "idle", report: null });
  const [spotlights, setSpotlights] = React.useState([]);
  const [refreshing, setRefreshing] = React.useState(false);

  const loadMine = React.useCallback((force = false) => {
    const base = apiBase();
    if (!token || !base) return;
    if (force) setRefreshing(true);
    else setMine((s) => ({ ...s, status: "loading", error: "" }));
    fetch(`${base}/blog/scouting/me${force ? "?refresh=1" : ""}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.status === 429 ? "Rate limit reached — try again later." : "Could not load your scouting report."))))
      .then((data) => setMine({ status: "ready", report: data?.report || null, error: "" }))
      .catch((err) => setMine((s) => ({ status: "error", report: s.report, error: err.message || "Could not load your scouting report." })))
      .finally(() => setRefreshing(false));
  }, [token]);

  React.useEffect(() => {
    const base = apiBase();
    if (!base) return;
    if (token) {
      loadMine(false);
      setDirectory({ status: "loading", members: [] });
      fetch(`${base}/blog/scouting`, { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => (res.ok ? res.json() : { members: [] }))
        .then((data) => setDirectory({ status: "ready", members: Array.isArray(data?.members) ? data.members : [] }))
        .catch(() => setDirectory({ status: "error", members: [] }));
    } else {
      fetch(`${base}/blog/spotlights`)
        .then((res) => (res.ok ? res.json() : { spotlights: [] }))
        .then((data) => setSpotlights(Array.isArray(data?.spotlights) ? data.spotlights : []))
        .catch(() => setSpotlights([]));
    }
  }, [loadMine, token]);

  function openMemberReport(memberId) {
    const base = apiBase();
    if (!token || !base) return;
    setSelected({ status: "loading", report: null });
    fetch(`${base}/blog/scouting/${encodeURIComponent(memberId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("failed"))))
      .then((data) => setSelected({ status: "ready", report: data?.report || null }))
      .catch(() => setSelected({ status: "error", report: null }));
  }

  const term = search.trim().toLowerCase();
  if (!token) {
    return h("section", { className: "blog-scouting-wrap", "data-blog-scouting": "guest" }, [
      h("div", { className: "blog-scout-cta", key: "cta" }, [
        h("h2", { key: "h" }, "Personal PDGA & Club Scouting Reports"),
        h("p", { key: "p" }, "Sign in to read your AI performance breakdown, compare your PDGA and club stats, and get tailored steps to drop strokes."),
        h("a", { className: "back-btn", href: "gvdg-members.html", key: "login" }, "Sign in to unlock scouting"),
      ]),
      spotlights.length ? h("div", { className: "blog-spotlights", key: "spots" }, [
        h("h3", { className: "blog-section-label", key: "st" }, [
          h(Trophy, { "aria-hidden": "true", key: "ico", size: 17 }),
          "Recent Club Event Standouts",
        ]),
        h("div", { className: "blog-spotlight-grid", key: "grid" }, spotlights
          .filter((s) => !term || String(s.name || "").toLowerCase().includes(term))
          .map((player) => h("div", { className: "blog-spotlight-card", key: player.name }, [
            h("strong", { key: "n" }, player.name),
            h("span", { className: "blog-spotlight-meta", key: "m" }, [
              `${player.events} event${player.events === 1 ? "" : "s"}`,
              `${player.wins} win${player.wins === 1 ? "" : "s"}`,
              player.avgToPar != null ? `avg ${formatToPar(player.avgToPar)}` : "",
            ].filter(Boolean).join(" · ")),
          ]))),
      ]) : null,
      h(PdgaCredit, { key: "pdga-credit" }),
    ]);
  }

  const filteredMembers = directory.members.filter((m) => (
    !term || String(m.name || "").toLowerCase().includes(term) || String(m.pdgaNo || "").includes(term)
  ));

  return h("section", { className: "blog-scouting-wrap", "data-blog-scouting": "member" }, [
    mine.status === "loading" ? h("p", { className: "blog-status", key: "ml", role: "status" }, "Building your scouting report…") : null,
    mine.error ? h("p", { className: "blog-status err", key: "me", role: "alert" }, mine.error) : null,
    mine.report ? h(ScoutingReportView, {
      key: "mine",
      onRefresh: () => loadMine(true),
      refreshing,
      report: mine.report,
      title: "Your Scouting Report",
    }) : null,
    selected.status === "loading" ? h("p", { className: "blog-status", key: "sl", role: "status" }, "Loading clubmate scouting report…") : null,
    selected.report ? h(ScoutingReportView, {
      key: "sel",
      report: selected.report,
      title: "Member Spotlight",
    }) : null,
    h("div", { className: "blog-roster-card", key: "roster" }, [
      h("h3", { className: "blog-section-label", key: "rt" }, "Club Roster Scouting Reports"),
      directory.status === "loading" ? h("p", { className: "blog-status", key: "dl", role: "status" }, "Loading roster…") : null,
      filteredMembers.length ? h("div", { className: "blog-roster-grid", key: "grid" }, filteredMembers.map((m) => (
        h("button", {
          className: "blog-roster-btn",
          key: m.memberId,
          onClick: () => openMemberReport(m.memberId),
          type: "button",
        }, [
          h("strong", { key: "n" }, m.name),
          h("span", { className: "blog-roster-meta", key: "m" }, [
            m.pdgaNo ? `PDGA #${m.pdgaNo}` : "",
            `${m.clubEvents} club event${m.clubEvents === 1 ? "" : "s"}`,
            m.clubWins > 0 ? `${m.clubWins} win${m.clubWins === 1 ? "" : "s"}` : "",
          ].filter(Boolean).join(" · ")),
        ])
      ))) : directory.status === "ready" ? h("p", { className: "blog-status", key: "empty" }, "No matching members.") : null,
    ]),
    h(PdgaCredit, { key: "pdga-credit" }),
  ]);
}

export function BlogApp() {
  const [route, setRoute] = React.useState(parseBlogHash);
  const [category, setCategory] = React.useState(() => (parseBlogHash().view === "scouting" ? "scouting" : "all"));
  const [search, setSearch] = React.useState("");
  const [feed, setFeed] = React.useState({ status: "loading", posts: [], counts: {} });

  React.useEffect(() => {
    function onHash() {
      const next = parseBlogHash();
      setRoute(next);
      if (next.view === "scouting") setCategory("scouting");
    }
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  React.useEffect(() => {
    if (category === "scouting" || route.view === "story") return undefined;
    let active = true;
    const base = apiBase();
    if (!base) {
      setFeed({ status: "ready", posts: [], counts: {} });
      return undefined;
    }
    const qs = new URLSearchParams({ limit: "60" });
    if (category !== "all") qs.set("category", category);
    if (search.trim()) qs.set("q", search.trim());
    setFeed((s) => ({ ...s, status: "loading" }));
    fetch(`${base}/blog/posts?${qs.toString()}`)
      .then((res) => (res.ok ? res.json() : { posts: [], counts: {} }))
      .then((data) => {
        if (!active) return;
        setFeed({
          status: "ready",
          posts: Array.isArray(data?.posts) ? data.posts : [],
          counts: data?.counts && typeof data.counts === "object" ? data.counts : {},
        });
      })
      .catch(() => {
        if (active) setFeed({ status: "ready", posts: [], counts: {} });
      });
    return () => { active = false; };
  }, [category, route.view, search]);

  function openStory(slug) {
    window.location.hash = `story/${encodeURIComponent(slug)}`;
  }

  function backToFeed() {
    window.location.hash = "";
    setRoute({ view: "feed", slug: "" });
  }

  function pickTab(nextKey) {
    setCategory(nextKey);
    if (nextKey === "scouting") {
      window.location.hash = "scouting";
    } else if (route.view !== "feed") {
      backToFeed();
    }
  }

  return h(React.Fragment, null, [
    h("section", { className: "page-hero", "data-react-blog": "ready", key: "hero" },
      h("div", { className: "page-hero-content" }, [
        h("h1", { className: "page-title", key: "title" }, "Club Blog"),
        h("p", { className: "page-subtitle", key: "subtitle" },
          "Sports-desk recaps of GVDG tournaments and leagues, plus member scouting reports and coaching steps"),
      ])),
    h("section", { className: "blog-shell", "data-react-blog-content": route.view, key: "content" }, [
      h("div", { className: "blog-toolbar", key: "toolbar" }, [
        h("div", { "aria-label": "Blog categories", className: "blog-tabs", key: "tabs", role: "tablist" }, CATEGORY_TABS.map((tab) => {
          const active = route.view === "scouting" ? tab.key === "scouting" : (route.view === "feed" && category === tab.key);
          const count = tab.key === "all" ? feed.counts.all : feed.counts[tab.key];
          return h("button", {
            "aria-selected": active,
            className: `blog-tab${active ? " active" : ""}`,
            key: tab.key,
            onClick: () => pickTab(tab.key),
            role: "tab",
            type: "button",
          }, count != null && tab.key !== "scouting" ? `${tab.label} (${count})` : tab.label);
        })),
        route.view !== "story" ? h("label", { className: "blog-search-wrap", key: "search" }, [
          h(Search, { "aria-hidden": "true", key: "ico", size: 16 }),
          h("input", {
            "aria-label": "Search club stories",
            className: "blog-search",
            key: "in",
            onChange: (e) => setSearch(e.target.value),
            placeholder: category === "scouting" ? "Search players or PDGA #…" : "Search recaps & players…",
            type: "search",
            value: search,
          }),
        ]) : null,
      ]),
      route.view === "story"
        ? h(ArticleReader, { key: `reader-${route.slug}`, onBack: backToFeed, slug: route.slug })
        : (category === "scouting" || route.view === "scouting")
          ? h(PlayerScoutingTab, { key: "scouting", search })
          : feed.status === "loading" && !feed.posts.length
            ? h("div", { className: "blog-empty-card", key: "loading", role: "status" }, "Loading club stories…")
            : feed.posts.length
              ? h("div", { className: "blog-grid", key: "grid" }, feed.posts.map((post) => (
                h(StoryCard, { key: post.slug, onOpen: openStory, post })
              )))
              : h("div", { className: "blog-empty-card", key: "empty" }, [
                h("div", { className: "disc-icon", key: "icon" }, h(Disc3, { "aria-hidden": "true", size: 28 })),
                h("h2", { className: "blog-empty-title", key: "h" }, search ? "No matching stories" : "Sports-desk recaps are being published"),
                h("p", { className: "blog-empty-copy", key: "p" }, search
                  ? "Try clearing your search or switching categories."
                  : "Browse finalized tournament and league results on the Events page while recaps sync."),
                h("div", { className: "blog-actions", key: "actions" }, [
                  h("a", { className: "back-btn", href: "events.html", key: "events" }, "Browse events"),
                  h("a", { className: "blog-home-link", href: "index.html", key: "back" }, [
                    h(MoveLeft, { "aria-hidden": "true", key: "icon", size: 18, strokeWidth: 2.5 }),
                    h("span", { key: "text" }, "Back to home"),
                  ]),
                ]),
              ]),
    ]),
  ]);
}
