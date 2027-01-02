import { aceHint, buildLivePots } from "../shared/live-pots-model.js";
import { formatElevationSummary } from "../shared/hole-elevation.js";

import { requiredMatchPlayHoles } from "../shared/match-play-order.js";

import {
  applyTeeOrder,
  conflictForRow,
  ctpNomineeEligible,
  holeHasConflict,
  holeMeta,
  isDoublesScoring,
  isMatchDormie,
  isMatchplayScoring,
  isPuttingScoring,
  matchStatusText,
  myScoreRow,
  nextPlayHole,
  playOrderPosition,
  playingRoundRating,
  relClass,
  relText,
  roundFormatLabel,
  scoreRows,
  scorecardChoices,
  startingHoleForState,
  strokeLabel,
  strokesForRow,
  throwsByScorer,
  yourTurnHint,
} from "./score-core-model.js";

export function buildScorecardViewState({ state, mode, roundCode, scorerIndex, teeSign }) {
  const hole = holeMeta(state, state.holeIdx);
  const listed = scoreRows(state);
  const tee = applyTeeOrder(state, listed, state.holeIdx, scorerIndex);
  const rows = tee.rows;
  const warning = state.scoreTargetError && state.scoreTargetError.message
    ? state.scoreTargetError.message
    : isDoublesScoring(state) && !rows.length
      ? "Set pairs in Manage before scoring doubles."
      : null;

  const cardmates = state.cardmates || [];
  const rowViews = rows.map((rowData, order) => {
    const conflict = conflictForRow(state, rowData, hole.hole);
    const currentScore = strokesForRow(state, rowData, hole.hole, scorerIndex);
    const delta = currentScore == null ? null : currentScore - hole.par;
    const isMe = (rowData.playerIndexes || []).some((index) => {
      const player = cardmates.find((item) => item && item.index === index);
      return Boolean(player && player.isMe);
    });
    // A one-player row carries that player's karma key (doubles pairs show no chip).
    const only = (rowData.playerIndexes || []).length === 1 ? cardmates.find((item) => item && item.index === rowData.playerIndexes[0]) : null;
    return {
      karmaKey: only && only.karmaKey ? only.karmaKey : "",
      conflictText: conflict ? "Conflict: " + (conflict.values || []).join(" vs ") + " - set yours to match" : "",
      conflictValues: conflict && Array.isArray(conflict.values)
        ? conflict.values.map((value) => Number(value)).filter((value) => Number.isFinite(value))
        : [],
      currentScore,
      honors: tee.honorsReady && order === 0,
      isMe,
      key: rowData.targetId || rowData.index,
      label: rowData.label,
      meta: rowData.meta,
      relative: isPuttingScoring(state) || delta == null ? null : { className: relClass(delta), text: relText(delta) },
      source: rowData,
      teePosition: order + 1,
    };
  });

  const mine = myScoreRow(state);
  let totals = [];
  if (mine) {
    let thru = 0;
    let total = 0;
    let toPar = 0;
    (state.holes || []).forEach((currentHole) => {
      const strokes = strokesForRow(state, mine, currentHole.hole, scorerIndex);
      if (typeof strokes === "number") {
        thru += 1;
        total += strokes;
        toPar += strokes - currentHole.par;
      }
    });
    const putting = isPuttingScoring(state);
    const weighted = putting && (state.holes || []).some((currentHole) => Number(currentHole.points) > 1);
    let pointsTotal = 0;
    if (weighted) {
      (state.holes || []).forEach((currentHole) => {
        const strokes = strokesForRow(state, mine, currentHole.hole, scorerIndex);
        if (typeof strokes !== "number") return;
        const weight = Number(currentHole.points);
        const points = Number.isInteger(weight) && weight > 1 ? weight : 1;
        pointsTotal += strokes * points;
      });
    }
    const resultLabel = putting ? "Makes" : isMatchplayScoring(state) ? "Match" : "To par";
    const resultValue = putting
      ? (thru ? String(total) : "-")
      : isMatchplayScoring(state)
      ? (matchStatusText(state).replace(/^Match: /, "") || "AS")
      : thru ? relText(toPar) : "E";
    totals = [
      { label: putting ? "Stations" : "Thru", value: String(thru) + "/" + state.holes.length },
      { label: putting ? "Makes" : "Total", value: putting ? (thru ? String(total) : "-") : (total ? String(total) : "-") },
      ...(putting && weighted ? [{ label: "Points", value: thru ? String(pointsTotal) : "-" }] : []),
      ...(putting ? [] : [{ label: resultLabel, value: resultValue }]),
    ];
  }

  const pots = buildLivePots({
    acePot: state.pots && state.pots.acePot,
    ctps: state.pots && state.pots.ctps,
    currentHole: hole && hole.hole,
    roundStatus: state.status,
  });
  const holeScores = (state.cardmates || []).map((player) => player && player.scores ? player.scores[hole.hole] : null);
  const ctpHoles = new Set(pots.holeNumbers);
  const holeGrid = (state.holes || []).map((currentHole, index) => {
    const score = mine ? strokesForRow(state, mine, currentHole.hole, scorerIndex) : null;
    const relative = score == null || isPuttingScoring(state) ? null : strokeLabel(score, currentHole.par);
    return {
      conflict: holeHasConflict(state, currentHole.hole),
      ctp: ctpHoles.has(currentHole.hole),
      current: index === state.holeIdx,
      done: score != null,
      hole: currentHole.hole,
      index,
      par: currentHole.par,
      distanceFt: currentHole.distance_ft,
      relative,
      score,
    };
  });
  const ctpMeta = pots.currentHoleCtps.length ? " · CTP" : "";
  const liveCtps = state.snap && Array.isArray(state.snap.liveCtps) ? state.snap.liveCtps : [];
  const liveById = new Map(liveCtps.map((ctp) => [String(ctp.id), ctp]));
  const voteIndex = scorerIndex ?? state.myIndex;
  const holeCtps = (pots.currentHoleCtps.length ? pots.currentHoleCtps : liveCtps.filter((ctp) => ctp && ctp.hole === hole.hole)).map((ctp) => {
    const live = liveById.get(String(ctp.id));
    const card = live && Array.isArray(live.cards)
      ? live.cards.find((row) => (row.cardId ?? null) === (state.cardId ?? null))
      : null;
    const votes = card && Array.isArray(card.votes) ? card.votes : [];
    const votedIndexes = new Set(votes.map((vote) => vote.playerIndex));
    const myVote = (votes.find((vote) => vote.playerIndex === voteIndex) || {}).nomineeIndex;
    const missingNames = live && Array.isArray(live.missingNames)
      ? live.missingNames
      : cardmates.filter((player) => !votedIndexes.has(player.index)).map((player) => player.name);
    const nominees = cardmates.filter((player) => ctpNomineeEligible(player, live || ctp)).map((player) => ({
      index: player.index,
      label: player.name,
    }));
    return {
      id: live ? live.id : ctp.id,
      hole: live ? live.hole : ctp.hole,
      division: (live && live.division) || ctp.division || "",
      leaderName: live && live.leaderName ? live.leaderName : null,
      myVote: myVote == null ? null : myVote,
      agreed: Boolean(live && (live.agreed || (card && card.agreed))),
      nomineeName: (live && live.nomineeName) || (card && card.nomineeName) || null,
      missingNames,
      needed: live && live.needed != null ? live.needed : cardmates.length,
      voted: live && live.voted != null ? live.voted : votedIndexes.size,
      nominees,
    };
  });

  const blockers = finalizeBlockers(state);
  const locked = Boolean(state.cardLocked) || state.status === "final";
  const startHole = startingHoleForState(state);
  const playPos = playOrderPosition(state.holes, state.holeIdx, startHole);
  const scoredHoles = holeGrid.filter((row) => typeof row.score === "number");
  const baseline = state.ratingBaseline;
  const playingRating = isMatchplayScoring(state) || isPuttingScoring(state) ? null : playingRoundRating({
    holeCount: holeGrid.length,
    thru: scoredHoles.length,
    strokes: scoredHoles.reduce((sum, row) => sum + row.score, 0),
    ssa: baseline && baseline.ssa,
    ppt: baseline && baseline.ppt,
  });
  const official = Number(state.officialRating);
  const playingDelta = playingRating != null && Number.isFinite(official) && official > 0
    ? playingRating - official
    : null;

  const holeElev = isPuttingScoring(state) ? null : formatElevationSummary(hole.elevation_delta_ft, hole.distance_ft);
  const holeElevText = holeElev
    ? ` · ${holeElev.shortText}${holeElev.playsLikeFt != null ? ` (plays ~${holeElev.playsLikeFt})` : ""}`
    : "";

  return {
    atEnd: playPos.pos >= playPos.order.length - 1,
    atStart: playPos.pos <= 0,
    choices: scorecardChoices(state),
    ctpBadge: pots.currentHoleCtps.length ? pots.currentHoleCtps.map((ctp) => ctp.prize || ctp.division || "CTP").join(" · ") : "",
    ctpClaim: holeCtps.length
      ? {
          ctps: holeCtps,
        }
      : null,
    dormie: isMatchDormie(state),
    hole,
    layoutId: state.layoutId || (state.snap && state.snap.layoutId) || null,
    courseName: (state.snap && state.snap.courseName) || "",
    holeGrid,
    holeMeta: isPuttingScoring(state)
      ? ((hole.distance_ft ? hole.distance_ft + " ft · " : "") + hole.par + " putts" + (Number(hole.points) > 1 ? " · " + hole.points + " pts each" : ""))
      : "Par " + hole.par + (hole.distance_ft ? " · " + hole.distance_ft + " ft" : "") + holeElevText + (hole.overridden ? " (today)" : "") + ctpMeta,
    putting: isPuttingScoring(state),
    matchStatus: isMatchplayScoring(state) ? matchStatusText(state) : "",
    nextHole: nextPlayHole(state.holes, state.holeIdx, startHole),
    pots,
    potsAceHint: aceHint({ hole: hole && hole.hole, pots, scores: holeScores }),
    roundCode,
    rows: rowViews,
    scorerIndex,
    throwsByHole: throwsByScorer(state, scorerIndex),
    show: mode === "round",
    showPots: pots.visible,
    showWeather: Boolean(state.weather),
    teeOrderHint: tee.hint,
    teeSign,
    totals,
    udiscCourseId: state.udiscCourseId || "",
    warning,
    weather: state.weather,
    weatherVersion: state.weather && (state.weather.updatedAt || state.weather.nextRefreshAt || (state.weather.current && state.weather.current.fetchedAt) || ""),
    windFromDeg: state.weather && state.weather.current ? state.weather.current.windDirectionDeg : null,
    playerLocations: Array.isArray(state.playerLocations) ? state.playerLocations : [],
    selfMark: selfMapMark(state),
    yourTurn: yourTurnHint({ ...state, scorerIndex }),
    finish: buildFinishView(state, mode, blockers, locked, scorerIndex),
    formatLabel: roundFormatLabel(state),
    playingDelta,
    // PDGA data in the rating (the comparison to the player's PDGA official rating): credit PDGA.
    ratingUsesPdga: playingRating != null && playingDelta != null,
    playingRating,
    holes: Array.isArray(state.holes) ? state.holes : [],
    solo: rowViews.length === 1,
  };
}

