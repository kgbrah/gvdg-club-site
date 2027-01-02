import React from "react";

import { HoleMap } from "../shared/hole-map.js";
import { TeeSignSvg } from "../shared/tee-sign-svg.js";
import { caddieTagLabel, holeHasCaddieInfo, sanitizeCaddieTags } from "../shared/caddie-book.js";
import { formatElevationSummary } from "../shared/hole-elevation.js";

const h = React.createElement;

function safeWinnerClass(value) {
  const key = String(value || "").toLowerCase();
  return key === "red" || key === "blue" || key === "tie" ? key : "";
}

export function TeeSignGroup({ holes, layout, courseName, apiBase, first }) {
  const title = holes.length === 1 ? "Hole " + holes[0].hole :
    "Holes " + holes[0].hole + "–" + holes.at(-1).hole;
  const [toggled, setToggled] = React.useState(null);
  const expanded = toggled ?? Boolean(first);
  return h("details", { className: "event-tee-sign-group", open: expanded, onToggle: (event) => setToggled(event.currentTarget.open) }, [
    h("summary", { key: "heading" }, title),
    expanded ? h("div", { className: "tee-signs-grid", key: "grid" }, holes.map((hole) => {
      const winner = safeWinnerClass(hole.winner);
      const className = `ts-hole-card${winner ? ` winner-${winner}` : ""}`;
      const bits = [];
      if (hole.par != null) bits.push(`Par ${hole.par}`);
      if (hole.distance_ft != null) bits.push(`${hole.distance_ft} ft`);
      const elev = formatElevationSummary(hole.elevation_delta_ft, hole.distance_ft);
      if (elev) bits.push(elev.shortText + (elev.playsLikeText ? ` · ${elev.playsLikeText}` : ""));
      const tags = sanitizeCaddieTags(hole.caddie_tags);
      const hasCaddie = holeHasCaddieInfo(hole);
      return h("div", { className, key: String(hole.hole) }, [
        h(HoleMap, { compact: true, hole, key: "map", layoutId: layout && (layout.id || layout.layout_id) }),
        hole.signId != null
          ? h("img", {
            alt: `Tee sign, hole ${hole.hole}`,
            className: "ts-hole-photo", key: "photo", loading: "lazy",
            src: `${apiBase}/tee-signs/${encodeURIComponent(hole.signId)}/image`,
          })
          : h("div", { className: "ts-hole-svg", key: "svg" }, h(TeeSignSvg, {
            courseName, hole: hole.hole,
            layouts: [{
              color: hole.color || hole.tee?.color || null, distance_ft: hole.distance_ft ?? null,
              label: layout?.name || "Layout", par: hole.par ?? null,
            }],
          })),
        h("div", { className: "ts-hole-meta", key: "meta" }, [
          h("span", { className: "ts-hole-num", key: "hole" }, `Hole ${hole.hole}`),
          bits.length ? ` · ${bits.join(" · ")}` : "",
        ]),
        hasCaddie ? h("div", { className: "ts-hole-caddie", key: "caddie" }, [
          tags.length ? h("div", { className: "ts-caddie-tags", key: "tags" }, tags.map((tag) => h("span", {
            className: "ts-caddie-tag" + (tag === "ob" || tag === "mando" || tag === "hazard" ? " is-ob" : ""),
            key: tag,
          }, caddieTagLabel(tag)))) : null,
          hole.caddie_note ? h("p", { className: "ts-caddie-note", key: "note" }, hole.caddie_note) : null,
        ]) : null,
      ]);
    })) : null,
  ]);
}
