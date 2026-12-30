import { matchPlayStartHole } from "../shared/match-play-order.js";

import { displayMatchStatus } from "../shared/match-status.js";

import { playGroupLabel, playStyleLabel } from "../shared/play-stats.js";

export function playingRoundRating({ holeCount, thru, strokes, ssa, ppt }) {
  const holes = Number(holeCount);
  const played = Number(thru);
  const total = Number(strokes);
  const scratch = Number(ssa);
  const perThrow = Number(ppt);
  if (!holes || played < 1 || !Number.isFinite(total) || !Number.isFinite(scratch) || !Number.isFinite(perThrow)) return null;
  const expected = scratch * (played / holes);
  return Math.round(1000 + (expected - total) * perThrow);
}

export function relClass(delta) {
  return delta < 0 ? "under" : delta > 0 ? "over" : "even";
}

export function relText(delta) {
  return delta === 0 ? "E" : delta > 0 ? "+" + delta : String(delta);
}

export function scorecardChoices(state) {
  return (state.cardmates || []).filter((player) => player && player.canEnterScorecard !== false);
}

export function scorePendingKey(scorerIndex, index, hole, targetId) {
  return scorerIndex + ":" + (targetId ? ("target:" + targetId) : ("index:" + index)) + ":" + hole;
}

export function isDoublesScoring(state) {
  return Boolean(state.roundConfig && state.roundConfig.groupFormat === "doubles");
}

export function isMatchplayScoring(state) {
  return Boolean(state.roundConfig && state.roundConfig.scoringStyle === "matchplay");
}

export function isPuttingScoring(state) {
  return Boolean(state && state.roundConfig && state.roundConfig.scoringStyle === "putting");
}

export function roundFormatLabel(state) {
  const group = isDoublesScoring(state) ? "doubles" : "singles";
  const style = isPuttingScoring(state) ? "putting" : isMatchplayScoring(state) ? "matchplay" : "stroke";
  return playGroupLabel(group) + " · " + playStyleLabel(style);
}

export function nextPuttingScore(current, putts, direction) {
  const max = typeof putts === "number" && putts > 0 ? putts : 5;
  if (direction === "plus") {
    if (current == null) return 1;
    return Math.min(max, current + 1);
  }
  if (current == null) return 0;
  if (current <= 0) return null;
  return current - 1;
}

/** Makes on a putting scorecard. Unscored holes are skipped. Null when nothing is entered. */
export function puttingScorecardMakes(scorecard) {
  const holes = Array.isArray(scorecard) ? scorecard : [];
  let makes = 0;
  let scored = false;
  for (const hole of holes) {
    if (!hole || typeof hole.strokes !== "number") continue;
    scored = true;
    makes += hole.strokes;
  }
  return scored ? makes : null;
}

/** One live-stats chip per putting station: makes/attempts and makes × points. */
export function puttingStationRows(holes, holeGrid) {
  const grid = new Map();
  for (const row of Array.isArray(holeGrid) ? holeGrid : []) {
    if (row && row.hole != null) grid.set(row.hole, row);
  }
  const source = Array.isArray(holes) && holes.length ? holes : (Array.isArray(holeGrid) ? holeGrid : []);
  return source.filter((hole) => hole && hole.hole != null).map((hole) => {
    const card = grid.get(hole.hole) || {};
    const attempts = Number(card.par != null ? card.par : hole.par);
    const rawScore = card.score != null ? card.score : hole.score;
    const made = Number.isInteger(rawScore) ? rawScore : null;
    const weight = Number(hole.points != null ? hole.points : card.points);
    const pointsEach = Number.isInteger(weight) && weight > 0 ? weight : 1;
    const distance = Number(card.distanceFt != null ? card.distanceFt : (hole.distance_ft != null ? hole.distance_ft : hole.distanceFt));
    const distanceFt = Number.isFinite(distance) && distance > 0 ? distance : null;
    return {
      attempts: Number.isFinite(attempts) ? attempts : null,
      distanceFt,
      hole: hole.hole,
      label: distanceFt != null ? distanceFt + " ft" : "St " + hole.hole,
      made,
      pointsEach,
      stationScore: made == null ? null : made * pointsEach,
    };
  });
}

export function nextHoleScore(current, par, direction) {
  const holePar = typeof par === "number" ? par : 3;
  if (direction === "plus") {
    if (current == null) return holePar;
    return Math.min(30, current + 1);
  }
  if (current == null) return Math.max(1, holePar - 1);
  if (current <= 1) return null;
  return current - 1;
}

