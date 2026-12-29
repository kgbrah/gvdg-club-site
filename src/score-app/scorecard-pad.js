import React from "react";
import { createPortal } from "react-dom";

import { KarmaChip } from "../shared/karma.js";
import { useAccessibleDialog } from "../shared/a11y.js";
import { nextHoleScore, nextPuttingScore } from "./score-view-model.js";

const h = React.createElement;

export function ScorecardOwner(props) {
  if (!props.choices || props.choices.length <= 1) return null;
  const compact = Boolean(props.compact);
  return h("div", { className: "scorecard-owner" + (compact ? " compact" : ""), key: "owner" }, [
    compact
      ? null
      : h("label", { htmlFor: "scorecardOwner", key: "label" }, "Scorecard"),
    h(
      "select",
      {
        "aria-label": "Scorecard",
        id: compact ? "scorecardOwnerTools" : "scorecardOwner",
        key: "select",
        value: String(props.scorerIndex),
        onChange: (event) => props.onScorerChange(Number(event.target.value)),
      },
      props.choices.map((choice) =>
        h("option", { key: choice.index, value: String(choice.index) }, choice.name),
      ),
    ),
  ]);
}

function padChoices(par, putting) {
  const holePar = typeof par === "number" ? par : 3;
  if (putting) {
    const max = holePar > 0 ? holePar : 5;
    const numbers = [];
    for (let value = 0; value <= max; value += 1) numbers.push(value);
    return {
      shortcuts: [
        { label: "None", value: 0 },
        { label: "All", value: max },
      ],
      numbers,
    };
  }
  return {
    shortcuts: [
      { label: "Birdie", value: Math.max(1, holePar - 1) },
      { label: "Par", value: holePar },
      { label: "Bogey", value: holePar + 1 },
    ],
    numbers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  };
}

export function ScorePad(props) {
  const dialog = useAccessibleDialog({
    open: true,
    onClose: props.onClose,
    labelledBy: "score-pad-title",
    label: "Enter score",
  });
  const hole = props.hole;
  const row = props.row;
  const choices = padChoices(hole.par, props.putting);
  function pick(value) {
    props.onScore(row.source, hole.hole, value);
    props.onClose();
  }
  const station = hole.distance_ft ? hole.distance_ft + " ft" : "Station " + hole.hole;
  return createPortal(
    h(
      "div",
      {
        className: "overlay",
        "data-a11y-overlay": "true",
        role: "presentation",
        ref: dialog.overlayRef,
      },
      h("div", {
        className: "sheet score-pad-sheet",
        role: "dialog",
        "aria-modal": dialog.isolated ? "true" : undefined,
        "aria-labelledby": "score-pad-title",
        "aria-label": "Enter score",
        tabIndex: -1,
        ref: dialog.panelRef,
      }, [
        h("div", { className: "grab", key: "grab" }),
        h("h2", { className: "section", id: "score-pad-title", key: "title" }, props.putting ? row.label + " · " + station : row.label + " · Hole " + hole.hole),
        h("p", { className: "muted", key: "par" }, props.putting ? hole.par + " putts · count the makes" + (Number(hole.points) > 1 ? " · " + hole.points + " pts each" : "") : "Par " + hole.par),
        h("div", { className: "score-pad-shortcuts", key: "shortcuts" }, choices.shortcuts.map((item) =>
          h("button", {
            className: "btn" + (row.currentScore === item.value ? "" : " secondary"),
            key: item.label,
            type: "button",
            onClick: () => pick(item.value),
          }, item.label + " · " + item.value),
        )),
        h("div", { className: "score-pad-grid", key: "grid" }, choices.numbers.map((value) =>
          h("button", {
            className: "score-pad-key" + (row.currentScore === value ? " current" : ""),
            key: value,
            type: "button",
            onClick: () => pick(value),
          }, String(value)),
        )),
        h("button", {
          className: "btn secondary",
          key: "clear",
          type: "button",
          onClick: () => pick(null),
        }, props.putting ? "Clear station" : "Clear hole"),
        h("button", {
          className: "btn ghost sheet-close",
          key: "close",
          type: "button",
          onClick: props.onClose,
        }, "Back"),
      ]),
    ),
    document.body,
  );
}

const SURNAME_PARTICLES = new Set(["al", "bin", "da", "de", "del", "della", "den", "der", "di", "du", "la", "le", "ter", "van", "von"]);

