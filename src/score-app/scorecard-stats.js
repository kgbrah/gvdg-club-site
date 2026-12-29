import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import { formatPct } from "../shared/play-stats.js";
import { PdgaCredit } from "../shared/pdga-credit.js";
import { puttingStationRows } from "./score-view-model.js";

const h = React.createElement;

function icon(Icon) {
  return h(Icon, {
    key: "icon",
    size: 16,
    strokeWidth: 2.4,
    "aria-hidden": "true",
    focusable: "false",
  });
}

export function HoleStatChips(props) {
  const chips = Array.isArray(props.chips) ? props.chips : [];
  if (!chips.length) return null;
  return h("div", { className: "hole-stat-chips", key: "stats" }, chips.map((chip) =>
    h("span", {
      className: "hole-stat-chip " + (chip.hit ? "hit" : "miss"),
      key: chip.id,
    }, chip.label),
  ));
}

function liveStatSample(mine) {
  if (!mine || !mine.att) return "—";
  return mine.hit + "/" + mine.att;
}

function LiveMixLegend(props) {
  const rows = Array.isArray(props.rows) ? props.rows : [];
  return h("div", {
    className: "live-stats-mix-legend" + (props.dashboard ? " score-outcomes" : ""),
    role: props.dashboard ? "region" : undefined,
    "aria-label": props.dashboard ? "Scoring outcomes" : undefined,
  }, rows.map((row) =>
    h("div", {
      className: "live-stats-mix-item" + (row.tone ? " tone-" + row.tone : ""),
      key: row.id,
    }, [
      h("span", { className: "live-stats-k", key: "k" }, props.dashboard ? row.label : row.short || row.label),
      h("b", { key: "v" }, String(row.mine.hit)),
    ]),
  ));
}

function LiveStatTile(row) {
  return h("div", {
    className: "live-stat-tile" + (row.tone ? " tone-" + row.tone : ""),
    key: row.id,
  }, [
    h("span", { className: "live-stats-k", key: "k" }, row.short || row.label),
    h("b", { key: "v" }, row.mine.att ? formatPct(row.mine.pct) : "—"),
    h("small", { key: "s" }, liveStatSample(row.mine)),
  ]);
}

export function ScoreAdvancedStats(props) {
  const [open, setOpen] = React.useState(false);
  const stats = props.stats;
  if (!stats) return null;
  const rows = Array.isArray(stats.throwStats) ? stats.throwStats : [];
  return h("div", { className: "score-advanced" + (open ? " open" : "") }, [
    h(LiveMixLegend, { key: "outcomes", dashboard: true, rows: stats.mix }),
    h("div", { className: "score-advanced-bar", key: "bar" }, [
      h("span", { key: "label" }, "Advanced stats"),
      h("button", {
        "aria-controls": "score-advanced-stats",
        "aria-expanded": open ? "true" : "false",
        "aria-label": open ? "Minimize advanced stats" : "Expand advanced stats",
        className: "score-advanced-toggle",
        key: "toggle",
        type: "button",
        onClick: () => setOpen((current) => !current),
      }, [
        h("span", { key: "label" }, open ? "Minimize" : "Expand"),
        icon(open ? ChevronUp : ChevronDown),
      ]),
    ]),
    open ? h("div", { className: "live-stats-grid score-advanced-grid", id: "score-advanced-stats", key: "grid" }, rows.map(LiveStatTile)) : null,
  ]);
}

function LiveMixBar(props) {
  const parts = (Array.isArray(props.rows) ? props.rows : []).filter((row) => row && row.mine && row.mine.hit > 0);
  if (!parts.length) {
    return h("div", {
      "aria-hidden": "true",
      className: "live-stats-mix empty",
    });
  }
  const label = parts.map((row) => (row.short || row.label) + " " + row.mine.hit).join(", ");
  return h("div", {
    "aria-label": label,
    className: "live-stats-mix",
    role: "img",
  }, parts.map((row) =>
    h("span", {
      className: "live-stats-mix-seg tone-" + (row.tone || "par"),
      key: row.id,
      style: { flexGrow: Math.max(row.mine.hit, 1) },
      title: (row.short || row.label) + " " + row.mine.hit,
    }),
  ));
}

