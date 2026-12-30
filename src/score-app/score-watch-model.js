import { displayMatchStatus } from "../shared/match-status.js";

import { remainingFt } from "../shared/hole-map-model.js";

import { scoreForPlayerIndexes, strokeLabel } from "./score-core-model.js";

function targetName(target) {
  if (!target) return "Side";
  if (target.label) return target.label;
  const members = Array.isArray(target.members) ? target.members.filter(Boolean) : [];
  return members.length ? members.join(" / ") : "Side";
}

function targetForPlayerIndex(scoreTargets, index) {
  return (Array.isArray(scoreTargets) ? scoreTargets : []).find((target) =>
    target && Array.isArray(target.playerIndexes) && target.playerIndexes.indexOf(index) >= 0) || null;
}

function cardIdForTarget(target, players) {
  const list = Array.isArray(players) ? players : [];
  for (const index of target && target.playerIndexes ? target.playerIndexes : []) {
    const player = list.find((row) => row && row.index === index);
    if (player) return player.cardId == null ? "card:null" : player.cardId;
  }
  return target && target.id ? "target:" + target.id : "card";
}

function matchThru(match) {
  if (!match) return 0;
  const won = Number(match.holesWon);
  const lost = Number(match.holesLost);
  const tied = Number(match.holesTied);
  if (![won, lost, tied].every(Number.isFinite)) return 0;
  return won + lost + tied;
}

function matchCardStatus(match, leadTarget) {
  const status = displayMatchStatus(match);
  const outcome = match && match.outcome;
  if (!outcome || outcome === "draw") return status;
  return targetName(leadTarget) + " " + status;
}

function scoreTargetsOrPlayers(scoreTargets, players) {
  if (Array.isArray(scoreTargets)) return scoreTargets;
  return (Array.isArray(players) ? players : []).map((player) => ({
    id: "player:" + player.index,
    label: player.name,
    playerIndexes: [player.index],
  }));
}

function indexesForLocation(scoreTargets, index) {
  if (Array.isArray(scoreTargets)) {
    const target = targetForPlayerIndex(scoreTargets, index);
    return target ? target.playerIndexes : null;
  }
  return [index];
}

export function watchHoleScoreChips({ hole, par, players, locations, scoreTargets }) {
  return (Array.isArray(locations) ? locations : []).map((loc) => {
    const mate = (Array.isArray(players) ? players : []).find((player) => player && player.index === loc.index);
    const photo = loc.photo || (mate && mate.photo) || null;
    const indexed = photo ? { ...loc, photo } : loc;
    const indexes = indexesForLocation(scoreTargets, loc.index);
    if (!indexes) return indexed;
    const label = strokeLabel(scoreForPlayerIndexes(players, indexes, hole), par);
    if (!label) return indexed;
    return { ...indexed, strokes: label.strokes, label: label.text, relClass: label.className };
  });
}

export function watchStrokeHoleChips({ hole, par, players, scoreTargets }) {
  const chips = [];
  scoreTargetsOrPlayers(scoreTargets, players).forEach((target) => {
    const label = strokeLabel(scoreForPlayerIndexes(players, target.playerIndexes, hole), par);
    if (!label) return;
    chips.push({
      key: target.id || String((target.playerIndexes || [])[0]),
      name: targetName(target),
      strokes: label.strokes,
      label: label.text,
      className: label.className,
    });
  });
  return chips;
}

/** Putting station chip: makes out of attempts. Not a birdie. */
export function watchPuttingStationChips({ hole, par, players, scoreTargets }) {
  const chips = [];
  const attempts = Number(par);
  scoreTargetsOrPlayers(scoreTargets, players).forEach((target) => {
    const score = scoreForPlayerIndexes(players, target.playerIndexes, hole);
    if (typeof score !== "number") return;
    chips.push({
      key: target.id || String((target.playerIndexes || [])[0]),
      name: targetName(target),
      strokes: Number.isFinite(attempts) && attempts > 0 ? score + "/" + attempts : String(score),
      label: "",
      className: "",
    });
  });
  return chips;
}

export function watchHoleThrows(player, hole) {
  if (!player || player.throws == null) return [];
  const rows = player.throws[hole] || player.throws[String(hole)];
  return Array.isArray(rows) ? rows : [];
}

export function watchThrowSignature(player, hole) {
  const rows = watchHoleThrows(player, hole);
  return String(player && player.index) + ":" + rows.map((row) => (row && row.n) + "@" + (row && row.lat) + "," + (row && row.lng)).join("|");
}

export function watchScoreSignature(player, hole) {
  if (!player) return "";
  const scores = player.scores || {};
  const strokes = Object.prototype.hasOwnProperty.call(scores, hole)
    ? scores[hole]
    : scores[String(hole)];
  return String(player.index) + ":" + (strokes == null ? "" : String(strokes));
}

export function watchFollowOptions({ players, hole }) {
  const list = Array.isArray(players) ? players : [];
  const seen = new Set();
  const options = [];
  list.forEach((player) => {
    if (!player || seen.has(player.index)) return;
    const throws = watchHoleThrows(player, hole);
    if (!throws.length) return;
    seen.add(player.index);
    options.push({
      index: player.index,
      name: player.name || ("Player " + (player.index + 1)),
      throws,
      discColor: player.discColor || null,
      throwAt: Number(player.throwAt) || 0,
    });
  });
  options.sort((a, b) => b.throwAt - a.throwAt || a.index - b.index);
  return options;
}