export function scoreNameParts(label, source) {
  if (source?.type === "pair" || source?.playerIndexes?.length > 1) return null;
  if (typeof label !== "string") return null;
  const words = label.trim().split(/\s+/);
  if (words.length < 2) return null;

  let surname = words.length - 1;
  if (surname > 1 && /^(?:jr|sr|ii|iii|iv|v)\.?$/i.test(words[surname])) surname -= 1;
  while (surname > 1 && SURNAME_PARTICLES.has(words[surname - 1].toLowerCase())) surname -= 1;
  return { given: words.slice(0, surname).join(" "), surname: words.slice(surname).join(" ") };
}

function ScorePlayerName({ row }) {
  const parts = scoreNameParts(row.label, row.source);
  const karma = h(KarmaChip, { karmaKey: row.karmaKey, key: "karma" });
  return h("div", { className: "pname", title: row.label }, parts ? [
    h("span", { className: "score-name-full", key: "full" }, row.label),
    h("span", { className: "score-name-compact", "aria-hidden": "true", key: "compact" }, [
      h("span", { className: "score-name-given", key: "given" }, parts.given),
      h("strong", { className: "score-name-surname", key: "surname" }, parts.surname),
    ]),
    karma,
  ] : [row.label, karma]);
}

function ScoreRow(props) {
  const row = props.row;
  const current = row.currentScore;
  const nextMinus = props.putting ? nextPuttingScore(current, props.hole.par, "minus") : nextHoleScore(current, props.hole.par, "minus");
  const nextPlus = props.putting ? nextPuttingScore(current, props.hole.par, "plus") : nextHoleScore(current, props.hole.par, "plus");
  const classes = ["prow"];
  if (row.conflictText) classes.push("conflict");
  if (row.honors) classes.push("honors");
  const teeLabel = row.honors
    ? `${row.label} has honors, throws first`
    : row.teePosition
      ? `${row.label} throws ${row.teePosition}`
      : null;
  return h("div", { className: classes.join(" "), key: row.key }, [
    row.teePosition
      ? h("div", { "aria-label": teeLabel, className: "tee-pos", key: "tee" }, String(row.teePosition))
      : null,
    h("div", { className: "pinfo", key: "info" }, [
      h(ScorePlayerName, { row, key: "name" }),
      row.meta ? h("div", { className: "pmeta", key: "meta" }, row.meta) : null,
      row.conflictText ? h("div", { className: "pmeta conflict-text", key: "conflict" }, row.conflictText) : null,
      row.conflictValues && row.conflictValues.length
        ? h("div", { className: "conflict-picks", key: "picks" }, row.conflictValues.map((value) =>
          h("button", {
            className: "btn small",
            disabled: Boolean(props.locked),
            key: value,
            type: "button",
            onClick: () => props.onScore(row.source, props.hole.hole, value),
          }, "Use " + value),
        ))
        : null,
    ]),
    h("div", { className: "stepper", key: "stepper" }, [
      h(
        "button",
        {
          "aria-label": nextMinus == null
            ? `Clear ${row.label} on hole ${props.hole.hole}`
            : current == null
              ? `Set ${row.label} on hole ${props.hole.hole} to ${nextMinus}`
              : `Decrease ${row.label} on hole ${props.hole.hole}`,
          className: "minus",
          disabled: Boolean(props.locked),
          type: "button",
          onClick: () => props.onScore(row.source, props.hole.hole, nextMinus, "minus"),
        },
        "-",
      ),
      h("button", {
        "aria-label": `Enter score for ${row.label} on hole ${props.hole.hole}`,
        className: "val",
        disabled: Boolean(props.locked),
        key: "value",
        type: "button",
        onClick: () => props.onOpenPad(row),
      }, [
        h("div", { className: "n", key: "score" }, current == null ? "-" : String(current)),
        row.relative ? h("div", { className: `rel ${row.relative.className}`, key: "relative" }, row.relative.text) : null,
      ]),
      h(
        "button",
        {
          "aria-label": `Increase ${row.label} on hole ${props.hole.hole}`,
          className: "plus",
          disabled: Boolean(props.locked),
          type: "button",
          onClick: () => props.onScore(row.source, props.hole.hole, nextPlus, "plus"),
        },
        "+",
      ),
    ]),
  ]);
}

function TotalsBar(props) {
  if (!props.totals || !props.totals.length) return null;
  return h(
    "div",
    { className: "totbar", key: "totals" },
    props.totals.map((item) =>
      h("div", { key: item.label }, [
        h("div", { className: "k", key: "label" }, item.label),
        h("div", { className: "v", key: "value" }, item.value),
      ]),
    ),
  );
}