export function strokeLabel(strokes, par) {
  if (typeof strokes !== "number" || typeof par !== "number") return null;
  const delta = strokes - par;
  if (strokes === 1) return { text: "ace", className: "under", delta, strokes };
  if (delta <= -3) return { text: "albatross", className: "under", delta, strokes };
  if (delta === -2) return { text: "eagle", className: "under", delta, strokes };
  if (delta === -1) return { text: "birdie", className: "under", delta, strokes };
  if (delta === 0) return { text: "par", className: "even", delta, strokes };
  if (delta === 1) return { text: "bogey", className: "over", delta, strokes };
  if (delta === 2) return { text: "double", className: "over", delta, strokes };
  return { text: "+" + delta, className: "over", delta, strokes };
}

export function holeStrokes(player, hole) {
  if (!player || !player.scores) return null;
  const value = player.scores[hole];
  if (typeof value === "number") return value;
  const alt = player.scores[String(hole)];
  return typeof alt === "number" ? alt : null;
}

export function scoreForPlayerIndexes(players, playerIndexes, hole) {
  const list = Array.isArray(players) ? players : [];
  for (const index of playerIndexes || []) {
    const player = list.find((row) => row && row.index === index);
    const strokes = holeStrokes(player, hole);
    if (typeof strokes === "number") return strokes;
  }
  return null;
}

export function ctpNomineeEligible(player, ctp) {
  if (!player || player.ctpEligible === false) return false;
  const division = String((ctp && ctp.division) || "").trim().toLowerCase();
  if (!division) return true;
  return String(player.division || "").trim().toLowerCase() === division;
}

export function scoreTargetForPlayer(state, index) {
  return (state.scoreTargets || []).find((target) =>
    target && Array.isArray(target.playerIndexes) && target.playerIndexes.indexOf(index) >= 0) || null;
}

export function scoreRows(state) {
  const cardmates = state.cardmates || [];
  if (!isDoublesScoring(state)) {
    return cardmates.map((player) => ({
      type: "player",
      index: player.index,
      label: player.name,
      meta: player.division || "",
      playerIndexes: [player.index],
    }));
  }

  const cardIndexes = new Set(cardmates.map((player) => player.index));
  return (state.scoreTargets || []).reduce((rows, target) => {
    if (target && target.type === "pair" && target.playerIndexes.some((index) => cardIndexes.has(index))) {
      rows.push({
        type: "pair",
        targetId: target.id,
        label: target.label,
        meta: (target.members || []).join(" / "),
        playerIndexes: target.playerIndexes || [],
      });
    }
    return rows;
  }, []);
}

export function throwsByScorer(state, scorerIndex) {
  const player = (state.cardmates || []).find((row) => row.index === scorerIndex);
  const byHole = { ...(player && player.throws) };
  for (const entry of state.recoveryItems || []) {
    if (!entry || entry.state === "error") continue;
    const { kind, body } = entry;
    if (kind === "throws" && body && body.scorerIndex === scorerIndex) byHole[body.hole] = body.throws;
  }
  return byHole;
}

export function optimisticScores(items) {
  const scores = new Map();
  for (const entry of items || []) {
    if (!entry || entry.state === "error") continue;
    const { kind, body } = entry;
    if (kind === "score" && body) scores.set(scorePendingKey(body.scorerIndex, body.index, body.hole, body.targetId), body.strokes);
  }
  return scores;
}

export function strokesFor(state, index, hole, scorerIndex) {
  const cardmate = (state.cardmates || []).find((player) => player.index === index);
  if (!cardmate) return null;

  const pending = state.optimisticScores;
  if (pending && scorerIndex != null) {
    const target = scoreTargetForPlayer(state, index);
    const targetKey = target && scorePendingKey(scorerIndex, index, hole, target.id);
    const indexKey = scorePendingKey(scorerIndex, index, hole, null);
    if (targetKey && pending.has(targetKey)) return pending.get(targetKey);
    if (pending.has(indexKey)) return pending.get(indexKey);
  }
  const votes = cardmate.scorecards && cardmate.scorecards[hole];
  if (scorerIndex != null && votes && typeof votes["player:" + scorerIndex] === "number") {
    return votes["player:" + scorerIndex];
  }

  const value = cardmate.scores ? cardmate.scores[hole] : undefined;
  return typeof value === "number" ? value : null;
}

