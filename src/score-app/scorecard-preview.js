import React from "react";

import { relClass, relText, strokeLabel } from "./score-view-model.js";
import { ScorecardView } from "./scorecard-view.js";

const h = React.createElement;

function previewHoles() {
  const origin = { lat: 35.55785, lng: -77.360886 };
  const holes = [];
  for (let i = 0; i < 18; i += 1) {
    const hole = i + 1;
    const par = hole % 6 === 0 ? 4 : 3;
    const tee = {
      lat: origin.lat + i * 0.00016,
      lng: origin.lng + (i % 4) * 0.00011,
    };
    const north = par === 4 ? 0.00095 : 0.00074;
    holes.push({
      distance_ft: par === 4 ? 340 : 270,
      hole,
      par,
      target: { lat: tee.lat + north, lng: tee.lng + 0.00018 },
      tee,
    });
  }
  return holes;
}

const PREVIEW_WEATHER = {
  current: {
    condition: "Clear",
    conditionCode: 0,
    temperatureF: 92,
    windDirectionDeg: 292,
    windSpeedMph: 8,
  },
};

export function SoloScorecardPreview() {
  const holes = React.useMemo(previewHoles, []);
  const [holeIdx, setHoleIdx] = React.useState(0);
  const [scores, setScores] = React.useState({});
  const hole = holes[holeIdx] || holes[0];
  const holeGrid = holes.map((row, index) => {
    const score = Object.prototype.hasOwnProperty.call(scores, row.hole) ? scores[row.hole] : null;
    return {
      conflict: false,
      ctp: false,
      current: index === holeIdx,
      done: score != null,
      hole: row.hole,
      index,
      par: row.par,
      relative: score == null ? null : strokeLabel(score, row.par),
      score,
    };
  });
  let thru = 0;
  let total = 0;
  let toPar = 0;
  holeGrid.forEach((row) => {
    if (typeof row.score !== "number") return;
    thru += 1;
    total += row.score;
    toPar += row.score - row.par;
  });
  const currentScore = Object.prototype.hasOwnProperty.call(scores, hole.hole) ? scores[hole.hole] : null;
  const delta = currentScore == null ? null : currentScore - hole.par;
  const rows = [{
    conflictText: "",
    currentScore,
    honors: false,
    key: 0,
    label: "Kevin Gray",
    meta: "",
    relative: delta == null ? null : { className: relClass(delta), text: relText(delta) },
    source: { playerIndexes: [0] },
    teePosition: 1,
  }];

  React.useEffect(() => {
    document.body.classList.add("score-glove");
    return () => document.body.classList.remove("score-glove");
  }, []);

  return h(ScorecardView, {
    atEnd: holeIdx >= holes.length - 1,
    atStart: holeIdx <= 0,
    formatLabel: "Singles · Stroke",
    hole,
    holeGrid,
    holeMeta: "Par " + hole.par + " · " + hole.distance_ft + " ft",
    holes,
    nextHole: holes[holeIdx + 1] || null,
    onJumpHole: setHoleIdx,
    onNext: () => setHoleIdx((index) => Math.min(holes.length - 1, index + 1)),
    onPrevious: () => setHoleIdx((index) => Math.max(0, index - 1)),
    onScore: function (_row, holeNumber, value) {
      setScores((current) => {
        if (value == null) {
          const { [holeNumber]: _removed, ...rest } = current;
          return rest;
        }
        return { ...current, [holeNumber]: value };
      });
    },
    onShare: function () {},
    roundCode: "PREVIEW",
    rows,
    show: false,
    showWeather: true,
    solo: true,
    totals: [
      { label: "Thru", value: thru + "/" + holes.length },
      { label: "Total", value: total ? String(total) : "-" },
      { label: "To par", value: thru ? relText(toPar) : "E" },
    ],
    weather: PREVIEW_WEATHER,
    windFromDeg: PREVIEW_WEATHER.current.windDirectionDeg,
  });
}
