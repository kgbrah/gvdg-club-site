import React from "react";
import { ChevronLeft, ChevronRight, Copy, Pause, Play, Trophy } from "lucide-react";

import { WatchSharingDetails } from "./round-sharing.js";
import { spectatorUpdateAge } from "./spectator-transport.js";
import { HoleMap } from "../shared/hole-map.js";
import { HOLE_MAP_WATCH_SIZE } from "../shared/hole-map-model.js";
import { preloadRoundMaps } from "../shared/satellite-preload.js";
import { PotsStrip } from "./pots-strip.js";
import { WeatherStrip } from "./weather-strip.js";
import { LeaderboardTable, soloKarmaKey } from "./leaderboard-sheet.js";
import {
  watchFollowOptions,
  watchFollowPlayer,
  watchHoleScoreChips,
  watchHoleThrows,
  watchMatchCards,
  watchReplayCaption,
  watchReplayDelayMs,
  watchReplayHole,
  watchReplayIsScoreStep,
  watchReplayPlayers,
  watchReplayStepCount,
  watchReplayVisibleThrows,
  watchScoreSignature,
  watchStrokeHoleChips,
  watchPuttingStationChips,
  scoreMixRows,
} from "./score-view-model.js";
import { RoundHighlights, useThrowClips } from "./throw-film-gallery.js";
import { RoundTalk } from "./round-talk.js";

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

function WatchTeeSign(props) {
  if (!props.teeSign) return null;
  const style = props.teeSign.highlightColor ? { boxShadow: `0 0 0 3px ${props.teeSign.highlightColor}` } : undefined;
  return h("div", { className: "card tee-sign-card", key: "tee-sign", style }, [
    h("img", {
      alt: props.teeSign.alt,
      height: 400,
      key: "image",
      loading: "lazy",
      src: props.teeSign.src,
      width: 640,
    }),
    h("div", { className: "tee-sign-caption", key: "caption" }, [
      h("span", { key: "label" }, "Tee sign"),
      h("span", { key: "hole" }, `Hole ${props.teeSign.hole}`),
    ]),
  ]);
}

function WatchHoleChips({ chips }) {
  if (!chips || !chips.length) return null;
  return h("div", { className: "watch-hole-chips", key: "chips" }, chips.map((chip) =>
    h("span", {
      className: "watch-hole-chip " + (chip.result || "") + " " + (chip.className || ""),
      key: chip.key,
    }, [
      h("span", { key: "name" }, chip.name),
      h("span", { className: "rel " + (chip.className || ""), key: "score" }, chip.label ? chip.strokes + " " + chip.label : chip.strokes),
    ]),
  ));
}

function WatchStrokeStrip({ chips, label }) {
  if (!chips || !chips.length) return null;
  return h("div", { className: "card watch-stroke-strip", key: "stroke" }, [
    h("span", { className: "muted", key: "label" }, label || "Thru this hole"),
    h(WatchHoleChips, { chips, key: "chips" }),
  ]);
}

function WatchMatchCards({ cards }) {
  if (!cards || !cards.length) return null;
  return h("div", { className: "watch-match-list", key: "matches" }, cards.map((card) =>
    h("div", { className: "card watch-match-card", key: card.key }, [
      h("div", { className: "watch-match-head", key: "head" }, [
        h("strong", { key: "title" }, card.title),
        h("span", { className: "watch-match-status", key: "status" }, card.status),
      ]),
      h("p", { className: "muted watch-match-thru", key: "thru" }, "Thru " + card.thru),
      card.chips.length
        ? h(WatchHoleChips, { chips: card.chips, key: "chips" })
        : h("p", { className: "muted", key: "empty" }, "No score this hole yet"),
    ]),
  ));
}