function holeIsBehindCurrent(state, holeNumber) {
  const holes = Array.isArray(state.holes) ? state.holes : [];
  const startHole = startingHoleForState(state);
  const { order, pos } = playOrderPosition(holes, state.holeIdx, startHole);
  const index = holes.findIndex((row) => row && row.hole === holeNumber);
  if (index < 0) return false;
  const missingPos = order.indexOf(index);
  return missingPos >= 0 && missingPos < pos;
}

function locateHole(state, holeNumber) {
  const holes = Array.isArray(state.holes) ? state.holes : [];
  const index = holes.findIndex((row) => row && row.hole === holeNumber);
  return { hole: holeNumber, index: index >= 0 ? index : 0 };
}

function placeLabel(state, holeNumber) {
  if (!isPuttingScoring(state)) return "Hole " + holeNumber;
  const holes = Array.isArray(state.holes) ? state.holes : [];
  const hole = holes.find((row) => row && Number(row.hole) === Number(holeNumber));
  const distance = Number(hole && hole.distance_ft);
  if (Number.isFinite(distance) && distance > 0) return distance + " ft";
  return "Station " + holeNumber;
}

function skippedUnscoredHoles(state, blockers) {
  return (blockers.missing || [])
    .filter((row) => row && Number.isFinite(Number(row.hole)) && holeIsBehindCurrent(state, Number(row.hole)))
    .map((row) => {
      const hole = Number(row.hole);
      return { ...locateHole(state, hole), kind: "missing", text: placeLabel(state, hole) + " needs a score" };
    });
}

