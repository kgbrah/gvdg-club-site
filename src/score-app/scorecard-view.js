import React from "react";

import { addThrow, currentRangeHud, HOLE_MAP_COMPACT_SIZE, lastThrow, lastThrowHud, nextTeeHud, remainingFt, resolveMapFocus, undoThrow } from "../shared/hole-map-model.js";
import { shotPoint } from "../shared/shot-ledger.js";
import { dismissUndoToast, showUndoToast } from "../shared/undo-toast.js";
import { preloadRoundMaps } from "../shared/satellite-preload.js";
import { holePlayStats, holeStatChips, liveRoundStatsFromCard } from "../shared/play-stats.js";
import { PotsStrip } from "./pots-strip.js";
import { useClipRecovery } from "./use-clip-recovery.js";
import { FieldTestBadge } from "./field-test-chip.js";
import { closeRangeLock, postRangeLock, rangeLockChanged, rangeLockNote, readRangeLockEnabled, writeRangeLockEnabled } from "../shared/range-lock.js";

import { HoleStatChips, LiveRoundStats, ScoreAdvancedStats } from "./scorecard-stats.js";
import { RoundTools } from "./scorecard-tools-sheet.js";
import { HoleHeader, HoleMedia, useDeviceFix } from "./scorecard-media.js";
import { CtpClaim, HoleGrid, ScorePad, ScorecardBox } from "./scorecard-pad.js";
import { ConfirmScoresSheet, FinishCard, FinishDockBar, RecoveryStatus, useShowRecoveryStatus } from "./scorecard-finish.js";

export { lostFoundHref } from "./scorecard-tools-sheet.js";
export { scoreNameParts } from "./scorecard-pad.js";

const WeatherStrip = React.lazy(() => import("./weather-strip.js").then((m) => ({ default: m.WeatherStrip })));
const RoundHighlights = React.lazy(() => import("./throw-film-gallery.js").then((m) => ({ default: m.RoundHighlights })));
const WristScore = React.lazy(() => import("./wrist-score.js").then((m) => ({ default: m.WristScore })));
const RoundDonatePrompt = React.lazy(() => import("../shared/donate-prompt.js").then((m) => ({ default: m.RoundDonatePrompt })));

const h = React.createElement;

class OptionalWidgetBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function JoinRequestBanner(props) {
  const rows = Array.isArray(props.requests) ? props.requests.filter((request) => request && request.id) : [];
  if (!rows.length || typeof props.onApprove !== "function") return null;
  return h("div", { className: "card join-requests", "data-join-requests": "true", key: "join-requests" }, rows.map((request) => h("div", { className: "join-request", key: request.id }, [
    h("p", { key: "name" }, request.name + " wants to join this card."),
    h("button", { className: "btn", key: "yes", type: "button", onClick: () => props.onApprove(request.id) }, "Approve"),
    typeof props.onDecline === "function"
      ? h("button", { className: "btn secondary", key: "no", type: "button", onClick: () => props.onDecline(request.id) }, "Not now")
      : null,
  ])));
}

export function visibleBottomOverlap(innerHeight, offsetTop, viewportHeight) {
  const inner = Number(innerHeight);
  const top = Number(offsetTop);
  const height = Number(viewportHeight);
  if (!Number.isFinite(inner) || !Number.isFinite(top) || !Number.isFinite(height)) return 0;
  return Math.max(0, Math.round(inner - top - height));
}

function useVisibleBottomInset() {
  React.useEffect(() => {
    const root = document.documentElement;
    function apply() {
      const viewport = window.visualViewport;
      const overlap = viewport
        ? visibleBottomOverlap(window.innerHeight, viewport.offsetTop, viewport.height)
        : 0;
      root.style.setProperty("--score-nav-bottom", overlap + "px");
    }
    apply();
    window.addEventListener("resize", apply);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", apply);
      window.visualViewport.addEventListener("scroll", apply);
    }
    return () => {
      root.style.removeProperty("--score-nav-bottom");
      window.removeEventListener("resize", apply);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener("resize", apply);
        window.visualViewport.removeEventListener("scroll", apply);
      }
    };
  }, []);
}

const SHORT_SCORE_DOCK = "(orientation: portrait) and (max-height: 560px)";