function WatchMix({ holes, player }) {
  const rows = scoreMixRows(holes, player && player.scores);
  if (!rows.length) return null;
  const label = rows.map((row) => row.label + " " + row.mine.hit).join(", ");
  return h("div", {
    "aria-label": label,
    className: "live-stats-mix watch-mix",
    key: "mix",
    role: "img",
  }, rows.map((row) =>
    h("span", {
      className: "live-stats-mix-seg tone-" + row.tone,
      key: row.id,
      style: { flexGrow: row.mine.hit },
      title: row.label + " " + row.mine.hit,
    }),
  ));
}

function WatchFollowBar({ options, follow, pinned, onPin }) {
  if (!follow && !(options && options.length)) return null;
  return h("div", { className: "watch-follow", key: "follow" }, [
    h("p", { className: "watch-follow-label", key: "label" }, follow ? follow.name + "'s lies" : "Marked lies"),
    options && options.length > 1
      ? h("div", { className: "watch-follow-chips", key: "chips", role: "group", "aria-label": "Follow player lies" },
        options.map((row) => h("button", {
          "aria-pressed": follow && follow.index === row.index ? "true" : "false",
          className: "watch-follow-chip" + (follow && follow.index === row.index ? " is-active" : ""),
          key: row.index,
          type: "button",
          onClick: () => onPin(pinned === row.index ? null : row.index),
        }, row.name)))
      : null,
  ]);
}

function WatchReplayBar({ caption, playing, onPlay, onPrevHole, onPrevThrow, onNextThrow, onNextHole }) {
  return h("div", { className: "watch-replay", key: "replay" }, [
    h("p", { className: "watch-replay-caption", key: "caption" }, caption || "Replay"),
    h("div", { className: "watch-replay-controls", key: "controls", role: "group", "aria-label": "Replay throws" }, [
      h("button", { "aria-label": "Previous hole", className: "watch-replay-btn", key: "prev-hole", type: "button", onClick: onPrevHole }, icon(ChevronLeft)),
      h("button", { "aria-label": "Previous throw", className: "watch-replay-btn", key: "prev-throw", type: "button", onClick: onPrevThrow }, "Prev"),
      h("button", {
        "aria-label": playing ? "Pause replay" : "Play replay",
        "aria-pressed": playing ? "true" : "false",
        className: "watch-replay-btn watch-replay-play",
        key: "play",
        type: "button",
        onClick: onPlay,
      }, [icon(playing ? Pause : Play), playing ? " Pause" : " Play"]),
      h("button", { "aria-label": "Next throw", className: "watch-replay-btn", key: "next-throw", type: "button", onClick: onNextThrow }, "Next"),
      h("button", { "aria-label": "Next hole", className: "watch-replay-btn", key: "next-hole", type: "button", onClick: onNextHole }, icon(ChevronRight)),
    ]),
  ]);
}

