import React from "react";

import { recommendBagDiscs, relativeWindForShot } from "../shared/bag-caddie.js";
import { formatElevationSummary } from "../shared/hole-elevation.js";

const h = React.createElement;

export function BagCaddiePanel({
  bagDiscs,
  bagThrowGroups,
  gpsFix,
  hole,
  onBack,
  onQuickLogDisc,
  remainingFt,
  weather,
}) {
  const distanceFt = remainingFt != null && remainingFt > 0
    ? remainingFt
    : (Number(hole?.distance_ft) > 0 ? Number(hole.distance_ft) : null);
  const fromPoint = gpsFix && Number.isFinite(gpsFix.lat) ? gpsFix : hole?.tee;
  const toPoint = hole?.target;
  const wind = React.useMemo(() => relativeWindForShot({
    from: fromPoint,
    to: toPoint,
    windFromDeg: weather?.current?.windDirectionDeg,
    windSpeedMph: weather?.current?.windSpeedMph,
  }), [fromPoint, toPoint, weather?.current?.windDirectionDeg, weather?.current?.windSpeedMph]);

  const elev = formatElevationSummary(hole?.elevation_delta_ft, distanceFt);
  const rec = React.useMemo(() => recommendBagDiscs({
    discs: bagDiscs,
    throwGroups: bagThrowGroups,
    distanceFt,
    elevationDeltaFt: hole?.elevation_delta_ft ?? null,
    wind,
    limit: 3,
  }), [bagDiscs, bagThrowGroups, distanceFt, hole?.elevation_delta_ft, wind]);

  const activeCount = (Array.isArray(bagDiscs) ? bagDiscs : []).filter((d) => {
    const r = d?.record || d;
    return r && r.inBag !== false && r.archived !== true && r.model;
  }).length;

  const contextParts = [];
  if (distanceFt != null) contextParts.push(`${distanceFt} ft to basket`);
  if (elev) contextParts.push(`${elev.shortText}${elev.playsLikeText ? ` (${elev.playsLikeText})` : ""}`);
  if (wind && wind.label) contextParts.push(wind.label);

  return h("div", { className: "bag-caddie-panel", "data-bag-caddie": "" }, [
    contextParts.length ? h("p", { className: "bag-caddie-context", key: "ctx" }, contextParts.join(" · ")) : null,
    rec.effectiveFt != null && distanceFt != null && Math.abs(rec.effectiveFt - distanceFt) >= 5
      ? h("p", { className: "muted bag-caddie-eff", key: "eff" }, `Effective throw distance: ~${rec.effectiveFt} ft`)
      : null,
    activeCount === 0
      ? h("div", { className: "bag-caddie-empty", key: "empty" }, [
        h("p", { key: "p" }, "Add discs in My Bag to get distance + wind disc picks during your round."),
        h("a", { className: "btn secondary", href: "gvdg-members.html#bag", key: "link" }, "Open My Bag"),
      ])
      : h("div", { className: "bag-caddie-list", key: "list" }, rec.picks.map((pick, index) => (
        h("article", { className: "bag-caddie-pick" + (index === 0 ? " is-top" : ""), key: pick.id || pick.label }, [
          h("div", { className: "bag-caddie-pick-head", key: "head" }, [
            h("strong", { key: "name" }, pick.label),
            h("span", { className: "bag-caddie-flight", key: "flight" }, pick.flight),
          ]),
          h("p", { className: "bag-caddie-reason", key: "reason" }, [
            pick.brand ? `${pick.brand} · ` : "",
            pick.reason,
          ]),
          typeof onQuickLogDisc === "function" ? h("button", {
            className: "btn secondary small",
            key: "log",
            onClick: () => onQuickLogDisc(pick),
            type: "button",
          }, "Log throw") : null,
        ])
      ))),
    h("button", { className: "btn secondary", key: "back", onClick: onBack, type: "button" }, "Back to round tools"),
  ]);
}