function useShortScoreDock() {
  const [short, setShort] = React.useState(() => window.matchMedia(SHORT_SCORE_DOCK).matches);
  React.useEffect(() => {
    const query = window.matchMedia(SHORT_SCORE_DOCK);
    function update() { setShort(query.matches); }
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return short;
}

export function ScorecardView(props) {
  useVisibleBottomInset();
  const shortDock = useShortScoreDock();
  const [dismissedFinishHoles, setDismissedFinishHoles] = React.useState({});
  const clipDrafts = useClipRecovery(props.clipRecovery);
  const scoreRegionRef = React.useRef(null);
  const clearUndoRef = React.useRef(null);
  const [padRowState, setPadRowState] = React.useState({ scope: "", value: null });
  const [measureState, setMeasureState] = React.useState({ scope: "", value: null });
  const [mapRangeState, setMapRangeState] = React.useState({ scope: "", value: null });
  const holeNumber = props.hole && props.hole.hole;
  const uiScope = `${holeNumber}:${props.scorerIndex}:${props.clipRecovery?.scopeKey || ""}`;
  const throws = props.throwsByHole?.[holeNumber] || [];
  const [pinnedFocusState, setPinnedFocusState] = React.useState({ scope: "", value: null });
  const padRow = padRowState.scope === uiScope ? padRowState.value : null;
  const measure = measureState.scope === uiScope ? measureState.value : null;
  const mapRange = mapRangeState.scope === uiScope ? mapRangeState.value : null;
  const pinnedFocus = pinnedFocusState.scope === uiScope ? pinnedFocusState.value : null;
  const setPadRow = (next) => setPadRowState((prev) => ({
    scope: uiScope,
    value: typeof next === "function" ? next(prev.scope === uiScope ? prev.value : null) : next,
  }));
  const setMeasure = (next) => setMeasureState((prev) => ({
    scope: uiScope,
    value: typeof next === "function" ? next(prev.scope === uiScope ? prev.value : null) : next,
  }));
  const setMapRange = (next) => setMapRangeState((prev) => ({
    scope: uiScope,
    value: typeof next === "function" ? next(prev.scope === uiScope ? prev.value : null) : next,
  }));
  const setPinnedFocus = (next) => setPinnedFocusState((prev) => ({
    scope: uiScope,
    value: typeof next === "function" ? next(prev.scope === uiScope ? prev.value : null) : next,
  }));
  const [scoreFlight, setScoreFlight] = React.useState(0);
  const gps = useDeviceFix();
  const [wrist, setWrist] = React.useState(false);
  const [rangeLockOn, setRangeLockOn] = React.useState(() => readRangeLockEnabled(typeof localStorage === "undefined" ? null : localStorage));
  const rangePosted = React.useRef(null);
  const lie = lastThrow(throws);
  const hud = currentRangeHud(props.hole, gps.fix, measure, lie, mapRange ? { mapTap: mapRange } : undefined);
  const remaining = hud && hud.mode === "remaining" ? hud.ft : null;
  const mapFocus = resolveMapFocus(pinnedFocus, remaining);
  const measuring = Boolean(measure);
  const measureTo = measure && (measure.b || gps.fix);
  const holes = Array.isArray(props.holes) ? props.holes : [];
  const activeHoleIndex = Math.max(0, holes.findIndex((row) => row && props.hole && row.hole === props.hole.hole));
  React.useEffect(() => {
    if (props.offline) return;
    preloadRoundMaps(holes, {
      activeIndex: activeHoleIndex,
      ahead: 2,
      all: true,
      size: HOLE_MAP_COMPACT_SIZE,
      zooms: true,
    });
  }, [holes, activeHoleIndex, mapFocus, props.offline]);
  const showNextTee = Boolean(hud && (hud.circle === "C1" || hud.circle === "C2") && hud.mode === "remaining");
  const nextTee = showNextTee ? nextTeeHud(gps.fix, props.nextHole) : null;
  const lastThrowLine = lastThrowHud(throws, props.hole && props.hole.tee);
  const rangeNote = rangeLockNote({
    hud,
    hole: holeNumber,
    par: props.hole && props.hole.par,
    courseName: props.courseName,
  });
  const rangeNoteTitle = rangeNote ? rangeNote.title : "";
  const rangeNoteBody = rangeNote ? rangeNote.body : "";
  React.useEffect(() => {
    if (!rangeLockOn) return undefined;
    const note = rangeNoteTitle || rangeNoteBody ? { title: rangeNoteTitle, body: rangeNoteBody } : null;
    if (!note) {
      rangePosted.current = null;
      void closeRangeLock();
      return undefined;
    }
    if (!rangeLockChanged(rangePosted.current, note)) return undefined;
    rangePosted.current = note;
    void postRangeLock(note).catch(() => {});
    return undefined;
  }, [rangeLockOn, rangeNoteTitle, rangeNoteBody]);
  React.useEffect(() => () => { void closeRangeLock(); }, []);
  async function onToggleLock() {
    if (rangeLockOn) {
      writeRangeLockEnabled(typeof localStorage === "undefined" ? null : localStorage, false);
      setRangeLockOn(false);
      rangePosted.current = null;
      void closeRangeLock();
      return;
    }
    let granted = typeof Notification !== "undefined" && Notification.permission === "granted";
    if (!granted && typeof Notification !== "undefined" && typeof Notification.requestPermission === "function") {
      try {
        granted = (await Notification.requestPermission()) === "granted";
      } catch {
        granted = false;
      }
    }
    if (!granted) return;
    writeRangeLockEnabled(typeof localStorage === "undefined" ? null : localStorage, true);
    rangePosted.current = null;
    setRangeLockOn(true);
  }

  function persistThrows(edit) {
    if (typeof props.onThrows === "function") props.onThrows(holeNumber, edit, props.scorerIndex);
  }

  function onMeasure() {
    if (measure && measure.b) {
      setMeasure(null);
      return;
    }
    if (measure && measure.a) {
      if (gps.fix) {
        setMeasure({ a: measure.a, b: gps.fix });
        return;
      }
      setMeasure({ a: measure.a, awaitingTap: true });
      return;
    }
    if (gps.fix) {
      setMeasure({ a: gps.fix });
      return;
    }
    setMeasure({ awaitingTap: true });
  }
  function onMapPoint(point) {
    if (measure) {
      if (!measure.a) {
        setMeasure({ a: point });
        return;
      }
      if (!measure.b) {
        setMeasure({ a: measure.a, b: point });
        return;
      }
      setMeasure(null);
      return;
    }
    persistThrows((rows) => addThrow(rows, point, 0));
    setMapRange(point);
  }
  function onMapFocus(id) {
    setPinnedFocus((current) => (current === id ? null : id));
  }
  function onMarkLie() {
    setMapRange(null);
    const currentFix = gps.getShotFix() || gps.fix;
    if (currentFix) {
      persistThrows((rows) => addThrow(rows, currentFix, 0));
      return;
    }
    gps.enableGps();
  }
  function onUndoThrow() {
    setMapRange(null);
    if (!throws.length) return;
    const dropped = throws[throws.length - 1];
    const droppedNumber = dropped?.n || throws.length;
    const droppedHole = holeNumber;
    const savedScorer = props.scorerIndex;
    persistThrows(undoThrow);
    if (dropped && typeof props.onThrows === "function") {
      showUndoToast({
        message: "Removed lie " + droppedNumber + " on hole " + droppedHole,
        undoLabel: "Restore",
        onUndo: () => {
          props.onThrows(droppedHole, (rows) => addThrow(rows, dropped, 0), savedScorer);
        },
      });
    }
  }
  function onMapMark(kind, overrideFix) {
    const currentFix = overrideFix || gps.getShotFix() || gps.fix;
    if (!currentFix) {
      gps.enableGps();
      return;
    }
    if (Number.isFinite(currentFix.accuracyM) && currentFix.accuracyM > 15) {
      if (typeof props.onMapMark === "function") props.onMapMark(kind, holeNumber, currentFix, "gps_inaccurate");
      return;
    }
    if (typeof props.onMapMark === "function") {
      props.onMapMark(kind, holeNumber, currentFix);
    }
  }
  function onScore(source, hole, strokes, step) {
    const row = (Array.isArray(props.rows) ? props.rows : []).find((entry) => (
      source?.targetId ? entry.source?.targetId === source.targetId : entry.source?.index === source?.index
    ));
    const previousScore = row?.currentScore ?? null;
    const targetKey = source?.targetId || ("idx:" + source?.index);
    if (strokes != null) setScoreFlight((value) => value + 1);
    if (typeof props.onScore === "function") props.onScore(source, hole, strokes, props.scorerIndex, step);
    if (strokes == null && previousScore != null && typeof props.onScore === "function") {
      const savedScorer = props.scorerIndex;
      const label = row?.label || "Player";
      const unit = props.putting ? "station" : "hole";
      const toastId = showUndoToast({
        message: "Cleared " + label + " (" + previousScore + ") on " + unit + " " + hole,
        undoLabel: "Undo",
        onUndo: () => {
          clearUndoRef.current = null;
          props.onScore(source, hole, previousScore, savedScorer);
        },
      });
      clearUndoRef.current = { toastId, hole, targetKey };
    } else if (strokes != null && clearUndoRef.current && clearUndoRef.current.hole === hole && clearUndoRef.current.targetKey === targetKey) {
      dismissUndoToast(clearUndoRef.current.toastId);
      clearUndoRef.current = null;
    }
  }
  const measureLabel = measure && measure.b ? "Clear" : measure && measure.a ? "Mark" : "Measure";
  const statsHole = props.shotStats?.holes.find((hole) => hole.hole === holeNumber) || props.hole;
  const statsRows = props.shotStats?.throws[holeNumber] ?? throws;
  const solo = props.solo === true || (Array.isArray(props.rows) && props.rows.length === 1);
  const playerBand = Math.min(Math.max(Array.isArray(props.rows) ? props.rows.length : 1, 1), 4);
  const holeHeader = h(HoleHeader, { ...props, key: "active-hole" });
  const onMarkPin = typeof props.onMapMark === "function" ? () => onMapMark("target") : null;
  const onMarkTee = typeof props.onMapMark === "function" ? () => onMapMark("tee") : null;
  const turn = props.yourTurn ? h("p", { className: "your-turn-hint", key: "turn" }, props.yourTurn) : null;
  const showRecovery = useShowRecoveryStatus(props);
  const status = [
    h(FieldTestBadge, { key: "field-test" }),
    props.offlineStatus,
    showRecovery
      ? h(RecoveryStatus, { ...props, key: "recovery", compact: true, turnHint: turn, scoreRegionRef })
      : turn,
    h(JoinRequestBanner, { key: "joins", onApprove: props.onApproveJoin, onDecline: props.onDeclineJoin, requests: props.joinRequests }),
  ];
  const weather = props.weather
    ? h(OptionalWidgetBoundary, { key: "weather" }, h(React.Suspense, { fallback: null }, h(WeatherStrip, { compact: true, scorecard: true, title: "Round weather", weather: props.weather })))
    : null;
  const map = props.putting ? null : h(HoleMedia, {
    ...props, activeHoleIndex, key: "hole-media", gpsFix: gps.fix, gpsStatus: gps.status, lastThrow: lastThrowLine, lie, mapFocus,
    measureFrom: measure && measure.a, measureTo, nextTee, rangeHud: hud, scoreFlight, throws,
    onClearMapRange: mapRange ? () => setMapRange(null) : null,
    onEnableGps: gps.enableGps, onMapFocus, onMapPoint, onMarkLie,
    onMarkPin, onMarkTee,
    onUndoThrow,
  });
  const statsHoles = props.shotStats?.holes ?? props.holes;
  const stats = props.putting ? null : liveRoundStatsFromCard({
    holeGrid: props.holeGrid, holes: statsHoles, throwsByHole: props.shotStats?.throws ?? props.throwsByHole,
  });
  const roundDetails = [
    h(LiveRoundStats, {
      key: "live-stats", formatLabel: props.formatLabel, holeGrid: props.holeGrid, holes: statsHoles, stats,
      playingDelta: props.playingDelta, playingRating: props.playingRating, putting: props.putting, ratingUsesPdga: props.ratingUsesPdga,
    }),
    !props.offline && h(OptionalWidgetBoundary, { key: "clips" }, h(React.Suspense, { fallback: null }, h(RoundHighlights, { canStar: true, generation: props.clipGeneration, holes: props.holeGrid, putting: props.putting === true }))),
    props.putting ? null : h(HoleStatChips, { key: "hole-stats", chips: holeStatChips(holePlayStats(statsHole, statsRows, ((props.holeGrid || []).find((hole) => hole.current) || {}).score)) }),
    props.showPots ? h(PotsStrip, { key: "pots", pots: props.pots }) : null,
    props.potsAceHint ? h("p", { className: "pots-ace-hint", key: "ace-hint" }, props.potsAceHint) : null,
  ];
  function onQuickLogDisc(pick) {
    if (!props.onSaveShots || !props.shotLedger || !pick) return;
    const currentFix = shotPoint(gps.getShotFix() || gps.fix);
    const row = {
      id: crypto.randomUUID(),
      kind: "throw",
      attempt: "throw",
      outcome: "unknown",
      originLie: "unknown",
      landingLie: "unknown",
      recordedAt: Date.now(),
      ...(currentFix ? { origin: currentFix } : {}),
      ...(pick.id ? { discId: pick.id } : {}),
      ...(pick.label ? { discLabel: pick.label } : {}),
    };
    const nextRows = [...(props.shotLedger.rows || []), row];
    void Promise.resolve(props.onSaveShots(props.shotLedger, nextRows)).then((ok) => {
      if (ok && typeof props.onQuickLogToast === "function") {
        props.onQuickLogToast(`Logged ${pick.label} on Hole ${holeNumber}`);
      }
    });
  }
  const tools = h(RoundTools, {
    ...props, onMarkPin, onMarkTee, key: "round-tools", clipDrafts, measureLabel, measuring, rangeLockOn, getShotFix: gps.getShotFix,
    subscribeFixes: gps.subscribeFixes,
    gpsFix: gps.fix,
    remainingFt: remaining,
    onQuickLogDisc: props.onSaveShots && props.shotLedger ? onQuickLogDisc : null,
    onSubmitMapMark: typeof props.onMapMark === "function" ? onMapMark : null,
    enableGps: gps.enableGps, shotMeasurement: measure?.b ? remainingFt(measure.a, measure.b) : null, wrist, roundDetails,
    onMeasure, onToggleLock, onWrist: () => setWrist(true),
  });
  const finishDock = h(FinishDockBar, {
    key: "finish-dock",
    finish: props.finish,
    dismissed: dismissedFinishHoles,
    onOpenFinish: props.onOpenFinish,
    onJump: (index) => {
      if (shortDock && scoreRegionRef.current) {
        scoreRegionRef.current.scrollTop = 0;
        scoreRegionRef.current.focus({ preventScroll: true });
      }
      props.onJumpHole?.(index);
    },
    onDismiss: (hole) => setDismissedFinishHoles((previous) => ({ ...previous, [hole]: true })),
  });
  const dock = h("div", { className: "score-glove-dock", key: "dock" }, [
    tools,
    h("div", {
      className: "score-glove-scores", key: "scores", ref: scoreRegionRef,
      role: "region", "aria-label": "Player scores", tabIndex: 0,
    }, [
      h(ScorecardBox, { ...props, key: "scorecard", onOpenPad: setPadRow, onScore }),
      h(CtpClaim, { key: "ctp", ctpClaim: props.ctpClaim, onCtpVote: props.onCtpVote }),
      h(FinishCard, { key: "finish", finish: props.finish, onOpenFinish: props.onOpenFinish, onShare: props.onShare }),
      // Every 5th finished casual round on this phone: $1 for the club, or No thanks.
      props.finish && props.finish.locked && props.finish.status === "final" && !props.eventId && props.roundCode
        ? h(React.Suspense, { fallback: null, key: "donate" }, h(RoundDonatePrompt, { roundCode: props.roundCode })) : null,
      shortDock ? finishDock : null,
    ]),
    shortDock ? null : finishDock,
    holeHeader,
  ]);
  const layoutClass = "score-glove-layout" + (solo ? " solo" : "") + " players-" + playerBand;
  return h(React.Fragment, null, [
    wrist ? props.offlineStatus : null,
    wrist && showRecovery ? h(RecoveryStatus, { ...props, key: "wrist-recovery" }) : null,
    wrist ? h(React.Suspense, { fallback: null, key: "wrist" }, h(WristScore, {
      atEnd: props.atEnd,
      atStart: props.atStart,
      courseName: props.courseName,
      hole: props.hole,
      holeMeta: props.holeMeta,
      hud,
      key: "wrist",
      locked: Boolean(props.finish && props.finish.locked),
      putting: props.putting,
      rangeLockOn,
      rows: props.rows,
      onEnableGps: gps.enableGps,
      onExit: () => setWrist(false),
      onNext: props.onNext,
      onOpenPad: setPadRow,
      onPrevious: props.onPrevious,
      onScore,
      onToggleLock,
    })) : h("div", { className: layoutClass + " score-bottom-layout", key: "glove" }, [
      h("div", { className: "score-bottom-course", key: "course" }, [
        weather,
        h("div", { className: "score-glove-stage", key: "stage" }, [
          h("div", { className: "score-stage-status", key: "status" }, status),
          map,
          stats && h(ScoreAdvancedStats, { key: "advanced", stats }),
          h(HoleGrid, { key: "holes", holes: props.holeGrid, onJump: props.onJumpHole, putting: props.putting }),
        ]),
      ]),
      dock,
    ]),
    h(ConfirmScoresSheet, {
      key: "confirm",
      offline: props.offline,
      finish: props.finish,
      finishing: props.finishing,
      holeGrid: props.holeGrid,
      onAgree: props.onAgreeFinish,
      onCloseFinish: props.onCloseFinish,
      onJump: props.onJumpHole,
      putting: props.putting,
    }),
    padRow
      ? h(ScorePad, {
        hole: props.hole,
        key: "pad",
        putting: props.putting,
        row: padRow,
        onClose: () => setPadRow(null),
        onScore,
      })
      : null,
  ]);
}