function WatchHoles(props) {
  const replay = props.status === "final";
  const holes = React.useMemo(() => (Array.isArray(props.holes) ? props.holes : []), [props.holes]);
  const liveIndex = holes.length
    ? Math.min(Math.max(0, Number(props.activeHoleIndex) || 0), holes.length - 1)
    : 0;
  const [manualIndex, setManualIndex] = React.useState(replay ? 0 : liveIndex);
  const [followLive, setFollowLive] = React.useState(!replay);
  const [handledFocusKey, setHandledFocusKey] = React.useState(null);
  const focusKey = props.focus
    ? (props.focus.token ?? `${props.focus.hole ?? ""}:${props.focus.playerIndex ?? ""}`)
    : null;
  const focusHole = props.focus?.hole ?? null;
  const focusPlayerIndex = props.focus?.playerIndex ?? null;
  const focusHoleIdx = focusHole != null ? holes.findIndex((hole) => hole && hole.hole === focusHole) : -1;
  const replayRoster = replay ? watchReplayPlayers(props.scorePlayers) : [];
  const [pinnedState, setPinnedState] = React.useState(replay && replayRoster[0] ? replayRoster[0].index : null);
  const [playing, setPlaying] = React.useState(replay);
  const pendingFocus = focusKey != null && focusKey !== handledFocusKey;
  if (pendingFocus) {
    setHandledFocusKey(focusKey);
    if (focusHoleIdx >= 0) {
      setFollowLive(false);
      setManualIndex(focusHoleIdx);
      setPlaying(false);
    }
    if (focusPlayerIndex != null) setPinnedState(focusPlayerIndex);
  }
  const index = followLive ? liveIndex : manualIndex;
  const safeIndex = holes.length ? Math.min(Math.max(0, index), holes.length - 1) : 0;
  const setIndex = (next) => setManualIndex(next);
  const pinned = pinnedState;
  const setPinned = (next) => setPinnedState(next);
  const selected = holes[safeIndex] || null;
  const follow = selected
    ? watchFollowPlayer({
      followIndex: pinned,
      hole: selected.hole,
      players: props.scorePlayers,
    })
    : null;
  const followIndex = follow?.index ?? null;
  const selectedHole = selected?.hole ?? null;
  const scopeKey = `${followIndex}:${selectedHole}:${pendingFocus ? focusKey : ""}`;
  const [stepState, setStepState] = React.useState({ scope: "", value: 0 });
  const step = stepState.scope === scopeKey ? stepState.value : 0;
  const setStep = (next) => setStepState((prev) => ({
    scope: scopeKey,
    value: typeof next === "function" ? next(prev.scope === scopeKey ? prev.value : 0) : next,
  }));
  const [scoreFlightState, setScoreFlightState] = React.useState({ scope: "", value: 0 });
  const scoreFlight = scoreFlightState.scope === scopeKey ? scoreFlightState.value : 0;
  const setScoreFlight = (next) => setScoreFlightState((prev) => ({
    scope: scopeKey,
    value: typeof next === "function" ? next(prev.scope === scopeKey ? prev.value : 0) : next,
  }));
  const scoreSigRef = React.useRef({ scope: "", sig: "" });
  const followOptions = replay
    ? replayRoster
    : (selected ? watchFollowOptions({ hole: selected.hole, players: props.scorePlayers }) : []);
  const plan = replay ? watchReplayHole({ player: follow, hole: selected }) : null;
  const stepMax = watchReplayStepCount(plan);
  const safeStep = Math.max(0, Math.min(step, stepMax - 1));
  const followThrows = replay
    ? watchReplayVisibleThrows(plan, safeStep)
    : (follow && selected ? watchHoleThrows(follow, selected.hole) : []);
  const scoreSig = selected ? watchScoreSignature(follow, selected.hole) : "";
  React.useEffect(() => {
    if (replay) return;
    if (scoreSigRef.current.scope !== scopeKey) {
      scoreSigRef.current = { scope: scopeKey, sig: scoreSig };
      return;
    }
    const prev = scoreSigRef.current.sig;
    scoreSigRef.current.sig = scoreSig;
    if (!prev) return;
    const prevStrokes = prev.slice(prev.indexOf(":") + 1);
    const nextStrokes = scoreSig.slice(scoreSig.indexOf(":") + 1);
    if (nextStrokes && nextStrokes !== prevStrokes) setScoreFlightState((cur) => ({ scope: scopeKey, value: (cur.scope === scopeKey ? cur.value : 0) + 1 }));
  }, [replay, scoreSig, scopeKey]);
  const scoreStep = replay && watchReplayIsScoreStep(plan, safeStep);
  const scoreStepFlightRef = React.useRef("");
  React.useEffect(() => {
    if (!replay || !scoreStep) return;
    const key = `${scopeKey}:${safeStep}`;
    if (scoreStepFlightRef.current === key) return;
    scoreStepFlightRef.current = key;
    setScoreFlightState((cur) => ({ scope: scopeKey, value: (cur.scope === scopeKey ? cur.value : 0) + 1 }));
  }, [replay, scoreStep, scopeKey, safeStep]);
  const planDelay = replay && playing && plan ? watchReplayDelayMs(plan, safeStep) : null;
  React.useEffect(() => {
    if (planDelay == null) return;
    const id = setTimeout(() => {
      if (safeStep < stepMax - 1) {
        setStepState({ scope: scopeKey, value: safeStep + 1 });
        return;
      }
      if (safeIndex < holes.length - 1) {
        setFollowLive(false);
        setManualIndex(safeIndex + 1);
        setStepState({ scope: "", value: 0 });
        return;
      }
      setPlaying(false);
    }, planDelay);
    return () => clearTimeout(id);
  }, [planDelay, safeStep, stepMax, safeIndex, holes.length, scopeKey]);
  React.useEffect(() => {
    if (props.isPutting) return undefined;
    preloadRoundMaps(holes, {
      activeIndex: safeIndex,
      all: true,
      ahead: 2,
      size: HOLE_MAP_WATCH_SIZE,
    });
    return undefined;
  }, [holes, props.isPutting, safeIndex]);
  if (!selected) return null;
  const mapPlayers = props.isMatchplay
    ? props.players
    : watchHoleScoreChips({
      hole: selected.hole,
      locations: props.players,
      par: selected.par,
      players: props.scorePlayers,
      scoreTargets: props.scoreTargets,
    });
  const putting = props.isPutting === true;
  const strokeChips = props.isMatchplay
    ? []
    : putting
      ? watchPuttingStationChips({
        hole: selected.hole,
        par: selected.par,
        players: props.scorePlayers,
        scoreTargets: props.scoreTargets,
      })
      : watchStrokeHoleChips({
        hole: selected.hole,
        par: selected.par,
        players: props.scorePlayers,
        scoreTargets: props.scoreTargets,
      });
  const matchCards = props.isMatchplay
    ? watchMatchCards({
      hole: selected.hole,
      par: selected.par,
      players: props.scorePlayers,
      scoreTargets: props.scoreTargets,
      standings: props.standings,
    })
    : [];

  const bits = putting
    ? [selected.distance_ft ? selected.distance_ft + " ft" : "Station " + selected.hole, selected.par != null ? selected.par + " putts" : ""].filter(Boolean)
    : [`Hole ${selected.hole}`];
  if (!putting && selected.par != null) bits.push(`Par ${selected.par}`);
  if (!putting && selected.distance_ft != null) bits.push(`${selected.distance_ft} ft`);

  function goHole(nextIndex) {
    if (!holes.length) return;
    const bounded = Math.max(0, Math.min(nextIndex, holes.length - 1));
    setFollowLive(false);
    setIndex(bounded);
    setStep(0);
  }

  function goThrow(delta) {
    setPlaying(false);
    if (delta < 0 && safeStep <= 0) {
      if (safeIndex > 0) goHole(safeIndex - 1);
      return;
    }
    if (delta > 0 && safeStep >= stepMax - 1) {
      if (safeIndex < holes.length - 1) goHole(safeIndex + 1);
      return;
    }
    setStep(safeStep + delta);
  }

  return h("div", { className: "watch-holes", key: "holes" }, [
    replay && !putting
      ? h(WatchReplayBar, {
        caption: watchReplayCaption(plan, safeStep),
        key: "replay",
        playing,
        onPlay: () => setPlaying((value) => !value),
        onPrevHole: () => goHole(safeIndex - 1),
        onPrevThrow: () => goThrow(-1),
        onNextThrow: () => goThrow(1),
        onNextHole: () => goHole(safeIndex + 1),
      })
      : h("div", { className: "watch-hole-heading", key: "meta" }, [
        h("p", { className: "watch-hole-meta", key: "selected" }, bits.join(" · ")),
        h("button", { type: "button", className: "btn secondary", key: "follow-live", "aria-pressed": followLive, onClick: () => setFollowLive((previous) => !previous) }, "Follow live"),
      ]),
    replay && !putting ? h("p", { className: "watch-hole-meta", key: "replay-hole" }, bits.join(" · ")) : null,
    h("div", { className: "watch-pick-hole", key: "picker" }, [

      h("div", { className: "holegrid", key: "grid", role: "group", "aria-label": putting ? "Stations" : "Pick a hole" }, holes.map((hole, holeIndex) => {
        const distance = Number(hole && hole.distance_ft);
        const stationLabel = Number.isFinite(distance) && distance > 0 ? String(distance) : String(hole.hole);
        return h("button", {
          "aria-label": putting ? (Number.isFinite(distance) && distance > 0 ? distance + " ft" : "Station " + hole.hole) : `Hole ${hole.hole}`,
          "aria-pressed": holeIndex === safeIndex,
          className: holeIndex === safeIndex ? "cur" : "",
          key: hole.hole,
          type: "button",
          onClick: () => {
            setFollowLive(!replay && holeIndex === liveIndex);
            setIndex(holeIndex);
            setStep(0);
            setPlaying(false);
          },
        }, putting ? stationLabel : String(hole.hole));
      })),
    ]),
    putting ? null : h(WatchFollowBar, {
      follow,
      key: "follow",
      options: followOptions,
      pinned,
      onPin: (value) => {
        setPinned(value);
        setStep(0);
      },
    }),
    putting ? null : h(HoleMap, {
      discColor: follow && follow.discColor,
      hole: selected,
      key: "map",
      large: true,
      layoutId: props.layoutId,
      players: mapPlayers,
      scoreFlight,
      throwGroups: replay
        ? [{ active: true, key: follow ? follow.index : "replay", throws: followThrows }]
        : followOptions.map((row) => ({
          active: Boolean(follow && follow.index === row.index),
          key: row.index,
          throws: row.throws,
        })),
      throws: followThrows,
      throwsKey: (follow ? follow.index : "none") + (replay ? ":replay" : ""),
      udiscCourseId: props.udiscCourseId,
      windFromDeg: props.windFromDeg,
    }),
    putting ? null : h(WatchMix, { holes, key: "mix", player: follow }),
    props.isMatchplay ? h(WatchMatchCards, { cards: matchCards, key: "matches" }) : h(WatchStrokeStrip, { chips: strokeChips, key: "stroke", label: putting ? "This station" : "Thru this hole" }),
    putting ? null : h(WatchTeeSign, { key: "sign", teeSign: selected.teeSign }),
  ]);
}