export function ScorecardBox(props) {
  const rows = Array.isArray(props.rows) ? props.rows : [];
  return h("div", { className: "score-entry-card", key: "scorecard" }, [
    props.warning ? h("p", { className: "muted auth-error", key: "warning" }, props.warning) : null,
    rows.map((row) => h(ScoreRow, {
      hole: props.hole,
      key: row.key,
      locked: props.finish && props.finish.locked,
      putting: props.putting,
      row,
      onOpenPad: props.onOpenPad,
      onScore: props.onScore,
    })),
    h(TotalsBar, { totals: props.totals }),
  ]);
}

export function HoleGrid(props) {
  const holes = Array.isArray(props.holes) ? props.holes : [];
  const scroller = React.useRef(null);
  const current = holes.find((hole) => hole.current);
  React.useEffect(() => {
    const root = scroller.current;
    if (!root || !current) return;
    const button = root.querySelector(".cur");
    if (button && root.scrollWidth > root.clientWidth) {
      const offset = button.getBoundingClientRect().left - root.getBoundingClientRect().left;
      root.scrollLeft += offset - (root.clientWidth - button.offsetWidth) / 2;
    }
  }, [current && current.hole]);
  if (!holes.length) return null;
  return h("div", { className: "score-holestrip", key: "strip" }, h(
    "div",
    { className: "holegrid", key: "grid", ref: scroller },
    holes.map((hole) => {
      const rel = hole.relative;
      const classes = [
        hole.current ? "cur" : "",
        hole.done ? "done" : "",
        hole.conflict ? "conflict" : "",
        hole.ctp ? "ctp" : "",
        rel ? rel.className : "",
      ].filter(Boolean).join(" ");
      const station = hole.distanceFt ? `${hole.distanceFt} ft` : `Station ${hole.hole}`;
      const label = props.putting
        ? (hole.score != null ? `${station}, ${hole.score} makes` : station)
        : rel
        ? `Hole ${hole.hole}, ${rel.text} ${hole.score}`
        : hole.score != null
          ? `Hole ${hole.hole}, ${hole.score}`
          : `Hole ${hole.hole}`;
      return h(
        "button",
        {
          "aria-current": hole.current ? "true" : undefined,
          "aria-label": label,
          className: classes,
          key: hole.hole,
          type: "button",
          onClick: () => props.onJump && props.onJump(hole.index),
        },
        [
          h("span", { className: "holegrid-num", key: "num" }, props.putting && hole.distanceFt ? String(hole.distanceFt) : String(hole.hole)),
          hole.score != null
            ? h("b", { className: "holegrid-score", key: "score" }, String(hole.score))
            : h("span", { className: "holegrid-empty", key: "empty" }, "·"),
          rel ? h("span", { className: "holegrid-rel", key: "rel" }, rel.text) : null,
        ],
      );
    }),
  ));
}

export function CtpClaim(props) {
  const claim = props.ctpClaim;
  if (!claim || !claim.ctps || !claim.ctps.length) return null;
  const canVote = typeof props.onCtpVote === "function";
  return h("div", { className: "card ctp-claim", key: "ctp-claim" }, claim.ctps.map((ctp) => {
    const nominees = Array.isArray(ctp.nominees) ? ctp.nominees : (claim.nominees || []);
    const status = ctp.agreed
      ? (ctp.nomineeName || "this card") + " is this card's CTP"
      : ctp.missingNames && ctp.missingNames.length
        ? "Waiting on " + ctp.missingNames.join(", ")
        : nominees.length
          ? "Mark who is closest"
          : "No one on this card is in this CTP";
    const leader = ctp.leaderName ? "Live leader: " + ctp.leaderName : "No live CTP yet";
    return h("div", { className: "ctp-claim-block", key: ctp.id || ctp.hole }, [
      h("div", { className: "ctp-claim-title", key: "title" }, "CTP hole " + ctp.hole + (ctp.division ? " · " + ctp.division : "")),
      h("div", { className: "ctp-claim-leader", key: "leader" }, leader),
      h("div", { className: "muted", key: "status" }, status + (ctp.needed ? " (" + ctp.voted + "/" + ctp.needed + ")" : "")),
      canVote && nominees.length
        ? h("div", { className: "ctp-claim-picks", key: "picks" }, nominees.map((nominee) =>
          h("button", {
            className: "btn small" + (ctp.myVote === nominee.index ? " ctp-picked" : " secondary"),
            disabled: ctp.myVote === nominee.index,
            key: nominee.index,
            type: "button",
            onClick: () => props.onCtpVote(ctp, nominee.index),
          }, nominee.label),
        ))
        : null,
    ]);
  }));
}
