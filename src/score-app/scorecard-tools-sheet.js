import React from "react";
import { createPortal } from "react-dom";
import { BookOpen, ClipboardList, Disc3, Eye, Flag, HandHeart, Link2, ListChecks, Lock, Ruler, Search, Settings2, Share2, UserPlus, Watch } from "lucide-react";

import { useAccessibleDialog } from "../shared/a11y.js";
import { caddieTagLabel, holeHasCaddieInfo, sanitizeCaddieTags } from "../shared/caddie-book.js";
import { formatElevationSummary } from "../shared/hole-elevation.js";
import { FieldTestToolSwitch } from "./field-test-chip.js";
import { ScorecardOwner } from "./scorecard-pad.js";
import { ShotLedgerPanel } from "./shot-ledger-view.js";

const PinSurveyPanel = React.lazy(() => import("./pin-survey-panel.js").then((m) => ({ default: m.PinSurveyPanel })));
const BagCaddiePanel = React.lazy(() => import("./bag-caddie-panel.js").then((m) => ({ default: m.BagCaddiePanel })));

const ThrowFilm = React.lazy(() => import("./throw-film.js").then((m) => ({ default: m.ThrowFilm })));
const RoundTalk = React.lazy(() => import("./round-talk.js").then((m) => ({ default: m.RoundTalk })));
const RoundSharing = React.lazy(() => import("./round-sharing.js").then((m) => ({ default: m.RoundSharing })));
const WatchSharingDetails = React.lazy(() => import("./round-sharing.js").then((m) => ({ default: m.WatchSharingDetails })));
const WatchPairing = React.lazy(() => import("./watch-pairing.js").then((m) => ({ default: m.WatchPairing })));
const PhoneActivityPairing = React.lazy(() => import("../shared/phone-activity-view.js").then((m) => ({ default: m.PhoneActivityPairing })));
const CourseConditionReportPanel = React.lazy(() => import("./course-condition-dialog.js").then((m) => ({ default: m.CourseConditionReportPanel })));

const h = React.createElement;