function WatchConnection({ phase, updatedAt, receivedAt, onReconnect }) {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);
  const age = spectatorUpdateAge(updatedAt || receivedAt, now);
  const labels = { connecting: "Connecting", live: "Live", reconnecting: "Reconnecting", stale: "Updates paused", final: "Final", unavailable: "Unavailable" };
  return h(React.Fragment, null, [
    h("div", { className: "watch-banner", key: "banner" }, [
      h("span", { className: "lb-conn", key: "connection", role: "status", "data-phase": phase }, [
        h("span", { "aria-hidden": "true", className: "live-dot" + (phase === "live" ? "" : " is-final"), key: "dot" }),
        labels[phase] || labels.connecting,
      ]),
      age ? h("span", { className: "muted watch-meta", key: "age" }, "Last update " + age) : null,
    ]),
    phase === "unavailable" ? h("p", { className: "muted watch-meta", key: "denied" }, "The round is unavailable with this link. Ask the round creator for a current watch link.") : null,
    (phase === "stale" || phase === "reconnecting" || phase === "unavailable") ? h("div", { className: "watch-actions", key: "retry" },
      h("button", { className: "btn secondary", type: "button", onClick: onReconnect }, "Try again")) : null,
  ]);
}

export function WatchView(props) {
  const standings = Array.isArray(props.standings) ? props.standings : [];
  const [manageClips, setManageClips] = React.useState(false);
  const showingPrivate = props.canManageClips && manageClips;
  const film = useThrowClips({ spectator: !showingPrivate, enabled: props.hasSnapshot, generation: props.generation });
  const [focus, setFocus] = React.useState(null);
  function focusHole(holeNumber, standing) {
    const indexes = standing && Array.isArray(standing.playerIndexes) ? standing.playerIndexes : [];
    setFocus({
      hole: holeNumber,
      playerIndex: indexes.length ? indexes[0] : null,
      token: Date.now(),
    });
    const map = typeof document !== "undefined" ? document.querySelector(".watch-holes") : null;
    if (map && typeof map.scrollIntoView === "function") map.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  return h("div", { className: "watch-view", "data-react-live-watch": props.status || "live" }, [
    h("div", { className: "watch-overview", key: "overview" }, [
      h(WatchConnection, { phase: props.connection, receivedAt: props.receivedAt, updatedAt: props.updatedAt, onReconnect: props.onReconnect, key: "connection" }),
      props.onCopyLink ? h("button", { className: "btn secondary watch-copy", key: "copy", type: "button", onClick: props.onCopyLink }, [
        icon(Copy), "Copy watch link",
      ]) : null,
    ]),
    !props.hasSnapshot ? null : h("div", { className: "watch-layout", key: props.generation || "snapshot" }, [
      h("div", { className: "watch-media", key: "media" }, [
        props.canManageClips ? h("button", { className: "btn secondary watch-manage-clips", "aria-pressed": Boolean(showingPrivate), key: "clips", type: "button", onClick: () => setManageClips((value) => !value) },
          showingPrivate ? "Hide my private clips" : "Manage my clips") : null,
        h(RoundHighlights, { holes: props.holes, key: "highlights", film, canStar: Boolean(showingPrivate), putting: props.isPutting === true }),
        showingPrivate && !film.clips.some((clip) => clip.canManage) ? h("p", { className: "muted watch-meta", key: "nothing" }, "Your uploaded clips will appear here.") : null,
        h(RoundTalk, {
          key: "talk",
          live: props.status !== "final",
          players: standings.map((standing) => standing && (standing.name || standing.label)).filter(Boolean),
          karmaKeys: Object.fromEntries(standings.filter((standing) => standing && (standing.name || standing.label))
            .map((standing) => [standing.name || standing.label, soloKarmaKey(standing)])),
          viewer: "watch",
        }),
      ]),
      h(WatchHoles, {
        activeHoleIndex: props.activeHoleIndex, focus, holes: props.holes, isMatchplay: props.isMatchplay,
        isPutting: props.isPutting, key: "holes", players: props.playerLocations, scorePlayers: props.players,
        scoreTargets: props.scoreTargets, standings, status: props.status, udiscCourseId: props.udiscCourseId,
        windFromDeg: props.windFromDeg,
      }),
      h("div", { className: "watch-results", key: "results" }, [
        props.showPots ? h(PotsStrip, { key: "pots", pots: props.pots }) : null,
        h("div", { className: "card watch-leaderboard", key: "board" }, [
          h("h2", { className: "section", key: "title" }, [icon(Trophy), props.status === "final" ? " Final leaderboard" : " Live leaderboard"]),
          h(LeaderboardTable, {
            clipApi: film.api, clipHoles: props.holes, clipGeneration: props.generation, clips: film.clips,
            isDoubles: props.isDoubles, isMatchplay: props.isMatchplay, isPutting: props.isPutting, key: "table",
            relClass: props.relClass, relText: props.relText, standings, status: props.status, onHole: focusHole,
          }),
        ]),
        props.roundSharingApi ? h(WatchSharingDetails, { api: props.roundSharingApi, key: "sharing", onCopyWatch: props.onOwnerCopyWatch }) : null,
        props.showWeather ? h(WeatherStrip, { key: "weather", title: "Round weather", weather: props.weather }) : null,
      ]),
    ]),
  ]);
}
