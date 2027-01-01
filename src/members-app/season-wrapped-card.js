import React from "react";
import { Share2 } from "lucide-react";

import { buildSeasonWrapped, seasonWrappedSharePost } from "./season-wrapped-model.js";
import { lazyPanel } from "./lazy-panel.js";

const h = React.createElement;
const EMPTY_ROWS = [];
const ShareCardDialog = lazyPanel(() => import("../shared/share-card-dialog.js"), "ShareCardDialog");

function formatToPar(value) {
  if (value == null || !Number.isFinite(Number(value))) return "";
  const n = Math.round(Number(value));
  return n === 0 ? "E" : n > 0 ? `+${n}` : String(n);
}

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

export function SeasonWrappedCard({ results = EMPTY_ROWS, casual = EMPTY_ROWS, ratings = null, memberName = "", pdgaNo = "" }) {
  const [selectedYear, setSelectedYear] = React.useState(null);
  const [shareOpen, setShareOpen] = React.useState(false);

  const wrapped = React.useMemo(() => (
    buildSeasonWrapped({ results, casual, ratings, memberName, pdgaNo, targetYear: selectedYear })
  ), [casual, memberName, pdgaNo, ratings, results, selectedYear]);

  const sharePost = React.useMemo(() => (
    wrapped ? seasonWrappedSharePost(wrapped) : null
  ), [wrapped]);

  if (!wrapped) return null;

  const tiles = [
    {
      key: "rounds",
      label: "Rounds played",
      value: String(wrapped.totalRounds),
      sub: `${wrapped.eventRounds} event · ${wrapped.casualRounds} casual`,
    },
    wrapped.wins > 0 || wrapped.podiums > 0
      ? {
        key: "podiums",
        label: "Wins & podiums",
        value: `${wrapped.wins} / ${wrapped.podiums}`,
        sub: wrapped.bestFinish != null ? `Best finish ${ordinal(wrapped.bestFinish)}` : "",
      }
      : {
        key: "best-finish",
        label: "Best finish",
        value: wrapped.bestFinish != null ? ordinal(wrapped.bestFinish) : "—",
        sub: wrapped.eventRounds ? "Club events" : "No events logged",
      },
    {
      key: "best-round",
      label: "Best round",
      value: wrapped.bestRound
        ? (formatToPar(wrapped.bestRound.toPar) || (wrapped.bestRound.total != null ? String(wrapped.bestRound.total) : "—"))
        : "—",
      sub: wrapped.bestRound ? wrapped.bestRound.label : "",
    },
    wrapped.peakRating != null
      ? {
        key: "peak-rating",
        label: "Peak club rating",
        value: String(wrapped.peakRating),
        sub: wrapped.ratingDelta != null && wrapped.ratingDelta !== 0
          ? `${wrapped.ratingDelta > 0 ? "+" : ""}${wrapped.ratingDelta} across ${wrapped.ratedRounds} rated`
          : `${wrapped.ratedRounds} rated round${wrapped.ratedRounds === 1 ? "" : "s"}`,
      }
      : {
        key: "home-course",
        label: "Home course",
        value: wrapped.favoriteCourse ? wrapped.favoriteCourse.name : "—",
        sub: wrapped.favoriteCourse ? `${wrapped.favoriteCourse.count} round${wrapped.favoriteCourse.count === 1 ? "" : "s"}` : "",
      },
  ];

  return h("section", {
    "aria-label": `${wrapped.year} Season Wrapped`,
    className: "player-card season-wrapped-card",
    "data-season-wrapped-card": "ready",
  }, [
    h("div", { className: "season-wrapped-head", key: "head" }, [
      h("div", { key: "copy" }, [
        h("p", { className: "season-wrapped-kicker", key: "kicker" }, "YEAR IN REVIEW"),
        h("h2", { className: "dash-subtitle season-wrapped-title", key: "title" }, wrapped.headline),
      ]),
      wrapped.availableYears.length > 1
        ? h("div", { "aria-label": "Choose wrapped year", className: "season-wrapped-years", key: "years", role: "group" }, wrapped.availableYears.slice(0, 4).map((yr) => {
          const active = yr === wrapped.year;
          return h("button", {
            "aria-pressed": active ? "true" : "false",
            className: `season-wrapped-year-pill${active ? " on" : ""}`,
            key: yr,
            onClick: () => setSelectedYear(yr),
            type: "button",
          }, String(yr));
        }))
        : null,
    ]),
    h("div", { className: "season-wrapped-grid", key: "grid" }, tiles.map((tile) => (
      h("div", { className: "season-wrapped-stat", key: tile.key }, [
        h("span", { className: "season-wrapped-stat-label", key: "l" }, tile.label),
        h("strong", { className: "season-wrapped-stat-val", key: "v" }, tile.value),
        tile.sub ? h("span", { className: "season-wrapped-stat-sub", key: "s" }, tile.sub) : null,
      ])
    ))),
    h("div", { className: "season-wrapped-actions", key: "actions" }, [
      h("button", {
        className: "dashboard-action season-wrapped-share-btn",
        "data-season-wrapped-share": "true",
        key: "share",
        onClick: () => setShareOpen(true),
        type: "button",
      }, [
        h(Share2, { "aria-hidden": "true", key: "ico", size: 16 }),
        `Share ${wrapped.year} Wrapped`,
      ]),
    ]),
    shareOpen && sharePost ? h(React.Suspense, { fallback: null, key: "dialog" }, h(ShareCardDialog, {
      dialogTitle: `Share ${wrapped.year} Season Wrapped`,
      imageAltPrefix: "Season Wrapped share card for",
      onClose: () => setShareOpen(false),
      open: shareOpen,
      post: sharePost,
    })) : null,
  ]);
}