class OptionalToolBoundary extends React.Component {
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

function icon(Icon) {
  return h(Icon, {
    key: "icon",
    size: 16,
    strokeWidth: 2.4,
    "aria-hidden": "true",
    focusable: "false",
  });
}

/** Lost & Found's post form with this course and hole filled in, and a way back to this round. */
export function lostFoundHref(kind, { courseId, hole, here }) {
  const params = new URLSearchParams();
  const course = Number(courseId);
  if (Number.isInteger(course) && course > 0) {
    params.set("course", String(course));
    const number = Number(hole);
    if (Number.isInteger(number) && number >= 1 && number <= 40) params.set("hole", String(number));
  }
  params.set("from", "score");
  const back = String(here || "");
  params.set("return", /^score\.html(?:[?#]|$)/.test(back) ? back : "score.html");
  return "lost-found.html#new/" + (kind === "lost" ? "lost" : "found") + "?" + params.toString();
}

function LostFoundTools(props) {
  const here = typeof location === "undefined" ? "score.html" : (location.pathname.split("/").pop() || "score.html") + location.search + location.hash;
  const where = { courseId: props.lostFoundCourseId, hole: props.hole && props.hole.hole, here };
  return h("div", { className: "round-tools-direct round-tools-lost-found", role: "group", "aria-label": "Lost & Found" },
    h("a", { className: "btn secondary", href: lostFoundHref("found", where), "data-round-lost-found": "found" }, icon(HandHeart), "Found a disc"),
    h("a", { className: "btn secondary", href: lostFoundHref("lost", where), "data-round-lost-found": "lost" }, icon(Search), "Lost a disc"));
}

export function RoundToolActions(props) {
  const showManage = Boolean(props.show);
  const [copied, setCopied] = React.useState(false);
  function copyWatch() {
    if (typeof props.onWatchShare === "function") props.onWatchShare();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }
  return h("div", { className: "score-glove-tools", key: "round-tools" }, [
    props.onShare && h(
      "button",
      {
        "aria-label": "Share scorecard",
        className: "score-glove-tool",
        key: "share",
        title: "Share scorecard",
        type: "button",
        onClick: props.onShare,
      },
      [icon(Share2), h("span", { key: "label" }, "Share")],
    ),
    props.onShareCode
      ? h("button", {
        "aria-label": "Invite to score",
        className: "score-glove-tool" + (copied ? " active" : ""),
        key: "invite",
        title: "Invite to score",
        type: "button",
        onClick: () => {
          props.onShareCode();
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        },
      }, [
        icon(Link2),
        h("span", { key: "label" }, copied ? "Shared" : "Invite"),
      ])
      : props.onWatchShare
      ? h("button", {
        "aria-label": "Copy watch link",
        className: "score-glove-tool" + (copied ? " active" : ""),
        key: "watch",
        title: "Copy watch link",
        type: "button",
        onClick: copyWatch,
      }, [
        icon(Link2),
        h("span", { key: "label" }, copied ? "Copied" : "Copy link"),
      ])
      : null,
    showManage
      ? h(
        "button",
        {
          "aria-label": "Add player",
          className: "score-glove-tool",
          key: "add",
          title: "Add player",
          type: "button",
          onClick: props.onAddPlayer,
        },
        [icon(UserPlus), h("span", { key: "label" }, "Add")],
      )
      : null,
    !props.putting && h(
      "button",
      {
        "aria-label": props.measureLabel || "Measure",
        "aria-pressed": props.measuring ? "true" : "false",
        className: "score-glove-tool" + (props.measuring ? " active" : ""),
        key: "measure",
        title: props.measureLabel || "Measure",
        type: "button",
        onClick: props.onMeasure,
      },
      [icon(Ruler), h("span", { key: "label" }, props.measureLabel || "Measure")],
    ),
    h(
      "button",
      {
        "aria-label": "Open wrist layout",
        "aria-pressed": props.wrist ? "true" : "false",
        className: "score-glove-tool" + (props.wrist ? " active" : ""),
        key: "wrist",
        title: "Wrist layout",
        type: "button",
        onClick: props.onWrist,
      },
      [icon(Watch), h("span", { key: "label" }, "Wrist layout")],
    ),
    h(
      "button",
      {
        "aria-label": props.rangeLockOn ? "Distance alerts on" : "Turn on distance alerts",
        "aria-pressed": props.rangeLockOn ? "true" : "false",
        className: "score-glove-tool" + (props.rangeLockOn ? " active" : ""),
        key: "lock",
        title: "Distance alerts",
        type: "button",
        onClick: props.onToggleLock,
      },
      [icon(Lock), h("span", { key: "label" }, props.rangeLockOn ? "Distance alerts on" : "Distance alerts")],
    ),
    showManage
      ? h("button", { className: "score-glove-tool", key: "manage", type: "button", onClick: props.onManagePlayers }, [
        icon(Settings2),
        h("span", { key: "label" }, "Manage"),
      ])
      : null,
  ]);
}

const PANEL_TITLES = {
  sharing: "Share watch link",
  details: "Round details",
  condition: "Report course condition",
  "bag-caddie": "Bag caddie",
  "caddie-book": "Caddie book",
  "survey-tee": "Calibrate tee pad",
  "survey-pin": "Calibrate basket",
  main: "Round tools",
};

function holeHasElevation(hole) {
  return formatElevationSummary(hole?.elevation_delta_ft, hole?.distance_ft) != null;
}

function CaddieBookPanel({ holes, currentHole, onBack }) {
  const rows = (Array.isArray(holes) ? holes : []).filter((hole) => holeHasCaddieInfo(hole) || holeHasElevation(hole));
  const sorted = rows.slice().sort((a, b) => {
    const aCur = Number(a.hole) === Number(currentHole) ? 0 : 1;
    const bCur = Number(b.hole) === Number(currentHole) ? 0 : 1;
    return aCur - bCur || Number(a.hole) - Number(b.hole);
  });
  return h("div", { className: "caddie-book-panel", "data-caddie-book": "" }, [
    sorted.length
      ? sorted.map((hole) => {
        const tags = sanitizeCaddieTags(hole.caddie_tags);
        const elev = formatElevationSummary(hole.elevation_delta_ft, hole.distance_ft);
        const isCurrent = Number(hole.hole) === Number(currentHole);
        return h("article", { className: "caddie-book-hole" + (isCurrent ? " is-current" : ""), key: hole.hole }, [
          h("div", { className: "caddie-book-head", key: "head" }, [
            h("strong", { key: "h" }, `Hole ${hole.hole}`),
            h("span", { className: "muted", key: "m" }, [
              hole.par != null ? `Par ${hole.par}` : "",
              hole.distance_ft ? `${hole.distance_ft} ft` : "",
              elev ? `${elev.shortText}${elev.playsLikeText ? ` (${elev.playsLikeText})` : ""}` : "",
            ].filter(Boolean).join(" · ")),
          ]),
          tags.length ? h("div", { className: "hole-caddie-tags", key: "tags" }, tags.map((tag) => h("span", {
            className: "caddie-tag" + (tag === "ob" || tag === "mando" || tag === "hazard" ? " is-ob" : ""),
            key: tag,
          }, caddieTagLabel(tag)))) : null,
          hole.caddie_note ? h("p", { className: "hole-caddie-note", key: "note" }, hole.caddie_note) : null,
        ]);
      })
      : h("p", { className: "muted", key: "empty" }, "No hole OB notes or elevation data on this layout yet."),
    h("button", { className: "btn secondary", key: "back", onClick: onBack, type: "button" }, "Back to round tools"),
  ]);
}

function RoundToolsQuickBar({ props, openSharing, openBagCaddie, openTools }) {
  const rows = Array.isArray(props.rows) ? props.rows : [];
  const players = rows.map((row) => row && row.label).filter(Boolean);
  const karmaKeys = Object.fromEntries(rows.filter((row) => row && row.label).map((row) => [row.label, row.karmaKey || ""]));
  const viewerName = (rows.find((row) => row && row.isMe) || {}).label || "";
  const live = props.status !== "final" && !(props.finish && props.finish.status === "final");
  const hasBag = !props.putting && Array.isArray(props.bagDiscs) && props.bagDiscs.length > 0;
  return h("div", { className: "score-glove-tools round-quick-tools" },
    h(OptionalToolBoundary, { key: "film" }, h(React.Suspense, { fallback: null }, h(ThrowFilm, { hole: props.hole, offline: props.offline, putting: props.putting, recovery: props.clipDrafts, rows: props.rows, offlineRows: props.clipRows }))),
    hasBag && h("button", {
      type: "button", className: "score-glove-tool", "aria-label": "Bag caddie", "aria-haspopup": "dialog",
      onClick: openBagCaddie,
    }, icon(Disc3), h("span", null, "Caddie")),
    (props.roundSharingApi || props.onWatchShare) && h("button", {
      type: "button", className: "score-glove-tool", "aria-label": "Share watch link",
      "aria-haspopup": props.roundSharingApi ? "dialog" : undefined, onClick: openSharing,
    }, icon(Eye), h("span", null, "Watch link")),
    !props.offline && h(OptionalToolBoundary, { key: "talk" }, h(React.Suspense, { fallback: null }, h(RoundTalk, {
      inline: true, key: "talk", live, players, karmaKeys, viewer: "card", viewerName,
    }))),
    h("button", { type: "button", className: "score-glove-tool", "aria-label": "Round tools", "aria-haspopup": "dialog", onClick: openTools },
      icon(Settings2), h("span", null, "Tools")),
  );
}

function RoundToolsMainMenu({ props, detailsButton, ledgerButton, conditionButton, bagButton, caddieButton, teeButton, pinButton, showPanel, closeThen, openLedger }) {
  const hasCaddieBook = !props.putting && Array.isArray(props.holes) && props.holes.some((hole) => holeHasCaddieInfo(hole) || holeHasElevation(hole));
  return h(React.Fragment, null,
    props.roundSharingApi && h(WatchSharingDetails, { api: props.roundSharingApi, onCopyWatch: props.onCopyWatch }),
    h("div", { className: "round-tools-direct" },
      h("button", { type: "button", ref: detailsButton, className: "btn secondary", onClick: () => showPanel("details") },
        icon(ListChecks), "Round details"),
      !props.putting && h("button", { type: "button", ref: bagButton, className: "btn secondary", onClick: () => showPanel("bag-caddie") },
        icon(Disc3), "Bag caddie"),
      hasCaddieBook && h("button", { type: "button", ref: caddieButton, className: "btn secondary", onClick: () => showPanel("caddie-book") },
        icon(BookOpen), "Caddie book"),
      props.onFullScorecard && h("button", { type: "button", className: "btn secondary", onClick: closeThen(props.onFullScorecard) },
        icon(ClipboardList), "Full scorecard"),
      props.shotLedger && h("button", { type: "button", ref: ledgerButton, className: "btn secondary", onClick: openLedger },
        icon(ListChecks), "Shot details"),
      !props.offline && props.courseConditionApi && props.courseId && h("button", {
        type: "button", ref: conditionButton, className: "btn secondary", "data-round-report-condition": "true",
        onClick: () => showPanel("condition"),
      }, icon(Flag), "Report condition")),
    h(ScorecardOwner, props),
    h(LostFoundTools, props),
    (props.onMarkTee || props.onMarkPin) && h("div", { className: "round-tools-direct", role: "group", "aria-label": "Survey this hole" },
      props.onMarkTee && h("button", {
        type: "button", ref: teeButton, className: "btn secondary",
        onClick: () => (props.onSubmitMapMark ? showPanel("survey-tee") : closeThen(props.onMarkTee)()),
      }, "Mark tee"),
      props.onMarkPin && h("button", {
        type: "button", ref: pinButton, className: "btn secondary",
        onClick: () => (props.onSubmitMapMark ? showPanel("survey-pin") : closeThen(props.onMarkPin)()),
      }, "Mark pin")),
    props.teeOrderHint && h("details", { className: "round-tools-tee-order" },
      h("summary", null, "Tee order"), h("p", null, props.teeOrderHint)),
    h(RoundToolActions, {
      ...props,
      onMeasure: closeThen(props.onMeasure), onWrist: closeThen(props.onWrist),
      onAddPlayer: closeThen(props.onAddPlayer), onManagePlayers: closeThen(props.onManagePlayers),
    }),
    props.watchApi && h(WatchPairing, { api: props.watchApi, roundCode: props.roundCode, eventId: props.eventId }),
    props.phoneActivityApi && h(PhoneActivityPairing, { api: props.phoneActivityApi, ownerId: props.phoneOwnerId, roundCode: props.roundCode, eventId: props.eventId }),
    h(FieldTestToolSwitch),
    h("p", { className: "muted round-tools-note" }, props.offline
      ? "Scores, lies, shots, and clips are saved on this device. Finished rounds can upload to your personal archive."
      : "Saved scores, lies, and shots sync when connected. Watch pairing and sharing need internet. Distance alerts update while this screen stays active.")
  );
}

function RoundToolsPanelBody({ panel, props, detailsButton, ledgerButton, conditionButton, bagButton, caddieButton, teeButton, pinButton, showPanel, backToMain, close, closeThen, openLedger }) {
  if (panel === "sharing") return h(RoundSharing, { api: props.roundSharingApi, onCopyWatch: props.onCopyWatch });
  if (panel === "bag-caddie") {
    return h(BagCaddiePanel, {
      bagDiscs: props.bagDiscs,
      bagThrowGroups: props.bagThrowGroups,
      gpsFix: props.gpsFix,
      hole: props.hole,
      remainingFt: props.remainingFt,
      weather: props.weather,
      onQuickLogDisc: props.onQuickLogDisc ? (pick) => { close(); props.onQuickLogDisc(pick); } : null,
      onBack: () => backToMain(bagButton),
    });
  }
  if (panel === "caddie-book") {
    return h(CaddieBookPanel, {
      holes: props.holes,
      currentHole: props.hole?.hole,
      onBack: () => backToMain(caddieButton),
    });
  }
  if (panel === "survey-tee" || panel === "survey-pin") {
    const kind = panel === "survey-tee" ? "tee" : "target";
    const backRef = kind === "tee" ? teeButton : pinButton;
    return h(PinSurveyPanel, {
      key: `${panel}:${props.hole?.hole}`,
      kind,
      holeNumber: props.hole?.hole,
      subscribeFixes: props.subscribeFixes,
      getShotFix: props.getShotFix,
      enableGps: props.enableGps,
      onBack: () => backToMain(backRef),
      onSave: (averagedFix) => {
        close();
        props.onSubmitMapMark?.(kind, averagedFix);
      },
    });
  }
  if (panel === "condition") {
    return h(CourseConditionReportPanel, {
      api: props.courseConditionApi,
      courseId: props.courseId,
      courseName: props.courseName,
      onBack: () => backToMain(conditionButton),
    });
  }
  if (panel === "shots") {
    return h(React.Fragment, null,
      h(ShotLedgerPanel, {
        key: `${props.scorerIndex}:${props.hole.hole}`, model: props.shotLedger, score: props.ledgerScore,
        bagDiscs: props.bagDiscs,
        onSave: props.onSaveShots, onDiscard: props.onDiscardRecovery, getFix: props.getShotFix, enableGps: props.enableGps,
        measured: props.shotMeasurement,
      }),
      h("button", { type: "button", className: "btn secondary", onClick: () => backToMain(ledgerButton) }, "Back to round tools"));
  }
  if (panel === "details") {
    return h("div", { className: "round-details" },
      props.roundDetails,
      h("button", { type: "button", className: "btn secondary", onClick: () => backToMain(detailsButton) }, "Back to round tools"));
  }
  return h(RoundToolsMainMenu, { props, detailsButton, ledgerButton, conditionButton, bagButton, caddieButton, teeButton, pinButton, showPanel, closeThen, openLedger });
}

export function RoundTools(props) {
  const [open, setOpen] = React.useState(false);
  const [panel, setPanel] = React.useState("main");
  const titleId = React.useId();
  const titleRef = React.useRef(null);
  const ledgerButton = React.useRef(null);
  const detailsButton = React.useRef(null);
  const conditionButton = React.useRef(null);
  const bagButton = React.useRef(null);
  const caddieButton = React.useRef(null);
  const teeButton = React.useRef(null);
  const pinButton = React.useRef(null);
  function close() { setPanel("main"); setOpen(false); }
  function openSharing() {
    if (props.roundSharingApi) { setPanel("sharing"); setOpen(true); }
    else props.onWatchShare?.();
  }
  function openBagCaddie() {
    setPanel("bag-caddie");
    setOpen(true);
  }
  const dialog = useAccessibleDialog({ open, onClose: close, labelledBy: titleId, label: "Round tools" });
  const closeThen = (action) => (...args) => { close(); action?.(...args); };
  function showPanel(next) {
    setPanel(next);
    requestAnimationFrame(() => titleRef.current?.focus());
  }
  function backToMain(ref) {
    setPanel("main");
    requestAnimationFrame(() => ref.current?.focus());
  }
  function openLedger() {
    void props.onRefreshShots?.();
    showPanel("shots");
  }
  const heading = panel === "shots" ? `Shot details · Hole ${props.hole.hole}` : (PANEL_TITLES[panel] || "Round tools");
  return h(React.Fragment, null,
    h(RoundToolsQuickBar, { props, openSharing, openBagCaddie, openTools: () => setOpen(true) }),
    open && createPortal(h("dialog", {
      className: "sheet round-tools-sheet", "data-a11y-dialog": "true",
      "aria-modal": dialog.isolated ? "true" : undefined,
      "aria-labelledby": titleId, tabIndex: -1, ref: dialog.panelRef,
    },
      h("div", { className: "grab" }),
      h("h2", { id: titleId, className: "section", ref: titleRef, tabIndex: -1 }, heading),
      h(React.Suspense, { fallback: null },
        h(RoundToolsPanelBody, { panel, props, detailsButton, ledgerButton, conditionButton, bagButton, caddieButton, teeButton, pinButton, showPanel, backToMain, close, closeThen, openLedger })),
      h("button", { type: "button", className: "btn secondary sheet-close", onClick: close }, "Back to round"),
    ), document.body),
  );
}