function finishBlocker(state, blockers) {
  const conflict = (blockers.conflicts || [])[0];
  if (conflict && Number.isFinite(Number(conflict.hole))) {
    const values = Array.isArray(conflict.values) ? conflict.values.join(" vs ") : "";
    return { ...locateHole(state, Number(conflict.hole)), kind: "conflict", text: placeLabel(state, conflict.hole) + (values ? ": " + values : "") };
  }
  return skippedUnscoredHoles(state, blockers)[0] || null;
}

function buildFinishView(state, mode, blockers, locked, scorerIndex) {
  const canMode = mode === "round" || mode === "event";
  const pending = Boolean(state.recoveryStorageError || (state.recoveryItems || []).length);
  const attestation = state.cardAttestation && typeof state.cardAttestation === "object" ? state.cardAttestation : {};
  const agreedIndexes = Array.isArray(attestation.agreedIndexes) ? attestation.agreedIndexes : [];
  const review = cardReview(state, scorerIndex, agreedIndexes);
  const skipped = locked || blockers.ready ? [] : skippedUnscoredHoles(state, blockers);
  const finishReady = canMode && state.status === "live" && blockers.ready && !locked;
  return {
    locked,
    ready: blockers.ready && !pending,
    status: state.status,
    canFinish: finishReady && !pending,
    pendingFinish: finishReady && pending,
    confirmOpen: Boolean(state.finishConfirmOpen) && !pending && !locked,
    review,
    waiting: review.waiting,
    voterIndex: scorerIndex ?? state.myIndex,
    skipped,
    blocker: locked || blockers.ready ? null : finishBlocker(state, blockers),
  };
}