export function strokesForRow(state, row, hole, scorerIndex) {
  const index = row.playerIndexes && row.playerIndexes[0];
  return Number.isInteger(index) ? strokesFor(state, index, hole, scorerIndex) : null;
}

export function playOrderIndexes(holes, startingHole) {
  const list = Array.isArray(holes) ? holes : [];
  if (!list.length) return [];
  const startNum = Number(startingHole);
  let startIdx = 0;
  if (Number.isInteger(startNum) && startNum > 0) {
    const found = list.findIndex((hole) => hole && hole.hole === startNum);
    if (found >= 0) startIdx = found;
  }
  return list.map((_, offset) => (startIdx + offset) % list.length);
}

export function startingHoleForState(state) {
  const mates = Array.isArray(state && state.cardmates) ? state.cardmates : [];
  if (isMatchplayScoring(state)) return matchPlayStartHole((state.holes || []).filter(Boolean), mates.filter(Boolean));
  const me = mates.find((player) => player && player.isMe) || mates[0];
  return me && me.startingHole;
}

export function playOrderPosition(holes, holeIdx, startingHole) {
  const order = playOrderIndexes(holes, startingHole);
  const pos = order.indexOf(holeIdx);
  return { order, pos: pos < 0 ? 0 : pos };
}

export function playOrderStep(holes, holeIdx, startingHole, delta) {
  const { order, pos } = playOrderPosition(holes, holeIdx, startingHole);
  if (!order.length) return 0;
  const next = pos + (delta === "next" || delta === 1 ? 1 : -1);
  if (next < 0 || next >= order.length) return holeIdx;
  return order[next];
}

export function nextPlayHole(holes, holeIdx, startingHole) {
  const nextIdx = playOrderStep(holes, holeIdx, startingHole, "next");
  if (nextIdx === holeIdx) return null;
  const list = Array.isArray(holes) ? holes : [];
  return list[nextIdx] || null;
}

export function activeHoleIndex({ holes, startingHole, isHoleComplete }) {
  const list = Array.isArray(holes) ? holes : [];
  if (!list.length) return 0;
  const order = playOrderIndexes(list, startingHole);
  const complete = typeof isHoleComplete === "function" ? isHoleComplete : () => false;
  for (const idx of order) {
    const hole = list[idx];
    if (!hole || !complete(hole.hole)) return idx;
  }
  return order[order.length - 1];
}

export function cardHoleComplete(state, hole, scorerIndex) {
  const rows = scoreRows(state);
  if (!rows.length) return false;
  return rows.every((row) => typeof strokesForRow(state, row, hole, scorerIndex) === "number");
}

export function fieldActiveHoleIndex({ holes, players }) {
  const list = Array.isArray(holes) ? holes : [];
  if (!list.length) return 0;
  const votes = new Map();
  (Array.isArray(players) ? players : []).forEach((player) => {
    if (!player) return;
    const order = playOrderIndexes(list, player.startingHole);
    const unfinished = order.some((idx) => {
      const hole = list[idx];
      return hole && typeof holeStrokes(player, hole.hole) !== "number";
    });
    if (!unfinished && order.some((idx) => list[idx] && typeof holeStrokes(player, list[idx].hole) === "number")) {
      return;
    }
    const idx = activeHoleIndex({
      holes: list,
      startingHole: player.startingHole,
      isHoleComplete: (hole) => typeof holeStrokes(player, hole) === "number",
    });
    const holeNum = list[idx] && list[idx].hole;
    if (holeNum == null) return;
    votes.set(holeNum, (votes.get(holeNum) || 0) + 1);
  });
  if (!votes.size) return 0;
  let bestHole = null;
  let bestCount = -1;
  votes.forEach((count, holeNum) => {
    if (count > bestCount || (count === bestCount && (bestHole == null || holeNum < bestHole))) {
      bestCount = count;
      bestHole = holeNum;
    }
  });
  const idx = list.findIndex((hole) => hole && hole.hole === bestHole);
  return idx >= 0 ? idx : 0;
}

function teeDisplayName(label) {
  return String(label || "").replace(/\s+\(you\)$/i, "").trim() || "Player";
}

function teeSequenceText(rows) {
  const names = (Array.isArray(rows) ? rows : []).map((row) => teeDisplayName(row.label));
  if (!names.length) return "";
  if (names.length === 1) return names[0];
  return names[0] + " · then " + names.slice(1).join(", ");
}