export function watchFollowPlayer({ players, hole, followIndex }) {
  const list = Array.isArray(players) ? players : [];
  if (Number.isInteger(followIndex)) {
    const pinned = list.find((player) => player && player.index === followIndex);
    if (pinned) return pinned;
  }
  const onHole = watchFollowOptions({ players: list, hole });
  if (onHole.length) {
    const index = onHole[0].index;
    return list.find((player) => player && player.index === index) || null;
  }
  let best = null;
  let bestAt = -1;
  list.forEach((player) => {
    const at = Number(player && player.throwAt) || 0;
    if (at > bestAt) {
      best = player;
      bestAt = at;
    }
  });
  return best || list[0] || null;
}

export function watchReplayPlayers(players) {
  const list = Array.isArray(players) ? players : [];
  const seen = new Set();
  const options = [];
  list.forEach((player) => {
    if (!player || seen.has(player.index)) return;
    seen.add(player.index);
    options.push({
      index: player.index,
      name: player.name || ("Player " + (player.index + 1)),
      discColor: player.discColor || null,
      photo: player.photo || null,
    });
  });
  return options.sort((a, b) => a.index - b.index);
}

export function watchReplayHole({ player, hole }) {
  const throws = watchHoleThrows(player, hole && hole.hole);
  const scores = (player && player.scores) || {};
  const key = hole && hole.hole;
  let strokes = null;
  if (key != null) {
    if (Object.prototype.hasOwnProperty.call(scores, key)) strokes = scores[key];
    else if (Object.prototype.hasOwnProperty.call(scores, String(key))) strokes = scores[String(key)];
  }
  const parsed = strokes == null || strokes === "" ? null : Number(strokes);
  return {
    hole: key,
    par: hole && hole.par,
    tee: hole && hole.tee,
    throws,
    throwCount: throws.length,
    strokes: parsed != null && Number.isFinite(parsed) ? parsed : null,
  };
}

export function watchReplayStepCount(plan) {
  if (!plan) return 1;
  return 1 + plan.throwCount + (plan.strokes != null ? 1 : 0);
}

export function watchReplayVisibleThrows(plan, step) {
  const throws = plan && Array.isArray(plan.throws) ? plan.throws : [];
  const shown = Math.max(0, Math.min(Number(step) || 0, throws.length));
  return throws.slice(0, shown);
}

export function watchReplayIsScoreStep(plan, step) {
  return Boolean(plan && plan.strokes != null && Number(step) > plan.throwCount);
}

export function watchReplayDelayMs(plan, step) {
  if (!(Number(step) > 0)) return 2400;
  if (watchReplayIsScoreStep(plan, step)) return 4500;
  return 4200;
}

export function watchReplayCaption(plan, step) {
  if (!plan) return "";
  const n = Math.max(0, Number(step) || 0);
  if (n <= 0) return "On the tee";
  if (n <= plan.throwCount) {
    const lie = plan.throws[n - 1];
    const prev = n === 1 ? plan.tee : plan.throws[n - 2];
    const ft = remainingFt(prev, lie);
    return ft != null ? ("Lie " + n + " · " + ft + " ft") : ("Lie " + n + " of " + plan.throwCount);
  }
  if (plan.strokes != null) {
    const label = strokeLabel(plan.strokes, plan.par);
    return label ? ("In the basket · " + label.strokes + " " + label.text) : "In the basket";
  }
  return "";
}

export function watchMatchCards({ hole, par, players, scoreTargets, standings }) {
  const targets = Array.isArray(scoreTargets) ? scoreTargets : [];
  const rows = Array.isArray(standings) ? standings : [];
  const groups = new Map();
  targets.forEach((target) => {
    const cardId = cardIdForTarget(target, players);
    if (!groups.has(cardId)) groups.set(cardId, []);
    groups.get(cardId).push(target);
  });
  const cards = [];
  groups.forEach((group, cardId) => {
    if (group.length !== 2) return;
    const left = group[0];
    const right = group[1];
    const leftStanding = rows.find((row) => row && row.targetId === left.id) || null;
    const rightStanding = rows.find((row) => row && row.targetId === right.id) || null;
    const lead = leftStanding && (leftStanding.match?.outcome === "leading" || leftStanding.match?.outcome === "won" || leftStanding.match?.outcome === "draw")
      ? leftStanding
      : (rightStanding || leftStanding);
    const leadTarget = lead === rightStanding ? right : left;
    const leftScore = scoreForPlayerIndexes(players, left.playerIndexes, hole);
    const rightScore = scoreForPlayerIndexes(players, right.playerIndexes, hole);
    const chips = [];
    function pushChip(target, strokes, other) {
      const label = strokeLabel(strokes, par);
      if (!label) return;
      let result = "";
      if (typeof other === "number") result = strokes < other ? "won" : strokes > other ? "lost" : "halved";
      chips.push({
        key: target.id,
        name: targetName(target),
        strokes: label.strokes,
        label: label.text,
        className: label.className,
        result,
      });
    }
    pushChip(left, leftScore, rightScore);
    pushChip(right, rightScore, leftScore);
    cards.push({
      key: cardId,
      title: targetName(left) + " vs " + targetName(right),
      status: matchCardStatus(lead && lead.match, leadTarget),
      thru: matchThru(lead && lead.match),
      chips,
    });
  });
  return cards;
}
