import React from "react";

import { conflictForRow, conflictTitle, holeMakePoints, isDoubles, isMatchplay, isPutting, puttingWeighted, rowPoints, rowTotal, scoreForRow, scoreRows, toPar } from "./scoring-model.js";
import { displayMatchStatus } from "../shared/match-status.js";
import { fieldActiveHoleIndex } from "../score-app/score-view-model.js";

const h = React.createElement;

function dispatchRequest(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function ScoreInput({ hole, max = 30, min = 1, readOnly, row, score }) {
  const initial = score == null ? "" : String(score);
  const [focused, setFocused] = React.useState(false);
  const [edited, setEdited] = React.useState(null);
  const value = focused
    ? (edited ? edited.text : initial)
    : (edited && edited.base === initial ? edited.text : initial);

  function commit(nextValue) {
    const trimmed = nextValue.trim();
    if (readOnly || !trimmed || trimmed === initial) return;
    dispatchRequest("gvdg:admin-scoring-score-request", { hole, row, value: trimmed });
  }

  return h("input", {
    "aria-label": row.label + " · Hole " + hole,
    className: "sc-score-input",
    readOnly,
    max: String(max),
    min: String(min),
    onBlur: () => {
      setFocused(false);
      commit(value);
    },
    onChange: (event) => setEdited({ base: initial, text: event.target.value }),
    onFocus: () => {
      setFocused(true);
      setEdited({ base: initial, text: value });
    },
    onKeyDown: (event) => {
      if (event.key === "Enter") {
        event.currentTarget.blur();
      }
    },
    type: "number",
    value,
  });
}

function clampHoleIndex(index, count) {
  if (!count) return 0;
  return Math.max(0, Math.min(index, count - 1));
}

export function AdminScoringScorecard({ snapshot }) {
  const snap = snapshot || {};
  const holes = Array.isArray(snap.holes) ? snap.holes : [];
  const rows = scoreRows(snap);
  const rowHead = [isDoubles(snap) ? "Pair" : "Player", isDoubles(snap) ? "Members" : "Div", "Start"];
  const defaultHoleIndex = holes.length
    ? clampHoleIndex(fieldActiveHoleIndex({
      holes,
      players: Array.isArray(snap.players) ? snap.players : [],
    }), holes.length)
    : 0;
  const [pickedHoleIndex, setPickedHoleIndex] = React.useState(() => (holes.length ? defaultHoleIndex : null));
  const holeIndex = holes.length
    ? clampHoleIndex(pickedHoleIndex == null ? defaultHoleIndex : pickedHoleIndex, holes.length)
    : 0;

  const putting = isPutting(snap);
  const weighted = putting && puttingWeighted(holes);
  const table = h("div", { className: "sc-scorecard-desktop admin-table-scroll", key: "desktop", role: "region", "aria-label": snap.status === "final" ? "Final scorecard table" : "Editable scorecard table", tabIndex: 0 }, h("table", {
    className: "al-holes",
    "data-react-admin-scoring-grid": "ready",
    id: "scGrid",
  }, [
    h("thead", { key: "head" }, h("tr", null, [
      ...rowHead.map((label) => h("th", { key: label }, label)),
      ...holes.map((hole) => h("th", { className: hole.overridden ? "th-temp" : undefined, key: hole.hole }, putting ? `${hole.distance_ft || hole.hole} ft${holeMakePoints(hole) > 1 ? ` · ${hole.points} pts` : ""}` : `H${hole.hole} (${hole.par})${hole.overridden ? " temp" : ""}`)),
      h("th", { key: "total" }, weighted ? "Makes" : "Tot"),
      weighted ? h("th", { key: "points" }, "Pts") : null,
    ])),
    h("tbody", { key: "body" }, rows.map((row) => {
      const key = row.targetId || `player:${row.index}`;
      return h("tr", { "data-row-key": key, key }, [
        h("td", { className: "lb-name", key: "name" }, row.label),
        h("td", { key: "meta" }, row.meta || "N/A"),
        h("td", { key: "start" }, row.start || "N/A"),
        ...holes.map((hole) => {
          const conflict = conflictForRow(snap, row, hole.hole);
          return h("td", { className: conflict ? "sc-conflict" : undefined, key: hole.hole }, [
            h(ScoreInput, { hole: hole.hole, key: "score", max: putting ? hole.par : 30, min: putting ? 0 : 1, readOnly: snap.status === "final", row, score: scoreForRow(snap, row, hole.hole) }),
            conflict ? h("span", {
              "aria-label": conflictTitle(conflict),
              className: "sc-conflict-flag",
              key: "conflict",
              title: conflictTitle(conflict),
            }, "!") : null,
          ]);
        }),
        h("td", { key: "total" }, rowTotal(snap, row) || "N/A"),
        weighted ? h("td", { key: "points" }, rowPoints(snap, row) || "N/A") : null,
      ]);
    })),
  ]));

  const hole = holes[holeIndex];
  const pager = hole ? h("div", {
    className: "sc-hole-pager",
    "data-admin-hole-pager": "ready",
    "data-admin-hole-index": String(holeIndex),
    key: "pager",
  }, [
    h("div", { className: "sc-hole-pager-nav", key: "nav" }, [
      h("button", {
        "aria-label": "Previous hole",
        className: "admin-btn secondary sc-hole-pager-btn",
        disabled: holeIndex === 0,
        key: "prev",
        onClick: () => setPickedHoleIndex(Math.max(0, holeIndex - 1)),
        type: "button",
      }, "Prev"),
      h("div", { "aria-live": "polite", className: "sc-hole-pager-label", key: "label" }, [
        h("strong", { key: "hole" }, putting ? `${hole.distance_ft || hole.hole} ft` : `Hole ${hole.hole}`),
        h("span", { key: "meta" }, putting ? `${hole.par} putts${holeMakePoints(hole) > 1 ? ` · ${hole.points} pts each` : ""} · ${holeIndex + 1} of ${holes.length}` : `Par ${hole.par}${hole.overridden ? " · temp" : ""} · ${holeIndex + 1} of ${holes.length}`),
      ]),
      h("button", {
        "aria-label": "Next hole",
        className: "admin-btn secondary sc-hole-pager-btn",
        disabled: holeIndex >= holes.length - 1,
        key: "next",
        onClick: () => setPickedHoleIndex(Math.min(holes.length - 1, holeIndex + 1)),
        type: "button",
      }, "Next"),
    ]),
    h("div", { className: "sc-hole-pager-list", key: "list" }, rows.map((row) => {
      const key = row.targetId || `player:${row.index}`;
      const conflict = conflictForRow(snap, row, hole.hole);
      const total = rowTotal(snap, row);
      const points = weighted ? rowPoints(snap, row) : 0;
      const meta = [row.meta, total ? (weighted ? `Makes ${total}` : `Tot ${total}`) : null, weighted && points ? `Pts ${points}` : null].filter(Boolean).join(" · ");
      return h("div", {
        className: conflict ? "sc-hole-pager-row sc-conflict" : "sc-hole-pager-row",
        "data-row-key": key,
        key,
      }, [
        h("div", { className: "sc-hole-pager-who", key: "who" }, [
          h("span", { className: "lb-name", key: "name" }, row.label),
          meta ? h("span", { className: "sc-hole-pager-meta", key: "meta" }, meta) : null,
        ]),
        h(ScoreInput, { hole: hole.hole, key: "score", max: putting ? hole.par : 30, min: putting ? 0 : 1, readOnly: snap.status === "final", row, score: scoreForRow(snap, row, hole.hole) }),
        conflict ? h("span", {
          "aria-label": conflictTitle(conflict),
          className: "sc-conflict-flag",
          key: "flag",
          title: conflictTitle(conflict),
        }, "!") : null,
      ]);
    })),
  ]) : null;

  return h(React.Fragment, null, [table, pager]);
}

export function AdminScoringLeaderboard({ snapshot }) {
  const snap = snapshot || {};
  const standings = Array.isArray(snap.standings) ? snap.standings : [];
  const errors = Array.isArray(snap.scoreTargetErrors) ? snap.scoreTargetErrors : [];
  const putting = isPutting(snap);
  const weighted = putting && standings.some((standing) => Array.isArray(standing.scorecard) && standing.scorecard.some((hole) => Number(hole && hole.points) > 1));
  const finalHead = isMatchplay(snap) ? "Match" : putting ? (weighted ? "Points" : "Makes") : "To Par";
  const totalHead = putting && weighted ? "Makes" : "Total";

  return h("div", { className: "al-note", "data-react-admin-scoring-board": standings.length ? "ready" : "empty", id: "scBoard" }, [
    errors.length ? h("div", {
      className: "al-note",
      key: "errors",
      style: { color: "var(--over)", fontWeight: "600", marginBottom: ".5rem" },
    }, `Attention: ${errors.map((error) => error?.message || "A card has an invalid pair").join(" - ")} - the pair can rejoin or the team can withdraw; otherwise admin-force finalize to close the round.`) : null,
    standings.length ? h("div", { className: "admin-table-scroll", key: "table", role: "region", "aria-label": "Leaderboard table", tabIndex: 0 }, h("table", { className: "al-holes" }, [
      h("thead", { key: "head" }, h("tr", null, ["Pos", isDoubles(snap) ? "Pair" : "Player", "Thru", totalHead, finalHead].map((label) => h("th", { key: label }, label)))),
      h("tbody", { key: "body" }, standings.map((standing, index) => {
        const makes = Array.isArray(standing.scorecard)
          ? standing.scorecard.reduce((sum, hole) => sum + (typeof hole?.strokes === "number" ? hole.strokes : 0), 0)
          : standing.total;
        return h("tr", { key: standing.name || index }, [
          h("td", { key: "pos" }, String(index + 1)),
          h("td", { className: "lb-name", key: "name" }, `${standing.name || "Player"}${standing.scoringGroup && standing.scoringGroup.label && standing.scoringGroup.label !== standing.name ? ` · ${standing.scoringGroup.label}` : ""}${Array.isArray(standing.members) && standing.members.length && standing.targetType === "pair" ? ` - ${standing.members.join(" / ")}` : ""}`),
          h("td", { key: "thru" }, standing.thru ? String(standing.thru) : "N/A"),
          h("td", { key: "total" }, standing.thru ? String(putting && weighted ? makes : standing.total) : "N/A"),
          h("td", { key: "final" }, isMatchplay(snap) ? displayMatchStatus(standing.match) : putting ? (standing.thru ? String(standing.total) : "N/A") : standing.thru ? toPar(standing.toPar) : "N/A"),
        ]);
      })),
    ])) : h("div", { key: "empty", role: "status" }, "No scores yet."),
  ]);
}

export function AdminScoringOverride({ canOverride, snapshot }) {
  const holes = Array.isArray(snapshot?.holes) ? snapshot.holes : [];
  const [selectedHole, setSelectedHole] = React.useState("");
  const [par, setPar] = React.useState("");
  const [distance, setDistance] = React.useState("");
  const hole = holes.some((candidate) => String(candidate.hole) === String(selectedHole))
    ? selectedHole
    : (holes[0]?.hole == null ? "" : String(holes[0].hole));

  function request(clear) {
    dispatchRequest("gvdg:admin-scoring-override-request", {
      clear,
      distance,
      hole,
      par,
    });
    if (clear) {
      setPar("");
      setDistance("");
    }
  }

  if (!canOverride) return null;

  return h(React.Fragment, null, [
    h("div", { className: "al-row", id: "scOverride", key: "controls", style: { alignItems: "flex-end", flexWrap: "wrap", marginTop: "0.75rem" } }, [
      h("div", { key: "hole" }, [
        h("label", { htmlFor: "scOvHole", key: "label" }, "Temporary hole override"),
        h("select", { id: "scOvHole", key: "select", onChange: (event) => setSelectedHole(event.target.value), value: hole }, holes.map((candidate) => (
          h("option", { key: candidate.hole, value: String(candidate.hole) }, `Hole ${candidate.hole}${candidate.overridden ? " temp" : ""}`)
        ))),
      ]),
      h("div", { key: "par" }, [
        h("label", { htmlFor: "scOvPar", key: "label" }, "Par"),
        h("input", { id: "scOvPar", key: "input", max: "15", min: "1", onChange: (event) => setPar(event.target.value), placeholder: "-", style: { width: "4rem" }, type: "number", value: par }),
      ]),
      h("div", { key: "dist" }, [
        h("label", { htmlFor: "scOvDist", key: "label" }, "Distance ft"),
        h("input", { id: "scOvDist", key: "input", max: "2000", min: "20", onChange: (event) => setDistance(event.target.value), placeholder: "-", style: { width: "6rem" }, type: "number", value: distance }),
      ]),
      h("button", { className: "admin-btn", id: "scOvApply", key: "apply", onClick: () => request(false), type: "button" }, "Apply"),
      h("button", { className: "admin-btn secondary", id: "scOvClear", key: "clear", onClick: () => request(true), type: "button" }, "Clear"),
    ]),
    h("p", { className: "al-note", key: "note" }, "A temporary override changes par/distance for this live round only. The course layout stays verified and the hole reverts after the round."),
  ]);
}