/** PDGA 802.02: first tee is scorecard order; later tees sort by previous-hole score, lowest first. Ties keep the previous order. */
export function applyTeeOrder(state, rows, holeIdx, scorerIndex) {
  const listed = Array.isArray(rows) ? rows.slice() : [];
  const holes = Array.isArray(state && state.holes) ? state.holes : [];
  const currentIdx = Number.isInteger(holeIdx) ? holeIdx : 0;
  const order = playOrderIndexes(holes, startingHoleForState(state));
  const currentPos = order.indexOf(currentIdx);
  const activePos = currentPos >= 0 ? currentPos : 0;
  let ordered = listed;
  let lastApplied = -1;
  for (let i = 0; i < activePos && i < order.length; i++) {
    const prev = holes[order[i]];
    if (!prev) break;
    const ranked = ordered.map((row, idx) => ({
      idx,
      row,
      score: strokesForRow(state, row, prev.hole, scorerIndex),
    }));
    if (ranked.some((item) => typeof item.score !== "number")) break;
    ordered = ranked.sort((a, b) => a.score - b.score || a.idx - b.idx).map((item) => item.row);
    lastApplied = i;
  }
  const honorsReady = activePos > 0 && lastApplied === activePos - 1;
  const sequence = teeSequenceText(ordered);
  let hint = "";
  if (!listed.length) hint = "";
  else if (activePos <= 0) hint = sequence ? "Tee order: " + sequence : "";
  else if (honorsReady) hint = sequence ? "Honors: " + sequence : "";
  else {
    const waiting = holes[order[activePos - 1]];
    hint = waiting ? "Tee order after hole " + waiting.hole + " scores" : (sequence ? "Tee order: " + sequence : "");
  }
  return { honorsReady, hint, rows: ordered };
}

export function conflictForRow(state, row, hole) {
  if (row.targetId) {
    return (state.conflicts || []).find((conflict) =>
      conflict && conflict.targetId === row.targetId && conflict.hole === hole) || null;
  }
  return (state.conflicts || []).find((conflict) =>
    conflict && conflict.playerIndex === row.index && conflict.hole === hole) || null;
}

export function holeHasConflict(state, hole) {
  return (state.conflicts || []).some((conflict) => conflict && conflict.hole === hole);
}

export function isMatchDormie(state) {
  if (!isMatchplayScoring(state) || !state.snap || !Array.isArray(state.snap.standings)) return false;
  const cardTargetSet = new Set(scoreRows(state).map((row) => row.targetId || ("player:" + row.index)));
  const standings = cardTargetSet.size
    ? state.snap.standings.filter((standing) => standing && cardTargetSet.has(standing.targetId))
    : state.snap.standings;
  return standings.some((standing) => standing && standing.match && standing.match.dormie);
}

export function matchStatusText(state) {
  if (!isMatchplayScoring(state) || !state.snap || !Array.isArray(state.snap.standings)) return "";
  const cardTargetSet = new Set(scoreRows(state).map((row) => row.targetId || ("player:" + row.index)));
  const rows = state.snap.standings.filter((standing) => cardTargetSet.has(standing.targetId));
  const leader = rows.find((standing) => standing.match && (standing.match.outcome === "leading" || standing.match.outcome === "won"));
  const draw = rows.find((standing) => standing.match && standing.match.outcome === "draw");
  const withMatch = leader || draw || rows.find((standing) => standing.match && standing.match.status);
  if (!withMatch || !withMatch.match) return "";
  if (withMatch.match.outcome === "draw") return "Match: AS";
  const team = withMatch.scoringGroup && withMatch.scoringGroup.label;
  const status = displayMatchStatus(withMatch.match);
  return "Match: " + (team && String(team) !== String(withMatch.name) ? team + " " + status : status);
}

export function myScoreRow(state) {
  return scoreRows(state).find((row) => row.playerIndexes.indexOf(state.myIndex) >= 0) || null;
}

export function yourTurnHint(state) {
  const hole = holeMeta(state, state.holeIdx);
  const mine = myScoreRow(state);
  if (!mine) return "";
  const myScore = strokesForRow(state, mine, hole.hole, state.scorerIndex ?? state.myIndex);
  if (myScore != null) return "";
  const others = scoreRows(state).some((row) => {
    if (row === mine) return false;
    return strokesForRow(state, row, hole.hole, state.scorerIndex ?? state.myIndex) != null;
  });
  return others ? "Card is waiting on you — hole " + hole.hole : "";
}

export function holeMeta(state, index) {
  return state.holes[index] || { hole: index + 1, par: 3 };
}