export function cardReview(state, scorerIndex, agreedIndexes) {
  const holes = Array.isArray(state.holes) ? state.holes : [];
  const agreed = Array.isArray(agreedIndexes) ? agreedIndexes : [];
  const putting = isPuttingScoring(state);
  const rows = scoreRows(state).map((row) => {
    const scores = holes.map((hole) => strokesForRow(state, row, hole.hole, scorerIndex));
    let total = 0;
    let toPar = 0;
    let attempts = 0;
    let points = 0;
    let scored = 0;
    scores.forEach((strokes, index) => {
      if (typeof strokes !== "number") return;
      scored += 1;
      total += strokes;
      const hole = holes[index];
      const par = hole && Number(hole.par);
      toPar += strokes - (hole && hole.par);
      if (putting && Number.isFinite(par) && par > 0) attempts += par;
      if (putting) {
        const weight = Number(hole && hole.points);
        const each = Number.isInteger(weight) && weight > 0 ? weight : 1;
        points += strokes * each;
      }
    });
    return {
      key: row.targetId || row.index,
      label: row.label,
      scores,
      total,
      toPar,
      makesLabel: putting ? (scored ? total + "/" + attempts : "—") : null,
      pointsLabel: putting ? (scored ? String(points) : "—") : null,
    };
  });
  const agreedSet = new Set(agreed);
  const voters = (state.cardmates || []).filter(Boolean).map((player) => ({
    index: player.index,
    label: player.name,
    agreed: agreedSet.has(player.index),
  }));
  return {
    holes: holes.map((hole) => hole.hole),
    rows,
    voters,
    waiting: voters.filter((voter) => !voter.agreed).map((voter) => voter.label),
  };
}

export function udiscExportData(state) {
  if (!state.udiscCourseId) return null;
  const me = (state.cardmates || []).find((cardmate) => cardmate.isMe);
  if (!me || !me.scores) return null;
  const scorecard = (state.holes || [])
    .filter((hole) => me.scores[hole.hole] != null)
    .map((hole) => ({ hole: hole.hole, par: hole.par, strokes: me.scores[hole.hole] }));
  return { courseId: state.udiscCourseId, scorecard };
}