function PlayingRating(props) {
  if (props.rating == null) return null;
  const delta = props.delta;
  const tone = delta == null ? "" : delta > 0 ? " up" : delta < 0 ? " down" : "";
  const deltaText = delta == null ? null : delta > 0 ? "+" + delta : String(delta);
  return h("div", { className: "live-stats-rating" }, [
    h("span", { className: "live-stats-k", key: "k" }, "Playing"),
    h("b", { key: "v" }, String(props.rating)),
    deltaText != null ? h("span", { className: "live-stats-rating-delta" + tone, key: "d" }, deltaText) : null,
  ]);
}

function LivePuttingStations(props) {
  const stations = Array.isArray(props.stations) ? props.stations : [];
  if (!stations.length) return null;
  return h("div", { className: "live-stats-stations" }, stations.map((station) => {
    const made = station.made == null ? "—" : String(station.made);
    const attempts = station.attempts == null ? "—" : String(station.attempts);
    const score = station.stationScore == null ? "—" : String(station.stationScore) + " pts";
    return h("div", {
      className: "live-stats-mix-item live-stats-station",
      key: station.hole,
      title: station.label + " " + made + "/" + attempts + ", " + score,
    }, [
      h("span", { className: "live-stats-k", key: "k" }, station.label),
      h("b", { key: "v" }, made + "/" + attempts),
      h("small", { key: "s" }, score),
    ]);
  }));
}

export function LiveRoundStats(props) {
  const putting = props.putting === true;
  const stations = putting ? puttingStationRows(props.holes, props.holeGrid) : [];
  const view = props.stats;
  const holeCount = Array.isArray(props.holes) && props.holes.length
    ? props.holes.length
    : (Array.isArray(props.holeGrid) ? props.holeGrid.length : 0);
  const thru = putting
    ? stations.filter((station) => station.made != null).length
    : view.totals.holes;
  const hasThrows = !putting && view.throwStats.some((row) => row.mine && row.mine.att);
  const eligible = view?.totals.shot_eligible_holes;
  const matched = view?.totals.shot_count_matched_holes;
  const recorded = view?.totals.shot_verified_holes;
  const incomplete = view?.totals.shot_incomplete_holes;
  const hint = putting
    ? null
    : eligible > 0 ? [`Recorded shots on ${recorded} of ${eligible} scored holes.`,
      matched > 0 ? `Marked-lie estimates on ${matched}.` : "", incomplete > 0 ? `${incomplete} incomplete.` : ""].filter(Boolean).join(" ")
    : thru
      ? (hasThrows ? null : "Mark lies for fairways, C1, and putting")
      : "Score holes and mark lies — mix, FIR, C1, and putting fill in live.";
  return h("section", {
    "aria-label": "Live round stats",
    "aria-live": "polite",
    className: "live-round-stats",
  }, [
    h("div", { className: "live-round-stats-head", key: "head" },
      h("div", { className: "live-round-stats-copy" }, [
        h("div", { className: "live-round-stats-title", key: "title" }, "Live stats"),
        h("div", { className: "live-round-stats-meta", key: "meta" },
          `${props.formatLabel || "Singles · Stroke"} · Thru ${thru}/${holeCount}`),
      ])),
    putting ? null : h(PlayingRating, { delta: props.playingDelta, key: "rating", rating: props.playingRating }),
    !putting && props.ratingUsesPdga ? h(PdgaCredit, { className: "live-stats-pdga-credit", key: "pdga-credit" }) : null,
    h("div", { className: "live-stats-body", key: "body" }, putting
      ? h(LivePuttingStations, { stations })
      : [
        h("div", { className: "live-stats-mix-wrap", key: "mix" }, [
          h(LiveMixBar, { key: "bar", rows: view.mix }),
          h(LiveMixLegend, { key: "legend", rows: view.mix }),
        ]),
        h("div", { className: "live-stats-grid", key: "grid" }, view.throwStats.map(LiveStatTile)),
        hint ? h("p", { className: "live-stats-hint", key: "hint" }, hint) : null,
      ]),
  ]);
}