function selfMapMark(state) {
  const mates = Array.isArray(state && state.cardmates) ? state.cardmates : [];
  const me = mates.find((player) => player && player.isMe)
    || mates.find((player) => player && player.index === state.myIndex);
  const index = Number.isInteger(state && state.myIndex)
    ? state.myIndex
    : (me && Number.isInteger(me.index) ? me.index : null);
  if (!Number.isInteger(index) && !me) return null;
  const loc = (Array.isArray(state.playerLocations) ? state.playerLocations : [])
    .find((row) => row && row.index === index);
  const name = String((me && me.name) || "");
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const fromName = parts.length
    ? (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase()
    : "";
  const initials = String((loc && loc.initials) || fromName).trim().toUpperCase();
  const mark = {
    index: Number.isInteger(index) ? index : undefined,
    initials: initials || undefined,
  };
  const photo = (me && me.photo) || (loc && loc.photo) || "";
  if (photo) mark.photo = photo;
  return mark;
}

function cardRequiredHoles(state, rows, holes) {
  if (!isMatchplayScoring(state) || rows.length !== 2) return holes;
  return requiredMatchPlayHoles(holes, startingHoleForState(state), (hole) =>
    rows.map((row) => strokesForRow(state, row, hole, null)));
}

export function finalizeBlockers(state) {
  const conflicts = state.conflicts || [];
  const holes = Array.isArray(state.holes) ? state.holes.filter(Boolean) : [];
  const rows = scoreRows(state);
  const missing = state.missing?.length ? state.missing : cardRequiredHoles(state, rows, holes).flatMap(({ hole }) => (
    rows.filter((row) => strokesForRow(state, row, hole, null) == null && !conflictForRow(state, row, hole))
      .map((row) => ({ hole, playerIndex: row.index, playerName: row.label, targetId: row.targetId }))
  ));
  const lines = [];
  conflicts.forEach((conflict) => {
    lines.push(placeLabel(state, conflict.hole) + " — " + (conflict.playerName || conflict.label || "a target") + ": scores disagree (" + (Array.isArray(conflict.values) ? conflict.values.join(" vs ") : "?") + ")");
  });
  const shown = missing.slice(0, 4);
  shown.forEach((row) => {
    lines.push(placeLabel(state, row.hole) + " — " + (row.playerName || row.label || "a target") + ": no confirmed score yet");
  });
  if (missing.length > shown.length) lines.push("…and " + (missing.length - shown.length) + " more holes without a score");
  const ready = holes.length > 0 && rows.length > 0 && !state.scoreTargetError && conflicts.length === 0 && missing.length === 0;
  return { conflicts, missing, ready, lines };
}

export function finishRoundHint(blockers, mode, locked) {
  if (locked || (blockers && blockers.status === "final")) {
    return mode === "round" ? "Round finished. Scores are locked." : "This card is submitted. Scores are locked.";
  }
  if (blockers.ready) {
    return mode === "round"
      ? "Anyone on this card can finish. Matching scores on each hole are enough; extra cardmates do not need a second scorecard. Conflicts still block."
      : "Anyone on this card can submit. Matching scores on each hole are enough. Other cards keep playing until an admin finalizes the event.";
  }
  if ((blockers.conflicts || []).length) {
    return "Fix the disagreeing scores first. Extra scorecards are not required unless someone entered a different number.";
  }
  if ((blockers.missing || []).length) {
    return "Each hole needs one confirmed score. You can keep your own card; the round is not waiting for every member to type the same numbers.";
  }
  return "";
}

export function scoreMixRows(holes, scores) {
  const counts = { ace: 0, eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0 };
  const source = scores || {};
  for (const hole of Array.isArray(holes) ? holes : []) {
    if (!hole) continue;
    const raw = Object.prototype.hasOwnProperty.call(source, hole.hole)
      ? source[hole.hole]
      : source[String(hole.hole)];
    const strokes = raw == null || raw === "" ? null : Number(raw);
    const par = Number(hole.par);
    if (strokes == null || !Number.isFinite(strokes) || !Number.isFinite(par)) continue;
    const delta = strokes - par;
    if (strokes === 1) counts.ace += 1;
    else if (delta <= -2) counts.eagle += 1;
    else if (delta === -1) counts.birdie += 1;
    else if (delta === 0) counts.par += 1;
    else if (delta === 1) counts.bogey += 1;
    else counts.double += 1;
  }
  return [
    ["ace", "Ace", "ace"],
    ["eagle", "Eagle", "eagle"],
    ["birdie", "Birdie", "birdie"],
    ["par", "Par", "par"],
    ["bogey", "Bogey", "bogey"],
    ["double", "Dbl+", "double"],
  ].filter(([id]) => counts[id] > 0).map(([id, label, tone]) => ({
    id,
    label,
    tone,
    mine: { hit: counts[id] },
  }));
}
