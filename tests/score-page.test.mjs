import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { scoreNameParts } from '../src/score-app/scorecard-view.js';

function scoreSetupSource() {
  const source = readFileSync('src/score-app/setup-flow.js', 'utf8');
  return source;
}

function scoreAuthSource() {
  return readFileSync('src/score-app/auth-flow.js', 'utf8');
}

function scoreStatusSource() {
  return readFileSync('src/score-app/status-view.js', 'utf8');
}

function scoreNotificationsSource() {
  return readFileSync('src/score-app/notifications.js', 'utf8');
}

function scoreDialogsSource() {
  return readFileSync('src/score-app/dialogs.js', 'utf8');
}

function scoreMainSource() {
  return readFileSync('src/score-app/main.js', 'utf8');
}

function scoreControllerSource() {
  return [
    'src/score-app/score-controller.js',
    'src/score-app/score-recovery-controller.js',
    'src/score-app/score-live-sync.js',
    'src/score-app/score-auth-controller.js',
    'src/score-app/score-finish-controller.js',
    'src/score-app/score-round-setup-controller.js',
    'src/score-app/score-share-watch-controller.js',
  ].map((p) => readFileSync(p, 'utf8')).join('\n');
}

function scoreViewModelSource() {
  return [
    'src/score-app/score-view-model.js',
    'src/score-app/score-core-model.js',
    'src/score-app/score-watch-model.js',
    'src/score-app/score-card-state.js',
  ].map((path) => readFileSync(path, 'utf8')).join('\n');
}

function scoreControllerSetupSource() {
  const source = readFileSync('src/score-app/score-round-setup-controller.js', 'utf8');
  const start = source.indexOf('async function renderLayoutPick(course)');
  const end = source.indexOf('async function addGuestPrompt()');
  assert.notEqual(start, -1, 'renderLayoutPick function should exist');
  assert.notEqual(end, -1, 'addGuestPrompt should follow createRound');
  return source.slice(start, end);
}

function scoreControllerAuthSource() {
  const source = readFileSync('src/score-app/score-auth-controller.js', 'utf8');
  const start = source.indexOf('// ---------- passkey login + forced PIN change');
  assert.notEqual(start, -1, 'auth section should exist');
  return source.slice(start);
}

function scoreControllerStatusSource() {
  const source = readFileSync('src/score-app/score-controller.js', 'utf8');
  const start = source.indexOf('function renderStatusView(props)');
  const end = source.indexOf('function holeMeta(idx)');
  assert.notEqual(start, -1, 'status section should exist');
  assert.notEqual(end, -1, 'hole meta should follow status section');
  return source.slice(start, end);
}

function scoreControllerNotificationSource() {
  const source = readFileSync('src/score-app/score-controller.js', 'utf8');
  const start = source.indexOf('function toast(msg)');
  const end = source.indexOf('function setShellHeader(nextHeader)');
  assert.notEqual(start, -1, 'notification section should exist');
  assert.notEqual(end, -1, 'shell header section should follow notification section');
  return source.slice(start, end);
}

function scoreLeaderboardSource() {
  return readFileSync('src/score-app/leaderboard-sheet.js', 'utf8');
}

function scoreManagePlayersSource() {
  return readFileSync('src/score-app/manage-players-sheet.js', 'utf8');
}

function scorecardViewSource() {
  return [
    'src/score-app/scorecard-view.js',
    'src/score-app/scorecard-stats.js',
    'src/score-app/scorecard-tools-sheet.js',
    'src/score-app/scorecard-media.js',
    'src/score-app/scorecard-pad.js',
    'src/score-app/scorecard-finish.js',
    'src/score-app/scorecard-preview.js',
  ].map((p) => readFileSync(p, 'utf8')).join('\n');
}

function scoreWeatherSource() {
  return readFileSync('src/score-app/weather-strip.js', 'utf8');
}

function scoreUdiscExportSource() {
  return readFileSync('src/shared/udisc-export.js', 'utf8');
}

function scoreControllerLeaderboardSource() {
  const source = readFileSync('src/score-app/score-finish-controller.js', 'utf8');
  const start = source.indexOf('// ---------- leaderboard sheet ----------');
  const end = source.indexOf('async function agreeFinish(');
  assert.notEqual(start, -1, 'leaderboard section should exist');
  assert.notEqual(end, -1, 'finish confirm should follow leaderboard section');
  return source.slice(start, end);
}

function scoreControllerManagePlayersSource() {
  const source = readFileSync('src/score-app/score-round-setup-controller.js', 'utf8');
  const start = source.indexOf('// Manage players: remove someone');
  assert.notEqual(start, -1, 'manage players section should exist');
  return source.slice(start);
}

function scoreControllerHoleSource() {
  const source = readFileSync('src/score-app/score-controller.js', 'utf8');
  const start = source.indexOf('function liveTeeSignView(h, players)');
  const end = source.indexOf('// ---------- boot & card loading ----------');
  assert.notEqual(start, -1, 'scorecard section should exist');
  assert.notEqual(end, -1, 'boot section should follow scorecard section');
  return source.slice(start, end);
}

test('score app imports the controller without a score-legacy shim', () => {
  const main = scoreMainSource();
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  const controller = readFileSync('src/score-app/score-controller.js', 'utf8');
  assert.match(main, /import\("\.\/score-controller\.js"\)/);
  assert.equal(existsSync('src/score-app/score-controller.js'), true);
  assert.equal(existsSync('src/score-app/score-legacy.js'), false);
  assert.doesNotMatch(html, /matchplay-colors\.js/);
  assert.match(controller, /from "\.\.\/shared\/matchplay-colors\.js"/);
  assert.match(controller, /holeWinners\(\[\{ hole: h\.hole \}\], players \|\| S\.cardmates\)/);
  assert.doesNotMatch(controller, /window\.GVDGMatchplay/);
  assert.doesNotMatch(main, /score-legacy/);
});

test('casual round flow shows setup after layout selection', () => {
  const setup = scoreSetupSource();
  const legacy = scoreControllerSetupSource();
  assert.match(legacy, /function renderSetupPick\(course, layout, notice\)/);
  assert.match(legacy, /onSelect: function \(layout\) \{ renderSetupPick\(course, layout\); \}/);
  assert.match(legacy, /renderSetupFlow\(\{\s*view: 'setupPick'/);
  assert.doesNotMatch(legacy, /data-score-setup', 'casual-format'/);
  assert.match(setup, /"data-score-setup": "casual-format"/);
  assert.match(setup, /data-group-format/);
  assert.match(setup, /data-scoring-style/);
  assert.match(setup, /Group format/);
  assert.match(setup, /Scoring style/);
  assert.match(setup, /Singles/);
  assert.match(setup, /Doubles/);
  assert.match(setup, /Stroke play/);
  assert.match(setup, /Match play/);
});

test('casual round course pick searches and sorts mapped courses first', () => {
  const setup = scoreSetupSource();
  const pick = readFileSync('src/score-app/course-pick.js', 'utf8');
  const controller = scoreControllerSource();
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  assert.match(setup, /function CoursePickView/);
  assert.match(setup, /filterCoursesForPick/);
  assert.match(setup, /mergeDiscoveredCourses/);
  assert.match(setup, /\/courses\/nearby/);
  assert.match(setup, /sortByDistance/);
  assert.match(controller, /\/courses\/discover/);
  assert.match(setup, /id: "courseSearch"/);
  assert.doesNotMatch(setup, /autoFocus:\s*true/);
  assert.match(pick, /Within 10 miles/);
  assert.match(pick, /Within 250 miles/);
  assert.match(pick, /All courses/);
  assert.match(setup, /COURSE_RANGE_DEFAULT/);
  assert.match(setup, /id: "courseRadius"/);
  assert.match(setup, /useDeviceOrigin/);
  assert.match(setup, /courseSub\(course, sortOrigin\)/);
  assert.match(setup, /coursesForPickScreen/);
  assert.match(setup, /Add a map/);
  assert.match(setup, /Map coverage/);
  assert.match(setup, /course-map-badge/);
  assert.match(setup, /course-directions/);
  assert.match(setup, /Directions to/);
  assert.match(setup, /googleMapsDirectionsUrl/);
  assert.match(setup, /CourseMeta/);
  assert.match(setup, /Course list includes DiscGolfAPI data/);
  assert.match(html, /\.course-search/);
  assert.match(html, /\.course-range select\.field/);
  assert.match(html, /appearance:\s*none/);
  assert.match(html, /\.course-range/);
  assert.match(html, /\.course-map-badge/);
  assert.match(html, /\.course-directions/);
  assert.match(html, /\.tap-row-main/);
  assert.match(html, /\.sub-row/);
});

test('nearby course catalog seeds 150 miles of Greenville', () => {
  const sql = readFileSync('auth-worker/migrations/0029_nearby_courses.sql', 'utf8');
  const inserts = sql.match(/INSERT OR IGNORE INTO courses/g) || [];
  assert.ok(inserts.length >= 100, `expected 100+ nearby courses, got ${inserts.length}`);
  assert.match(sql, /Default \(par 3s\)/);
  assert.match(sql, /DiscGolfAPI/);
});

test('250-mile course catalog adds VA/SC/MD neighbors beyond the 150-mile ring', () => {
  const sql = readFileSync('auth-worker/migrations/0033_250_mile_courses.sql', 'utf8');
  const inserts = sql.match(/INSERT OR IGNORE INTO courses/g) || [];
  assert.ok(inserts.length >= 100, `expected 100+ 250-mile courses, got ${inserts.length}`);
  assert.match(sql, /Lynchburg|Myrtle Beach|Charleston/);
  assert.match(sql, /Default \(par 3s\)/);
  assert.match(sql, /DiscGolfAPI/);
});

test('NC course catalog seeds every listed North Carolina course', () => {
  const sql = readFileSync('auth-worker/migrations/0031_nc_courses.sql', 'utf8');
  const inserts = sql.match(/INSERT OR IGNORE INTO courses/g) || [];
  assert.ok(inserts.length >= 100, `expected 100+ remaining NC courses, got ${inserts.length}`);
  assert.match(sql, /Asheville|Charlotte|Andrews/);
  assert.match(sql, /Default \(par 3s\)/);
  assert.match(sql, /DiscGolfAPI/);
});

test('createRound sends explicit live scoring config defaults and selections', () => {
  const setup = scoreSetupSource();
  const legacy = scoreControllerSetupSource();
  assert.match(legacy, /return \{ groupFormat: 'singles', scoringStyle: 'stroke', handicap: false \};/);
  assert.match(setup, /\[group\.key\]: option\.value/);
  assert.match(setup, /data-handicap/);
  assert.match(setup, /Handicap scoring/);
  assert.match(legacy, /handicap: liveScoringConfig\.handicap === true/);
  assert.match(scoreControllerSource(), /handicapScoringEnabled/);
  assert.match(setup, /onCreate\(\{ \.\.\.selected, code \}\)/);
  assert.match(setup, /htmlFor: "roundCode"/);
  assert.match(legacy, /const liveScoringConfig = config \|\| defaultLiveScoringConfig\(\);/);
  assert.match(legacy, /if \(requested\) body\.code = requested;/);
  assert.match(scoreControllerSource(), /import \{ resolveApiBase \} from "\.\.\/shared\/api-base\.js"/);
});

test('score setup screens are React-owned without legacy DOM fallbacks', () => {
  const legacy = scoreControllerSetupSource();
  const setup = scoreSetupSource();
  const main = scoreMainSource();
  const controller = scoreControllerSource();
  assert.match(controller, /renderScoreBody\('setup', props\)/);
  assert.match(main, /ScoreSetupFlow/);
  assert.match(setup, /Watch this round/);
  assert.match(setup, /onWatch\(joinCode\)/);
  assert.match(controller, /onWatch: watchRoundCode/);
  assert.match(setup, /case \"courseMap\"/);
  assert.match(controller, /renderCourseMap\(COURSE_QUERY\)/);
  assert.doesNotMatch(legacy, /const row = el\('button', 'tap-row'\)/);
  assert.doesNotMatch(legacy, /const btn = el\('button', 'setup-option'\)/);
  assert.doesNotMatch(legacy, /selected\[group\.key\] = opt\.value/);
  assert.doesNotMatch(setup, /createRoot|getElementById\("app"\)|replaceChildren/);
});

test('score auth screens are React-owned without legacy DOM fallbacks', () => {
  const auth = scoreAuthSource();
  const main = scoreMainSource();
  const legacy = scoreControllerAuthSource();
  const controller = scoreControllerSource();
  assert.match(controller, /renderScoreBody\('auth', props\)/);
  const status = scoreStatusSource();
  assert.match(main, /ScoreAuthFlow/);
  assert.match(auth, /function OpenPlayView\(props\)/);
  assert.match(auth, /Play without an account/);
  assert.match(status, /Apply for a club login/);
  assert.match(status, /gvdg-members\.html#apply/);
  assert.match(auth, /mode === "openPlay"/);
  assert.match(controller, /\/rounds\/open-play/);
  assert.match(controller, /openPlayAvailable: MODE !== 'event'/);
  assert.match(controller, /function startOpenPlay\(/);
  assert.match(controller, /if \(COURSE_QUERY\) \{ renderCourseMap\(COURSE_QUERY\); return; \}/);
  assert.match(controller, /params.get\('start'\) === '1'/);
  assert.match(controller, /readOpenPlayToken/);
  assert.doesNotMatch(controller, /casual\s+rounds are members-only/);
  assert.match(auth, /KeyRound/);
  assert.doesNotMatch(legacy, /const c = el\('div', 'card stack'\)/);
  assert.doesNotMatch(legacy, /const idL = el\('label', 'lbl', 'PDGA # or UDisc username'\)/);
  assert.doesNotMatch(legacy, /const pkb = el\('button', 'btn secondary'/);
  assert.doesNotMatch(legacy, /np\.placeholder = 'New 4-digit PIN'/);
  assert.doesNotMatch(auth, /createRoot|getElementById\("app"\)|replaceChildren/);
});

test('open play session is stored off the member token', () => {
  const session = readFileSync('src/score-app/open-play-session.js', 'utf8');
  const setup = scoreSetupSource();
  assert.match(session, /export const OPEN_PLAY_TOKEN_KEY = "gvdg_open_play_token"/);
  assert.match(session, /export function writeOpenPlaySession/);
  assert.doesNotMatch(session, /gvdg_member_token/);
  assert.match(setup, /No club login needed/);
  assert.match(setup, /Sign in with a club account/);
  assert.match(setup, /signedIn \? null : h\(ApplyForClubLogin/);
  assert.match(setup, /signedIn/);
});

test('score status screens are React-owned without legacy message DOM fallbacks', () => {
  const status = scoreStatusSource();
  const main = scoreMainSource();
  const legacy = scoreControllerStatusSource();
  const controller = scoreControllerSource();
  assert.match(controller, /renderScoreBody\('status', props\)/);
  assert.match(main, /StatusView/);
  assert.match(status, /function LoadingView\(\)/);
  assert.match(status, /function MessageView\(props\)/);
  assert.match(status, /export function StatusView\(props\)/);
  assert.match(status, /View live leaderboard/);
  assert.doesNotMatch(legacy, /const c = el\('div', 'card center stack'\)/);
  assert.doesNotMatch(controller, /function spinner\(\)/);
  assert.doesNotMatch(controller, /shell\(spinner\(\)\)/);
  assert.doesNotMatch(controller, /🏆 View live leaderboard/);
  assert.doesNotMatch(status, /createRoot|getElementById\("app"\)|replaceChildren/);
});

test('score notifications are React-owned without legacy body DOM fallbacks', () => {
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  const notifications = scoreNotificationsSource();
  const legacy = scoreControllerNotificationSource();
  const controller = scoreControllerSource();
  assert.match(html, /id="scoreReactNotificationsApp"/);
  assert.match(controller, /createScoreNotificationsRenderer\(\)/);
  assert.match(legacy, /notifications\.showToast\(msg\)/);
  assert.match(legacy, /notifications\.showConflict\(text\)/);
  assert.match(controller, /notifications\.setOnline\(on\)/);
  assert.match(notifications, /function ScoreNotifications\(props\)/);
  assert.match(notifications, /function ToastItem\(props\)/);
  assert.match(notifications, /document\.getElementById\("scoreReactNotificationsApp"\)/);
  assert.match(notifications, /createRoot\(host\)/);
  assert.match(notifications, /Offline - scores sync when reconnected/);
  assert.doesNotMatch(notifications, /document\.createElement|document\.body\.appendChild|host\.remove\(\)/);
  assert.doesNotMatch(controller, /function el\(/);
  assert.doesNotMatch(controller, /document\.body\.appendChild/);
  assert.doesNotMatch(controller, /offlineBar/);
  assert.doesNotMatch(controller, /toast conflict/);
});

test('score dialogs replace native score prompts and confirms', () => {
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  const dialogs = scoreDialogsSource();
  const controller = scoreControllerSource();
  assert.match(html, /id="scoreReactDialogsApp"/);
  assert.match(controller, /createScoreDialogRenderer\(\)/);
  assert.match(controller, /dialogs\.prompt\(\{/);
  assert.match(controller, /dialogs\.confirm\(\{/);
  assert.match(dialogs, /function ScoreDialog\(props\)/);
  assert.match(dialogs, /h\(\s*"dialog"/);
  assert.match(dialogs, /document\.getElementById\("scoreReactDialogsApp"\)/);
  assert.match(dialogs, /createRoot\(host\)/);
  assert.doesNotMatch(dialogs, /document\.createElement|document\.body\.appendChild|host\.remove\(\)/);
  assert.doesNotMatch(controller, /window\.prompt/);
  assert.doesNotMatch(controller, /window\.confirm/);
  assert.doesNotMatch(controller, /if \(!confirm\(/);
});

test('score shell owns topbar state without legacy DOM mutations', () => {
  const main = scoreMainSource();
  const controller = scoreControllerSource();
  assert.match(main, /const \[header, setHeader\] = React\.useState/);
  assert.match(main, /const \[bodyView, setBodyView\] = React\.useState/);
  assert.match(main, /function ScoreBody\(\{ view \}\)/);
  assert.match(main, /body: bodyController/);
  assert.match(main, /setLeaderboardHandler\(handler\)/);
  assert.match(main, /hidden: !header\.showLeaderboard/);
  assert.match(main, /InstallCoachBanner/);
  assert.match(main, /bodyView\.kind === "watch" \|\| bodyView\.kind === "scorecard" \? null : h\(InstallCoachBanner/);
  assert.match(main, /usePlayerThemeSession/);
  assert.match(main, /onClick: onToggleTheme/);
  assert.match(controller, /renderScoreBody\(kind, props\)/);
  assert.match(controller, /scoreShell\.setHeader/);
  assert.match(controller, /scoreShell\.setLeaderboardHandler\(openLeaderboard\)/);
  assert.doesNotMatch(controller, /document\.getElementById\('lbBtn'\)/);
  assert.doesNotMatch(controller, /document\.getElementById\('barTitle'\)/);
  assert.doesNotMatch(controller, /document\.getElementById\('barSub'\)/);
  assert.doesNotMatch(controller, /document\.getElementById\('themeBtn'\)/);
  assert.doesNotMatch(controller, /createScore(AuthFlow|SetupFlow|StatusView|cardView)Renderer/);
});

test('player score page supports pair target rows and target-id offline replay', () => {
  const source = scoreControllerSource();
  const viewModel = scoreViewModelSource();
  assert.match(viewModel, /export function scoreRows\(state\)/);
  assert.match(viewModel, /target\.type === "pair"/);
  assert.match(source, /drainRoundJournal\(context\.journal/);
  assert.match(source, /body\.targetId = row\.targetId/);
  assert.match(source, /enqueueRecovery\('score'/);
  assert.match(source, /function savePairLabels\(assignments\)/);
});

test('score controller delegates scorecard derivation to a pure view model', () => {
  const controller = scoreControllerSource();
  const viewModel = scoreViewModelSource();
  assert.match(controller, /buildScorecardViewState\(\{/);
  assert.match(controller, /finalizeBlockers\(S\)/);
  assert.match(controller, /udiscExportData\(S\)/);
  assert.match(viewModel, /scoreTargetForPlayer\(state, index\)/);
  assert.match(viewModel, /export function buildScorecardViewState/);
  assert.match(viewModel, /export function yourTurnHint\(state\)/);
  assert.match(viewModel, /export function scoreRows\(state\)/);
  assert.match(viewModel, /export function applyTeeOrder/);
  assert.match(viewModel, /export function activeHoleIndex/);
  assert.match(viewModel, /export function fieldActiveHoleIndex/);
  assert.match(viewModel, /export function strokesForRow/);
  assert.match(viewModel, /export function finalizeBlockers\(state\)/);
  assert.match(viewModel, /export function playOrderStep/);
  assert.match(viewModel, /export function startingHoleForState/);
  assert.match(controller, /playOrderStep\(S\.holes, S\.holeIdx, startingHoleForState\(S\), 1\)/);
  assert.match(controller, /readMemberToken/);
  assert.match(controller, /createWakeLock/);
  assert.match(controller, /readMineCache\(cacheKey\)/);
  assert.match(controller, /wakeLock\.start\(\)/);
  assert.doesNotMatch(scoreLeaderboardSource(), /Every member on the card must enter matching scores/);
  assert.doesNotMatch(controller, /function scoreRows\(\)|function strokesFor\(|function strokesForRow\(|function conflictForRow\(|function holeHasConflict\(|function isMatchDormie\(|function matchStatusText\(|function myScoreRow\(|function udiscExportData\(\)|function finalizeBlockers\(\)/);
});

test('score view model derives rows, totals, conflicts, blockers, and UDisc export data', async () => {
  const {
    buildScorecardViewState,
    finalizeBlockers,
    finishRoundHint,
    matchStatusText,
    playOrderStep,
    scoreRows,
    startingHoleForState,
    udiscExportData,
    yourTurnHint,
  } = await import(new URL('../src/score-app/score-view-model.js', import.meta.url));
  const state = {
    holes: [{ hole: 1, par: 3, distance_ft: 250 }, { hole: 2, par: 4 }],
    cardmates: [
      { index: 0, name: 'Ava King', division: 'MA1', isMe: true, scores: { 1: 2 }, scorecards: { 1: { 'player:0': 2 } } },
      { index: 1, name: 'Milo Chen', division: 'MA1', scores: { 1: 5 }, scorecards: { 1: { 'player:0': 5 } } },
    ],
    conflicts: [{ cardId: 'card-a', playerIndex: 1, playerName: 'Milo Chen', hole: 1, values: [4, 5] }],
    missing: [{ cardId: 'card-a', playerName: 'Ava King', hole: 2 }],
    holeIdx: 0,
    myIndex: 0,
    roundConfig: { groupFormat: 'singles', scoringStyle: 'stroke' },
    scoreTargets: [],
    scoreTargetError: null,
    snap: { standings: [] },
    udiscCourseId: '123',
    weather: null,
    pots: {
      acePot: { total_cents: 2500, contributors: 5, status: "active" },
      ctps: [{ id: 1, hole: 1, prize: "Disc" }],
    },
  };

  const view = buildScorecardViewState({ state, mode: 'round', roundCode: 'QA1234', scorerIndex: 0, teeSign: null });
  assert.equal(scoreRows(state).length, 2);
  assert.equal(view.rows[0].currentScore, 2);
  assert.equal(view.rows[0].isMe, true);
  assert.deepEqual(view.selfMark, { index: 0, initials: "AK" });
  assert.equal(view.rows[0].teePosition, 1);
  assert.equal(view.rows[0].honors, false);
  assert.equal(view.teeOrderHint, 'Tee order: Ava King · then Milo Chen');
  assert.equal(view.rows[0].relative.text, '-1');
  assert.equal(view.rows[1].conflictText.includes('4 vs 5'), true);
  assert.deepEqual(view.rows[1].conflictValues, [4, 5]);
  assert.deepEqual(view.totals, [
    { label: 'Thru', value: '1/2' },
    { label: 'Total', value: '2' },
    { label: 'To par', value: '-1' },
  ]);
  assert.equal(view.holeGrid[0].done, true);
  assert.equal(view.holeGrid[0].score, 2);
  assert.equal(view.holeGrid[0].relative.text, 'birdie');
  assert.equal(view.holeGrid[0].relative.className, 'under');
  assert.equal(view.solo, false);
  assert.equal(view.formatLabel, 'Singles · Stroke');
  assert.equal(view.holes.length, 2);
  const soloView = buildScorecardViewState({
    state: {
      ...state,
      cardmates: [state.cardmates[0]],
      conflicts: [],
      missing: [],
    },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 0,
    teeSign: null,
  });
  assert.equal(soloView.solo, true);
  assert.equal(soloView.rows.length, 1);
  assert.equal(view.holeGrid[1].score, null);
  assert.equal(view.holeGrid[1].relative, null);
  assert.equal(view.holeGrid[0].ctp, true);
  assert.equal(view.showPots, true);
  assert.equal(view.ctpBadge, "Disc");
  assert.match(view.pots.aceLine, /\$25 in the pot/);
  assert.equal(view.show, true);
  assert.equal(view.yourTurn, '');
  assert.equal(yourTurnHint({
    ...state,
    holeIdx: 0,
    cardmates: [
      { index: 0, name: 'Ava King', division: 'MA1', isMe: true, scores: {}, scorecards: {} },
      { index: 1, name: 'Milo Chen', division: 'MA1', scores: { 1: 5 }, scorecards: { 1: { 'player:1': 5 } } },
    ],
  }), 'Card is waiting on you — hole 1');
  assert.deepEqual(udiscExportData(state), { courseId: '123', scorecard: [{ hole: 1, par: 3, strokes: 2 }] });
  assert.equal(finalizeBlockers(state).ready, false);
  assert.equal(finalizeBlockers({ conflicts: [], missing: [], holes: [] }).ready, false);
  assert.equal(finalizeBlockers({ conflicts: [], missing: [], holes: [{ hole: 1 }] }).ready, false);
  const progress = {
    ...state, conflicts: [], missing: [], holes: [{ hole: 1 }, { hole: 2 }, { hole: 3 }],
    roundConfig: { groupFormat: "singles", scoringStyle: "matchplay" },
    cardmates: [{ index: 0, name: "Ava", scores: { 1: 2, 2: 2 } }, { index: 1, name: "Milo", scores: { 1: 3, 2: 3 } }],
  };
  assert.equal(finalizeBlockers(progress).ready, true, "a clinched match does not require dead holes");
  const preClinch = { ...progress, cardmates: progress.cardmates.map((row) => ({ ...row, scores: { 1: row.scores[1] } })) };
  assert.equal(finalizeBlockers(preClinch).ready, false);
  const shotgun = { ...progress, holes: [1, 2, 3, 4, 5].map((hole) => ({ hole })), cardmates: progress.cardmates.map((row) => ({
    ...row, startingHole: 4, scores: { 1: row.scores[1], 4: row.scores[1], 5: row.scores[1] },
  })) };
  assert.equal(finalizeBlockers(shotgun).ready, true, "match play may clinch in shotgun order before reaching every numbered hole");
  const shotgunGap = { ...shotgun, cardmates: shotgun.cardmates.map((row) => ({ ...row, scores: { 1: row.scores[1], 4: row.scores[4] } })) };
  assert.deepEqual(finalizeBlockers(shotgunGap).missing.map((row) => row.hole), [2, 2, 3, 3, 5, 5], "a missing pre-clinch hole blocks finishing");
  const incomplete = { ...progress, roundConfig: { groupFormat: "singles", scoringStyle: "stroke" } };
  assert.equal(finalizeBlockers(incomplete).ready, false);
  assert.deepEqual(finalizeBlockers(incomplete).missing.map((row) => row.hole), [3, 3]);
  const completed = { ...incomplete, cardmates: incomplete.cardmates.map((row) => ({ ...row, scores: { ...row.scores, 3: 3 } })) };
  assert.equal(finalizeBlockers(completed).ready, true);
  const putting = { ...completed, roundConfig: { groupFormat: "singles", scoringStyle: "putting" },
    cardmates: completed.cardmates.map((row) => ({ ...row, scores: { ...row.scores, 3: 0 } })) };
  assert.equal(finalizeBlockers(putting).ready, true, "zero makes is a confirmed putting score");
  assert.match(finishRoundHint(finalizeBlockers(state), 'round'), /disagreeing scores/);
  assert.match(finishRoundHint({ ready: true, conflicts: [], missing: [], lines: [] }, 'round'), /Anyone on this card can finish/);
  assert.match(finishRoundHint({ ready: true, conflicts: [], missing: [], lines: [] }, 'event'), /Anyone on this card can submit/);
  assert.match(finishRoundHint({ ready: true, conflicts: [], missing: [], lines: [] }, 'event', true), /submitted/);
  assert.equal(view.finish.canFinish, false);
  assert.equal(view.finish.ready, false);
  assert.equal(view.finish.blocker.kind, 'conflict');
  assert.match(view.finish.blocker.text, /4 vs 5/);
  const missingOnCurrent = buildScorecardViewState({
    state: { ...state, conflicts: [], missing: [{ cardId: 'card-a', playerName: 'Ava King', hole: 1 }], holeIdx: 0 },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 0,
    teeSign: null,
  });
  assert.equal(missingOnCurrent.finish.blocker, null);
  assert.deepEqual(missingOnCurrent.finish.skipped, []);
  const missingAhead = buildScorecardViewState({
    state: { ...state, conflicts: [], missing: [{ cardId: 'card-a', playerName: 'Ava King', hole: 2 }], holeIdx: 0 },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 0,
    teeSign: null,
  });
  assert.equal(missingAhead.finish.blocker, null);
  assert.deepEqual(missingAhead.finish.skipped, []);
  const missingBehind = buildScorecardViewState({
    state: { ...state, conflicts: [], missing: [{ cardId: 'card-a', playerName: 'Ava King', hole: 1 }], holeIdx: 1 },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 0,
    teeSign: null,
  });
  assert.equal(missingBehind.finish.blocker.kind, 'missing');
  assert.equal(missingBehind.finish.blocker.hole, 1);
  assert.equal(missingBehind.finish.skipped.length, 1);
  const shotgunHoles = Array.from({ length: 18 }, (_, i) => ({ hole: i + 1, par: 3 }));
  const shotgunBase = {
    ...state,
    holes: shotgunHoles,
    conflicts: [],
    missing: [{ hole: 10 }, { hole: 9 }],
    cardmates: [{ index: 0, name: 'Ava King', isMe: true, startingHole: 10, scores: {}, scorecards: {} }],
  };
  const shotgunOnStart = buildScorecardViewState({
    state: { ...shotgunBase, holeIdx: 9 },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 0,
    teeSign: null,
  });
  assert.equal(shotgunOnStart.finish.blocker, null);
  const shotgunPastStart = buildScorecardViewState({
    state: { ...shotgunBase, holeIdx: 10 },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 0,
    teeSign: null,
  });
  assert.equal(shotgunPastStart.finish.blocker.kind, 'missing');
  assert.equal(shotgunPastStart.finish.blocker.hole, 10);
  assert.equal(matchStatusText({
    ...state,
    roundConfig: { groupFormat: 'singles', scoringStyle: 'matchplay' },
    snap: {
      standings: [
        { targetId: 'player:0', name: 'Alex Schwarga', scoringGroup: { label: 'Blue' }, match: { status: '1 down', outcome: 'trailing' } },
        { targetId: 'player:1', name: 'TJ Braley', scoringGroup: { label: 'Red' }, match: { status: '1 up', outcome: 'leading' } },
      ],
    },
  }), 'Match: Red 1 up');
  assert.equal(matchStatusText({
    ...state,
    roundConfig: { groupFormat: 'singles', scoringStyle: 'matchplay' },
    snap: {
      standings: [
        { targetId: 'player:0', name: 'Alex Schwarga', scoringGroup: { label: 'Blue' }, match: { status: 'won 2&1', outcome: 'lost' } },
        { targetId: 'player:1', name: 'TJ Braley', scoringGroup: { label: 'Red' }, match: { status: 'won 2&1', outcome: 'won' } },
      ],
    },
  }), 'Match: Red won 2&1');
  assert.equal(matchStatusText({
    ...state,
    roundConfig: { groupFormat: 'singles', scoringStyle: 'matchplay' },
    snap: {
      standings: [
        { targetId: 'player:0', name: 'Alex Schwarga', scoringGroup: { label: 'Blue' }, match: { status: '1 up', outcome: 'trailing' } },
      ],
    },
  }), 'Match: Blue 1 down');
  const guestVote = buildScorecardViewState({
    state: {
      ...state,
      cardId: 'c0',
      cardmates: [
        { index: 0, name: 'Ava King', division: 'MA1', isMe: true, ctpEligible: true, scores: {}, scorecards: {} },
        { index: 1, name: 'Guest', division: 'MA1', ctpEligible: true, scores: {}, scorecards: {} },
        { index: 2, name: 'Skip', division: 'MA1', ctpEligible: false, scores: {}, scorecards: {} },
      ],
      snap: {
        liveCtps: [{
          id: 1,
          hole: 1,
          myVote: 0,
          cards: [{
            cardId: 'c0',
            votes: [
              { playerIndex: 0, nomineeIndex: 0 },
            ],
          }],
        }],
      },
    },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 1,
    teeSign: null,
  });
  assert.equal(guestVote.ctpClaim.ctps[0].myVote, null);
  assert.deepEqual(guestVote.ctpClaim.ctps[0].nominees.map((row) => row.index), [0, 1]);
});

test('shotgun hole pager follows play order instead of layout index', async () => {
  const { buildScorecardViewState, nextPlayHole, playOrderStep, startingHoleForState } = await import(new URL('../src/score-app/score-view-model.js', import.meta.url));
  const shotgunHoles = [{ hole: 1, par: 3 }, { hole: 2, par: 3 }, { hole: 3, par: 3 }];
  assert.equal(startingHoleForState({ cardmates: [{ isMe: true, startingHole: 8 }] }), 8);
  assert.equal(playOrderStep(shotgunHoles, 2, 3, 1), 0);
  assert.equal(playOrderStep(shotgunHoles, 2, 3, -1), 2);
  assert.equal(playOrderStep(shotgunHoles, 0, 2, 1), 0);
  assert.equal(nextPlayHole(shotgunHoles, 2, 3).hole, 1);
  assert.equal(nextPlayHole(shotgunHoles, 1, 3), null);
  const shotgunView = buildScorecardViewState({
    state: {
      holes: shotgunHoles,
      holeIdx: 1,
      cardmates: [{ index: 0, name: 'Ava', isMe: true, startingHole: 3, scores: {}, scorecards: {} }],
      conflicts: [],
      missing: [],
      roundConfig: { groupFormat: 'singles', scoringStyle: 'stroke' },
      scoreTargets: [],
      snap: { standings: [] },
    },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 0,
    teeSign: null,
  });
  assert.equal(shotgunView.atEnd, true);
  assert.equal(shotgunView.nextHole, null);
  assert.equal(shotgunView.atStart, false);
});

test('player leaderboard renders matchplay and pair labels without primary to-par ranking', () => {
  const source = scoreLeaderboardSource();
  assert.match(source, /const resultHead = isMatchplay \? "Match" : isPutting \? "Points" : handicapped \? "Net" : "To par"/);
  assert.match(source, /h\("th", \{ key: "makes" \}, "Makes"\)/);
  assert.match(source, /h\("th", \{ key: "points" \}, "Points"\)/);
  assert.match(source, /puttingScorecardMakes\(standing\.scorecard\)/);
  assert.match(source, /colSpan: isPutting \? 5 : 4/);
  assert.match(source, /Club handicap\. Net is your start plus this round\./);
  assert.match(scoreControllerSource(), /\/layouts\/' \+ id \+ '\/handicaps'/);
  assert.match(scoreControllerSource(), /decorateStandings/);
  assert.ok(source.includes('standing.members.join(" / ")'));
  assert.match(source, /from "\.\.\/shared\/match-status\.js"/);
  assert.match(source, /displayMatchStatus\(standing\.match\)/);
  assert.match(source, /className: "lb-scorecard"/);
  assert.match(source, /aria-expanded/);
  assert.match(source, /"aria-label": isPutting \? \(station === String\(hole\.hole\) \? "Station " \+ hole\.hole : station \+ " ft"\) : "Hole " \+ hole\.hole/);
  assert.match(source, /hole\.strokes \+ "\/" \+ attempts/);
  assert.match(source, /clipsForStanding\(clips, standing, clipGeneration\)/);
  assert.match(source, /HighlightClipList/);
  assert.match(scoreControllerSource(), /onHole: function \(holeNumber\)/);
  assert.match(readFileSync('src/score-app/watch-view.js', 'utf8'), /onHole: focusHole/);
  assert.match(readFileSync('src/score-app/watch-view.js', 'utf8'), /h\(LeaderboardTable/);
  assert.match(scoreControllerSource(), /Pair changes are blocked after scoring starts/);
});

test('player leaderboard sheet is React-owned without legacy overlay DOM construction', () => {
  const legacy = scoreControllerLeaderboardSource();
  const leaderboard = scoreLeaderboardSource();
  const sharedUdisc = scoreUdiscExportSource();
  const controller = scoreControllerSource();
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  assert.match(html, /id="scoreReactLeaderboardSheetApp"/);
  assert.match(legacy, /createLeaderboardSheetRenderer\(\)/);
  assert.match(legacy, /leaderboardSheet\.render\(\{/);
  assert.match(leaderboard, /function LeaderboardSheet\(props\)/);
  assert.match(leaderboard, /document\.getElementById\("scoreReactLeaderboardSheetApp"\)/);
  assert.match(leaderboard, /createRoot\(host\)/);
  assert.match(leaderboard, /root\.render\(null\)/);
  assert.match(leaderboard, /UDiscExportDetails/);
  assert.match(sharedUdisc, /export function UDiscExportDetails\(props\)/);
  assert.match(sharedUdisc, /export function udiscDeepLink\(courseId\)/);
  assert.match(sharedUdisc, /export function parseUdiscScorecard\(scorecard\)/);
  assert.match(controller, /udiscExportData\(S\)/);
  assert.match(scoreViewModelSource(), /return \{ courseId: state\.udiscCourseId, scorecard \};/);
  assert.equal(existsSync('udisc-export.js'), false);
  assert.doesNotMatch(legacy, /const overlay = el\('div', 'overlay'\)/);
  assert.doesNotMatch(legacy, /const table = el\('table', 'lb'\)/);
  assert.doesNotMatch(legacy, /sheet\.appendChild\(el\('h2', 'section', 'Live Leaderboard'\)\)/);
  assert.doesNotMatch(leaderboard, /UDiscExportMount/);
  assert.doesNotMatch(leaderboard, /replaceChildren/);
  assert.doesNotMatch(leaderboard, /appendChild\(node\)/);
  assert.doesNotMatch(leaderboard, /document\.createElement|document\.body\.appendChild|host\.remove\(\)/);
  assert.doesNotMatch(controller, /window\.UDiscExport/);
  assert.doesNotMatch(html, /udisc-export\.js/);
});

test('manage players sheet is React-owned without legacy overlay DOM construction', () => {
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  const legacy = scoreControllerManagePlayersSource();
  const manage = scoreManagePlayersSource();
  assert.match(html, /id="scoreReactManagePlayersSheetApp"/);
  assert.match(legacy, /createManagePlayersSheetRenderer\(\)/);
  assert.match(legacy, /managePlayersSheet\.render\(\{/);
  assert.match(manage, /function ManagePlayersSheet\(props\)/);
  assert.match(manage, /function PairEditor\(\{ players, onSavePairs \}\)/);
  assert.match(manage, /document\.getElementById\("scoreReactManagePlayersSheetApp"\)/);
  assert.match(manage, /createRoot\(host\)/);
  assert.match(manage, /root\.render\(null\)/);
  assert.doesNotMatch(legacy, /const overlay = el\('div', 'overlay'\)/);
  assert.doesNotMatch(legacy, /const sheet = el\('div', 'sheet'\)/);
  assert.doesNotMatch(legacy, /pairInputs\.push/);
  assert.doesNotMatch(legacy, /overlay\.appendChild\(sheet\)/);
  assert.doesNotMatch(manage, /document\.createElement|document\.body\.appendChild|host\.remove\(\)/);
});

test('scorecard view is React-owned without legacy hole DOM construction', () => {
  const legacy = scoreControllerHoleSource();
  const scorecard = scorecardViewSource();
  const main = scoreMainSource();
  const controller = scoreControllerSource();
  assert.match(controller, /renderScoreBody\('scorecard', \{/);
  assert.match(controller, /buildScorecardViewState\(\{/);
  assert.match(main, /ScorecardView/);
  assert.match(scorecard, /function ScorecardView\(props\)/);
  assert.match(scorecard, /function ScoreRow\(props\)/);
  assert.match(scorecard, /nextHoleScore/);
  assert.match(scorecard, /Clear \$\{row\.label\} on hole/);
  assert.match(scorecard, /className: "round-tools-tee-order"[\s\S]*"summary", null, "Tee order"/);
  assert.doesNotMatch(scorecard, /honors-chip/);
  assert.doesNotMatch(scorecard, /Throws first/);
  assert.match(scorecard, /function FinishCard\(props\)/);
  assert.match(scorecard, /function FinishDockBar\(props\)/);
  assert.match(scorecard, /score-glove-finish-dismiss/);
  assert.match(scorecard, /"aria-label": "Dismiss"/);
  assert.match(scorecard, /function ConfirmScoresSheet\(props\)/);
  assert.match(scorecard, /Finish card/);
  assert.match(scorecard, /Looks good — lock card/);
  assert.match(scorecard, /Anyone on this card can confirm/);
  assert.doesNotMatch(scorecard, /Agree — /);
  assert.match(scorecard, /score-glove-finish/);
  assert.match(scorecard, /useAccessibleDialog/);
  assert.match(scorecard, /createPortal/);
  assert.match(scorecard, /ScorePad/);
  assert.match(scorecard, /hole-media-chip/);
  assert.match(scorecard, /compact: true/);
  assert.match(scorecard, /HoleMap/);
  assert.match(scorecard, /score-glove-layout/);
  assert.match(scorecard, /players-/);
  assert.match(scorecard, /function LiveRoundStats\(props\)/);
  assert.match(scorecard, /function LivePuttingStations\(props\)/);
  assert.match(scorecard, /puttingStationRows/);
  assert.match(scorecard, /putting: props\.putting/);
  assert.match(scorecard, /rows\.map\(\(row\) => h\(ScoreRow/);
  assert.doesNotMatch(scorecard, /function ScorePlayerRail/);
  assert.doesNotMatch(scorecard, /collapsed-others/);
  assert.match(scorecard, /root\.scrollLeft/);
  assert.match(scorecard, /liveRoundStatsFromCard/);
  assert.match(scorecard, /props\.throwsByHole/);
  assert.match(scorecard, /Live stats/);
  assert.match(scorecard, /h\(LiveMixLegend, \{ key: "outcomes", dashboard: true, rows: stats\.mix \}\)/);
  assert.match(scorecard, /Expand advanced stats/);
  assert.match(scorecard, /function ScoreAdvancedStats/);
  assert.match(scorecard, /h\(HoleGrid, \{ key: "holes", holes: props\.holeGrid, onJump: props\.onJumpHole, putting: props\.putting \}\)/);
  assert.match(scorecard, /h\(LiveMixBar, \{ key: "bar", rows: view\.mix \}\)/);
  assert.match(scorecard, /"aria-haspopup": "dialog"/);
  assert.match(scorecard, /"Round details"/);
  assert.match(scorecard, /panel === "details"[\s\S]*h\("div", \{ className: "round-details" \}/);
  assert.doesNotMatch(scorecard, /if \(!props\.solo\) return null/);
  assert.match(scorecard, /export function SoloScorecardPreview/);
  assert.match(main, /SoloScorecardPreview/);
  assert.match(main, /get\("preview"\) === "solo-stats"/);
  assert.match(scorecard, /score-glove-dock/);
  assert.match(scorecard, /score-glove-scores/);
  assert.match(scorecard, /Share scorecard/);
  assert.match(scorecard, /showManage/);
  assert.doesNotMatch(scorecard, /if \(!props\.show\) return null/);
  assert.match(controller, /buildShareCard\(S/);
  assert.match(controller, /shareCardPng/);
  assert.match(controller, /canShareFiles/);
  assert.doesNotMatch(scorecard, /Your card is not ready yet/);
  assert.match(controller, /LIVE \+ '\/finish-card'/);
  assert.match(scorecard, /function HoleGrid\(props\)/);
  assert.match(scorecard, /onJumpHole/);
  assert.match(scorecard, /holegrid-rel/);
  assert.match(scorecard, /holegrid-score/);
  assert.match(controller, /onJumpHole: function \(index\)/);
  assert.match(scorecard, /export function ScorecardView\(props\)/);
  assert.match(scorecard, /WeatherStrip/);
  assert.match(scorecard, /HoleMap/);
  assert.match(scorecard, /your-turn-hint/);
  const holeMap = readFileSync('src/shared/hole-map.js', 'utf8');
  const holeMapModel = readFileSync('src/shared/hole-map-model.js', 'utf8');
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  assert.match(holeMap, /hole-map-satellite/);
  assert.match(holeMap, /SATELLITE_CREDIT/);
  assert.match(holeMap, /safeExternalUrl/);
  assert.match(holeMap, /compact/);
  assert.match(holeMap, /playerMarksOnMap/);
  assert.match(holeMap, /preserveAspectRatio: "xMidYMid meet"/);
  assert.match(holeMap, /hole-map-tee-pad/);
  assert.match(holeMap, /hole-map-tee-pad-front/);
  assert.match(holeMap, /teeRotationDeg/);
  assert.doesNotMatch(holeMap, /180 - heading/);
  assert.match(holeMap, /hole-map-basket-mark/);
  assert.match(holeMap, /hole-map-basket-flag/);
  assert.match(holeMap, /hole-map-basket-chain-body/);
  assert.match(holeMap, /compact \? 0\.6375 : 0\.75/);
  assert.match(holeMap, /hole-map-c1/);
  assert.match(holeMap, /hole-map-c2/);
  assert.match(holeMap, /function LieMark/);
  assert.match(holeMap, /onMapPoint/);
  assert.match(scorecard, /gpsErrorPolicy/);
  assert.match(scorecard, /visibilitychange/);
  assert.match(scorecard, /GPS_WATCH_OPTIONS/);
  assert.match(controller, /gpsErrorPolicy/);
  assert.match(controller, /GPS_WATCH_OPTIONS/);
  assert.match(controller, /locRetryTimer/);
  assert.match(scorecard, /gpsHudPrompt/);
  assert.match(scorecard, /withSelfLocation\(props\.playerLocations, props\.gpsFix, props\.selfMark\)/);
  assert.match(scorecard, /hole-range-hud-btn/);
  assert.match(html, /hole-range-hud-btn/);
  assert.match(html, /hole-range-hud-gps/);
  assert.match(html, /hole-map-player\.self/);
  assert.match(holeMap, /relClass === "self"/);
  assert.match(scorecard, /currentRangeHud/);
  assert.match(holeMapModel, /GPS_REMAINING_MAX_FT = 2500/);
  assert.doesNotMatch(holeMapModel, /primary\.ft > GPS_REMAINING_MAX_FT/);
  assert.match(scorecard, /getCurrentPosition/);
  assert.match(scorecard, /hud: h\(RangeHud/);
  assert.match(scorecard, /compact: true/);
  assert.match(holeMap, /props\.hud/);
  assert.match(html, /score-glove-tools \.scorecard-owner/);
  assert.match(scorecard, /function RangeHud/);
  assert.doesNotMatch(scorecard, /hole-range-hud-len|hud\.holeFt/);
  assert.match(scorecard, /hole-range-hud-throw/);
  assert.match(holeMap, /function ThrowMark/);
  assert.match(holeMap, /function FlyingDisc/);
  assert.match(holeMap, /large \? 13\.7/);
  assert.match(holeMap, /large \? 18/);
  assert.match(holeMap, /props\.large \? 13\.5/);
  assert.match(html, /\.hole-map-watch \.hole-map-throw-label/);
  assert.match(holeMap, /function DiscPlastic/);
  assert.match(holeMap, /tiedye/);
  assert.match(holeMap, /multicolor/);
  assert.match(holeMap, /gvdg-disc-plate-clip/);
  assert.match(holeMap, /flightPoint/);
  assert.match(holeMap, /requestAnimationFrame/);
  assert.match(holeMap, /hole-map-disc-flight/);
  assert.match(holeMap, /throwGroups/);
  assert.match(html, /hole-map-player\.is-stale/);
  assert.match(html, /hole-map-player-photo/);
  assert.match(holeMap, /playerPhotoSrc/);
  assert.match(holeMap, /discColor: props\.discColor/);
  assert.match(holeMap, /hole-map-throw-line/);
  assert.match(holeMap, /Lie /);
  assert.match(holeMap, /Undo/);
  assert.match(scorecard, /addThrow/);
  assert.match(scorecard, /onUndoThrow/);
  assert.match(scorecard, /setScoreFlight/);
  assert.match(scorecard, /holeStatChips/);
  assert.match(scorecard, /onThrows/);
  assert.match(controller, /enqueueRecovery\('throws'/);
  assert.match(controller, /data-disc-color/);
  assert.match(scorecard, /lastThrowHud/);
  assert.match(html, /hole-map-lie-actions/);
  assert.match(html, /hole-map-disc-flight/);
  assert.match(html, /hole-range-hud-throw/);
  assert.match(holeMap, /focus: props\.focus/);
  assert.match(scorecard, /resolveMapFocus/);
  assert.match(scorecard, /nextTeeHud/);
  assert.match(scorecard, /onMarkLie/);
  assert.match(html, /hole-map-focus-btn/);
  assert.match(html, /hole-range-hud-next/);
  assert.match(holeMapModel, /function boundsForFocus/);
  assert.match(scorecard, /hole-range-hud/);
  assert.match(scorecard, /onMapPoint/);
  assert.match(scorecard, /aria-pressed/);
  assert.match(html, /\.hole-map-tee-pad-front \{/);
  assert.match(html, /\.hole-map-basket-flag \{/);
  assert.match(html, /\.hole-map-c1 \{/);
  assert.match(html, /\.hole-map-c2 \{/);
  assert.match(html, /\.hole-range-hud \{/);
  assert.match(html, /\.score-glove-tool\.active \{/);
  assert.match(html, /\.round-tools \{/);
  assert.match(html, /grid-template-columns: repeat\(auto-fit, minmax\(0, 1fr\)\)/);
  assert.match(html, /\.score-glove-dock \{/);
  assert.match(html, /\.score-glove-finish \{/);
  assert.match(html, /\.score-glove-finish-dismiss \{/);
  assert.match(html, /\.confirm-score-row \{/);
  assert.match(html, /flex: 0 1 auto; max-height: min\(38dvh, 20rem\)/);
  assert.doesNotMatch(html, /\.score-player-rail \{/);
  assert.match(html, /\.score-glove-dock \.stepper button \{ width: 44px/);
  assert.match(html, /\.live-round-stats \{/);
  assert.match(html, /overflow: hidden;/);
  assert.match(html, /@media \(max-width: 760px\)/);
  const polish = readFileSync('score-polish.css', 'utf8');
  assert.match(polish, /\.score-glove-stage \.score-outcomes \{[^}]*grid-template-columns/s);
  assert.match(polish, /\.score-glove-stage \.holegrid \{[^}]*flex-wrap: nowrap[^}]*overflow-x: auto/s);
  assert.match(polish, /\.round-tools-sheet > \.score-glove-tools:has\(> \.score-glove-tool:nth-child\(7\)\)/);
  assert.match(polish, /\.score-bottom-layout.*\.hole-map-frame \{[^}]*flex: 1 1 0/s);
  assert.match(scorecard, /new ResizeObserver\(measure\)/);
  assert.match(holeMap, /["]hole-map-frame["], key: "frame"[\s\S]*"hole-map-options"[\s\S]*"hole-map-actions"/);
  assert.match(html, /\.live-stats-mix-legend \{/);
  assert.match(html, /\.live-stats-grid \{/);
  assert.match(html, /grid-auto-rows: minmax\(0, 1fr\)/);
  assert.match(html, /grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/);
  assert.match(html, /display-mode: browser/);
  assert.match(html, /height: 100svh/);
  assert.match(html, /--score-nav-bottom/);
  assert.match(html, /max\(0px, calc\(var\(--score-nav-bottom, 0px\) - var\(--safe-bottom\)\)\)/);
  assert.match(scorecard, /function visibleBottomOverlap/);
  assert.match(scorecard, /useVisibleBottomInset/);
  assert.match(html, /\.score-glove-scores \{/);
  assert.match(html, /\.holegrid \{ display: grid; grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/);
  assert.match(html, /\.weather-strip-compact \{/);
  assert.match(html, /display: flex; align-items: center;/);
  assert.match(html, /\.weather-compact-copy/);
  assert.match(html, /\.weather-strip-compact \.weather-graphic/);
  assert.match(html, /\.weather-strip-compact \.weather-wind,/);
  assert.match(html, /justify-content: center;/);
  assert.match(html, /width: auto; grid-column: auto;/);
  const weather = scoreWeatherSource();
  assert.match(weather, /weather-compact-copy/);
  assert.match(weather, /weather-wind-compact/);
  assert.match(weather, /WeatherGraphic/);
  assert.match(weather, /useResolvedWeather|fetchCourseWeather/);
  assert.match(weather, /graphic: summary && summary.graphic/);
  assert.doesNotMatch(weather, /if \(weather && weather\.current\) void enableCompass\(\)/);
  assert.match(main, /requestCrottsHelp/);
  assert.match(main, /CrottsWidget/);
  assert.doesNotMatch(scorecard, /disabled: current == null/);
  assert.match(scorecard, /Set \$\{row\.label\} on hole \$\{props\.hole\.hole\} to \$\{nextMinus\}/);
  assert.doesNotMatch(html, /\.round-code \{ flex: 1 1 7\.5rem;/);
  assert.doesNotMatch(scorecard, /className: "round-code"/);
  assert.match(scorecard, /compact: true/);
  assert.match(html, /\.holegrid-rel/);
  assert.match(html, /\.holegrid button\.even \{[^}]*var\(--accent\)/s);
  assert.match(html, /\.holegrid button\.over \{[^}]*var\(--team-red\)/s);
  assert.match(html, /\.holegrid button\.under \{[^}]*var\(--under\)/s);
  assert.match(html, /\.holegrid button\.cur\.over \{[^}]*var\(--team-red\)/s);
  assert.match(html, /\.holegrid button\.cur\.under \{[^}]*var\(--under\)/s);
  assert.match(html, /\.holegrid button\.cur\.even \{[^}]*var\(--accent\)/s);
  assert.doesNotMatch(html, /\.holegrid button\.over:not\(\.cur\)/);
  assert.match(html, /\.rel\.even \{ color: var\(--accent\)/);
  assert.match(html, /\.rel\.over \{ color: var\(--team-red\)/);
  assert.match(html, /\.hole-map-satellite/);
  assert.match(html, /\.hole-map-frame/);
  assert.match(html, /\.tee-order-hint/);
  assert.match(html, /\.tee-pos/);
  assert.doesNotMatch(html, /\.honors-chip/);
  assert.match(html, /\.hole-map-compact/);
  assert.match(html, /\.hole-map-player/);
  assert.match(html, /\.hole-map-player-dot/);
  assert.doesNotMatch(legacy, /const head = el\('div', 'hole-head'\)/);
  assert.doesNotMatch(legacy, /const box = el\('div', 'card'\)/);
  assert.doesNotMatch(legacy, /const row = el\('div', 'prow'/);
  assert.doesNotMatch(legacy, /const grid = el\('div', 'holegrid'\)/);
  assert.doesNotMatch(legacy, /document\.createElement\('select'\)/);
  assert.doesNotMatch(scorecard, /createRoot|getElementById\("app"\)|replaceChildren/);
});

test('PDGA tee order puts the previous-hole winner first and keeps ties stable', async () => {
  const { applyTeeOrder, buildScorecardViewState, scoreRows } = await import(new URL('../src/score-app/score-view-model.js', import.meta.url));
  const base = {
    holes: [{ hole: 1, par: 3 }, { hole: 2, par: 3 }, { hole: 3, par: 3 }],
    cardmates: [
      { index: 0, name: 'Kevin', isMe: true, scores: { 1: 3, 2: 4 } },
      { index: 1, name: 'Aaron', scores: { 1: 2, 2: 4 } },
      { index: 2, name: 'Tyler', scores: { 1: 3, 2: 3 } },
    ],
    myIndex: 0,
    roundConfig: { groupFormat: 'singles', scoringStyle: 'stroke' },
    scoreTargets: [],
    snap: { standings: [] },
  };

  const listed = scoreRows({ ...base, holeIdx: 0 });
  const firstTee = applyTeeOrder(base, listed, 0, 0);
  assert.deepEqual(firstTee.rows.map((row) => row.label), ['Kevin', 'Aaron', 'Tyler']);
  assert.equal(firstTee.honorsReady, false);
  assert.equal(firstTee.hint, 'Tee order: Kevin · then Aaron, Tyler');

  const hole2 = applyTeeOrder(base, listed, 1, 0);
  assert.deepEqual(hole2.rows.map((row) => row.label), ['Aaron', 'Kevin', 'Tyler']);
  assert.equal(hole2.honorsReady, true);
  assert.equal(hole2.hint, 'Honors: Aaron · then Kevin, Tyler');

  const hole3 = applyTeeOrder(base, listed, 2, 0);
  assert.deepEqual(hole3.rows.map((row) => row.label), ['Tyler', 'Aaron', 'Kevin']);
  assert.equal(hole3.hint, 'Honors: Tyler · then Aaron, Kevin');

  const waiting = applyTeeOrder({
    ...base,
    cardmates: [
      { index: 0, name: 'Kevin', isMe: true, scores: { 1: 3 } },
      { index: 1, name: 'Aaron', scores: { 1: 2 } },
      { index: 2, name: 'Tyler', scores: { 1: 3 } },
    ],
  }, listed, 2, 0);
  assert.deepEqual(waiting.rows.map((row) => row.label), ['Aaron', 'Kevin', 'Tyler']);
  assert.equal(waiting.honorsReady, false);
  assert.equal(waiting.hint, 'Tee order after hole 2 scores');

  const view = buildScorecardViewState({
    state: { ...base, holeIdx: 1, conflicts: [], missing: [], scoreTargetError: null, weather: null, pots: null },
    mode: 'round',
    roundCode: 'QA1234',
    scorerIndex: 0,
    teeSign: null,
  });
  assert.equal(view.rows[0].label, 'Aaron');
  assert.equal(view.rows[0].honors, true);
  assert.equal(view.rows[0].teePosition, 1);
  assert.equal(view.rows[1].label, 'Kevin');
  assert.equal(view.teeOrderHint, 'Honors: Aaron · then Kevin, Tyler');

  const doubles = applyTeeOrder({
    holes: [{ hole: 1, par: 3 }, { hole: 2, par: 3 }],
    cardmates: [
      { index: 0, name: 'A', scores: { 1: 4 } },
      { index: 1, name: 'B', scores: { 1: 4 } },
      { index: 2, name: 'C', scores: { 1: 3 } },
      { index: 3, name: 'D', scores: { 1: 3 } },
    ],
    roundConfig: { groupFormat: 'doubles', scoringStyle: 'stroke' },
    scoreTargets: [
      { id: 'pair:red', type: 'pair', label: 'Red', members: ['A', 'B'], playerIndexes: [0, 1] },
      { id: 'pair:blue', type: 'pair', label: 'Blue', members: ['C', 'D'], playerIndexes: [2, 3] },
    ],
  }, [
    { type: 'pair', targetId: 'pair:red', label: 'Red', playerIndexes: [0, 1] },
    { type: 'pair', targetId: 'pair:blue', label: 'Blue', playerIndexes: [2, 3] },
  ], 1, 0);
  assert.deepEqual(doubles.rows.map((row) => row.label), ['Blue', 'Red']);
  assert.equal(doubles.hint, 'Honors: Blue · then Red');
});

test('scorecard and watch open on the hole in progress', async () => {
  const {
    activeHoleIndex,
    cardHoleComplete,
    fieldActiveHoleIndex,
  } = await import(new URL('../src/score-app/score-view-model.js', import.meta.url));
  const holes = Array.from({ length: 18 }, (_, i) => ({ hole: i + 1, par: 3 }));
  function completeFromScores(scores) {
    return (hole) => typeof scores[hole] === 'number';
  }

  assert.equal(activeHoleIndex({ holes, startingHole: 1, isHoleComplete: () => false }), 0);
  assert.equal(activeHoleIndex({
    holes,
    startingHole: 1,
    isHoleComplete: completeFromScores({ 1: 3, 2: 3, 3: 4, 4: 3 }),
  }), 4);

  const shotgun = { 8: 3, 9: 3, 10: 4 };
  assert.equal(activeHoleIndex({
    holes,
    startingHole: 8,
    isHoleComplete: completeFromScores(shotgun),
  }), 10);

  assert.equal(activeHoleIndex({
    holes,
    startingHole: 17,
    isHoleComplete: completeFromScores({ 17: 3, 18: 3, 1: 2 }),
  }), 1);

  const finished = {};
  for (let hole = 1; hole <= 18; hole++) finished[hole] = 3;
  assert.equal(activeHoleIndex({
    holes,
    startingHole: 1,
    isHoleComplete: completeFromScores(finished),
  }), 17);
  assert.equal(activeHoleIndex({
    holes,
    startingHole: 8,
    isHoleComplete: completeFromScores(finished),
  }), 6);

  const cardState = {
    holes,
    cardmates: [
      { index: 0, name: 'Kevin', isMe: true, scores: { 1: 3, 2: 4 } },
      { index: 1, name: 'Aaron', scores: { 1: 2 } },
    ],
    roundConfig: { groupFormat: 'singles', scoringStyle: 'stroke' },
    scoreTargets: [],
  };
  assert.equal(cardHoleComplete(cardState, 1, 0), true);
  assert.equal(cardHoleComplete(cardState, 2, 0), false);
  assert.equal(activeHoleIndex({
    holes,
    startingHole: 1,
    isHoleComplete: (hole) => cardHoleComplete(cardState, hole, 0),
  }), 1);

  assert.equal(fieldActiveHoleIndex({
    holes,
    players: [
      { name: 'A', startingHole: 1, scores: { 1: 3, 2: 3, 3: 3, 4: 3, 5: 3 } },
      { name: 'B', startingHole: 1, scores: { 1: 3, 2: 3, 3: 3, 4: 3, 5: 4 } },
      { name: 'C', startingHole: 1, scores: { 1: 3, 2: 3, 3: 3, 4: 3, 5: 3 } },
      { name: 'D', startingHole: 1, scores: { 1: 4 } },
    ],
  }), 5);

  const controller = scoreControllerSource();
  const watch = readFileSync('src/score-app/watch-view.js', 'utf8');
  assert.match(controller, /activeHoleIndex\(/);
  assert.match(controller, /fieldActiveHoleIndex\(/);
  assert.match(controller, /cardHoleComplete\(S, hole, S\.scorerIndex\)/);
  assert.match(watch, /props\.activeHoleIndex/);
  assert.match(watch, /followLive/);
});

test('stepper minus from blank sets birdie; minus from 1 clears the hole', async () => {
  const { nextHoleScore } = await import(new URL('../src/score-app/score-view-model.js', import.meta.url));
  assert.equal(nextHoleScore(null, 3, 'plus'), 3);
  assert.equal(nextHoleScore(null, 3, 'minus'), 2);
  assert.equal(nextHoleScore(null, 4, 'minus'), 3);
  assert.equal(nextHoleScore(null, 2, 'minus'), 1);
  assert.equal(nextHoleScore(2, 3, 'minus'), 1);
  assert.equal(nextHoleScore(1, 3, 'minus'), null);
  assert.equal(nextHoleScore(1, 3, 'plus'), 2);
  const controller = scoreControllerSource();
});

test('live CTP and ace pot strip uses public event reads without scoring writes', () => {
  const controller = scoreControllerSource();
  const scorecard = scorecardViewSource();
  const watch = readFileSync('src/score-app/watch-view.js', 'utf8');
  const pots = readFileSync('src/score-app/pots-strip.js', 'utf8');
  const model = readFileSync('src/shared/live-pots-model.js', 'utf8');
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  assert.match(controller, /\/events\/' \+ EVENT_ID \+ '\/ctps'/);
  assert.match(controller, /\/events\/' \+ EVENT_ID \+ '\/ace-pot'/);
  assert.match(controller, /LIVE \+ '\/ctp'/);
  assert.match(controller, /auth: false, guest: false/);
  assert.match(controller, /startPotsPolling\(\)/);
  assert.doesNotMatch(controller, /\/admin\/events\/.*\/ctps/);
  assert.doesNotMatch(controller, /store-credit/);
  assert.match(scorecard, /PotsStrip/);
  assert.match(scorecard, /function CtpClaim/);
  assert.match(scorecard, /ctp-badge/);
  assert.match(watch, /PotsStrip/);
  assert.match(pots, /data-react-live-pots/);
  assert.match(model, /export function buildLivePots/);
  assert.match(html, /\.pots-strip/);
  assert.match(html, /\.holegrid button\.ctp/);
});

test('spectator watch mode loads the public snapshot and never joins the card', () => {
  const controller = scoreControllerSource();
  const main = scoreMainSource();
  const watch = readFileSync('src/score-app/watch-view.js', 'utf8');
  const shared = readFileSync('src/shared/live-watch.js', 'utf8');
  assert.match(shared, /export function liveWatchHref/);
  assert.match(controller, /const ROUND_CODE = liveRoundCodeFromSearch\(params\)/);
  assert.match(controller, /const WATCH = isLiveWatchRequest\(params\)/);
  assert.match(controller, /function startWatch\(\)/);
  assert.match(controller, /const response = await get\(LIVE\)/);
  assert.match(controller, /if \(WATCH && \(EVENT_ID \|\| ROUND_CODE \|\| WATCH_KEY\)\)/);
  assert.match(controller, /createSpectatorTransport/);
  assert.match(main, /WatchView/);
  assert.match(watch, /data-react-live-watch/);
  assert.match(watch, /Copy watch link/);
  assert.match(watch, /HoleMap/);
  assert.match(watch, /function WatchHoles/);
  assert.match(watch, /props\.activeHoleIndex/);
  assert.match(watch, /followLive/);
  assert.match(watch, /function WatchTeeSign/);
  assert.match(watch, /playerLocations/);
  assert.match(watch, /watchFollowPlayer/);
  assert.match(watch, /throwsKey/);
  assert.match(watch, /scoreFlight/);
  assert.match(watch, /function WatchReplayBar/);
  assert.match(watch, /watchReplayVisibleThrows/);
  assert.match(watch, /final: "Final"/);
  assert.match(watch, /props\.status === "final"/);
  assert.match(watch, /function WatchFollowBar/);
  assert.match(watch, /function WatchMatchCards/);
  assert.match(watch, /function WatchStrokeStrip/);
  assert.match(watch, /watchHoleScoreChips/);
  assert.match(watch, /watchStrokeHoleChips/);
  assert.match(watch, /watchMatchCards/);
  assert.match(controller, /function watchHoleViews\(\)/);
  assert.match(controller, /holes: snap \? watchHoleViews\(\) : \[\]/);
  assert.match(controller, /players: Array.isArray\(snap\?\.players\)/);
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  assert.match(html, /\.hole-map-score-chip/);
  assert.match(html, /\.watch-match-card/);
  assert.match(html, /\.watch-stroke-strip/);
  assert.match(html, /\.watch-replay/);
  assert.match(html, /\.watch-view \{ display: grid/);
  assert.match(html, /\.watch-holes \.hole-map-frame/);
  assert.match(html, /aspect-ratio: 16 \/ 20\.25/);
  assert.match(html, /max-height: min\(70dvh, 42rem\)/);
  assert.match(watch, /large: true/);
  assert.match(html, /\.watch-actions/);
  assert.match(controller, /LIVE \+ '\/location'/);
  assert.match(controller, /watchPosition/);
  assert.match(controller, /function applyPlayerLocations/);
  assert.match(controller, /function locationStamp/);
  assert.match(controller, /function bindLiveLocationLifecycle/);
  assert.match(controller, /visibilitychange/);
  assert.match(controller, /pageshow/);
  assert.match(watch, /throwGroups/);
  const watchBody = watch.slice(watch.indexOf("export function WatchView"));
  assert.ok(watchBody.indexOf("h(WatchHoles") < watchBody.indexOf("Live leaderboard"));
  assert.ok(watchBody.indexOf("Live leaderboard") < watchBody.indexOf("Round weather"));
  const watchBoot = controller.slice(controller.indexOf('function startWatch'), controller.indexOf('function watchRoundCode'));
  assert.match(watchBoot, /watchableLiveSnapshot/);
  assert.match(watchBoot, /\/rounds\/' \+ ROUND_CODE \+ '\/results'/);
  assert.match(watchBoot, /casualReplaySnapshot/);
  assert.doesNotMatch(watchBoot, /\/join/);
  assert.doesNotMatch(watch, /keepScoreHref|Keep score/);
  assert.match(controller, /join-approve/);
  assert.match(controller, /Waiting on the card/);
});

test("live scoring lets members mark tee pads and baskets for the club map", () => {
  const controller = scoreControllerSource();
  const scorecard = readFileSync('src/score-app/scorecard-view.js', 'utf8');
  const holeMap = readFileSync('src/shared/hole-map.js', 'utf8');
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  assert.match(controller, /LIVE \+ '\/map-mark'/);
  assert.match(controller, /function postMapMark/);
  assert.match(controller, /onMapMark: memberToken\(\)/);
  assert.match(scorecard, /onMarkTee/);
  assert.match(scorecard, /onMarkPin/);
  assert.match(scorecard, /accuracyM/);
  assert.match(holeMap, /Mark tee/);
  assert.match(holeMap, /Mark pin/);
  assert.match(html, /\.hole-map-survey-btn/);
});

test("hole maps overlay a landing-zone heatmap of saved marked lies", () => {
  const holeMap = readFileSync("src/shared/hole-map.js", "utf8");
  const heatmap = readFileSync("src/shared/hole-heatmap.js", "utf8");
  const html = `${readFileSync("score.html", "utf8")}\n${readFileSync("score-page.css", "utf8")}`;
  const scorecard = scorecardViewSource();
  const watch = readFileSync("src/score-app/watch-view.js", "utf8");
  const controller = scoreControllerSource();
  assert.match(holeMap, /useHoleHeatmap/);
  assert.match(holeMap, /HeatmapLayer/);
  assert.match(holeMap, /"Heat"/);
  assert.match(heatmap, /splatHeatmap/);
  assert.match(heatmap, /\/layouts\/" \+ encodeURIComponent\(String\(id\)\) \+ "\/heatmap/);
  assert.match(html, /\.hole-map-heat \{/);
  assert.match(html, /mix-blend-mode: screen/);
  assert.match(scorecard, /layoutId: props\.layoutId/);
  assert.match(watch, /layoutId: props\.layoutId/);
  assert.match(controller, /layoutId: S\.layoutId \|\| snap\?\.layoutId \|\| null/);
});

test("watch follow prefers the most recently marked player on the hole", async () => {
  const {
    watchFollowPlayer,
    watchHoleThrows,
  } = await import(new URL("../src/score-app/score-view-model.js", import.meta.url));
  const players = [
    { index: 0, name: "KG", throwAt: 10, throws: { 1: [{ lat: 35.1, lng: -77.1, n: 1 }] } },
    { index: 1, name: "JR", throwAt: 20, throws: { 1: [{ lat: 35.2, lng: -77.2, n: 1 }, { lat: 35.21, lng: -77.21, n: 2 }] } },
  ];
  const latest = watchFollowPlayer({ players, hole: 1 });
  assert.equal(latest && latest.name, "JR");
  assert.equal(watchHoleThrows(latest, 1).length, 2);
  const pinned = watchFollowPlayer({ players, hole: 1, followIndex: 0 });
  assert.equal(pinned && pinned.name, "KG");
});

test('live scoring paints the signed-in player dashboard theme onto the score page', () => {
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  const main = scoreMainSource();
  const controller = scoreControllerSource();
  const session = readFileSync('src/shared/player-theme-session.js', 'utf8');
  assert.match(html, /body\.player-theme-page/);
  assert.match(html, /body\.player-theme-active/);
  assert.match(html, /--player-theme-image/);
  assert.match(main, /from "\.\.\/shared\/player-theme-chrome\.js"/);
  assert.match(main, /usePlayerThemeSession/);
  const chrome = readFileSync('src/shared/player-theme-chrome.js', 'utf8');
  assert.match(chrome, /togglePlayerThemeMode/);
  assert.match(chrome, /playerTheme\.mode === "dark"/);
  assert.match(controller, /notifyScoreAuthChanged/);
  assert.match(session, /\/me\/dashboard-theme/);
  assert.match(session, /gvdg:score-auth/);
});

test('live scoring disc uses the member plastic from profile prefs', () => {
  const html = `${readFileSync('score.html', 'utf8')}\n${readFileSync('score-page.css', 'utf8')}`;
  const main = scoreMainSource();
  const more = readFileSync('src/members-app/more-page.js', 'utf8');
  const picker = readFileSync('src/members-app/disc-color-picker.js', 'utf8');
  const disc = readFileSync('src/shared/disc-color.js', 'utf8');
  assert.match(main, /from "\.\.\/shared\/disc-color\.js"/);
  assert.match(main, /useDiscColorSession\(\)/);
  assert.match(html, /fill: var\(--disc-plate\)/);
  assert.match(more, /DiscColorPicker/);
  assert.match(picker, /Live scoring disc/);
  assert.match(disc, /\/me\/disc-color/);
});

test('score weather strip is React-owned without legacy DOM replacement', () => {
  const controller = scoreControllerSource();
  const scorecard = scorecardViewSource();
  const weather = scoreWeatherSource();
  const sharedWeather = readFileSync('src/shared/weather-model.js', 'utf8');
  assert.match(scorecard, /React\.lazy\(\(\) => import\("\.\/weather-strip\.js"\)\.then\(\(m\) => \(\{ default: m\.WeatherStrip \}\)\)\)/);
  assert.match(scorecard, /h\(WeatherStrip, \{ compact: true, scorecard: true/);
  assert.match(controller, /extrasChanged\) renderHole\(\); return;/);
  assert.match(scoreViewModelSource(), /weather: state\.weather/);
  assert.match(weather, /export function WeatherStrip\(props\)/);
  assert.match(weather, /from "\.\.\/shared\/weather-model\.js"/);
  assert.doesNotMatch(weather, /weatherApi|GVDGWeather/);
  assert.doesNotMatch(sharedWeather, /GVDGWeather|createElement|appendChild|replaceChildren/);
  assert.match(sharedWeather, /currentWeatherSummary/);
  assert.match(sharedWeather, /windArrowModel/);
  assert.match(sharedWeather, /subscribeCompass/);
  assert.doesNotMatch(scorecard, /WeatherSlot/);
  assert.doesNotMatch(controller, /function roundWeatherNode\(\)/);
  assert.doesNotMatch(controller, /function refreshWeatherStrip\(\)/);
  assert.doesNotMatch(controller, /querySelector\('\.weather-strip'\)/);
  assert.doesNotMatch(controller, /replaceWith\(fresh\)/);
  assert.doesNotMatch(controller, /GVDGWeather\.buildWeatherStrip\(document/);
});

test('compact score names preserve mononyms and team labels and keep common surname particles and suffixes together', () => {
  assert.deepEqual(scoreNameParts('Taylor Morgan', { type: 'player' }), { given: 'Taylor', surname: 'Morgan' });
  assert.deepEqual(scoreNameParts('Ana María de la Cruz'), { given: 'Ana María', surname: 'de la Cruz' });
  assert.deepEqual(scoreNameParts('Avery van der Meer Jr.'), { given: 'Avery', surname: 'van der Meer Jr.' });
  assert.equal(scoreNameParts('Solo'), null);
  assert.equal(scoreNameParts('Northern Lights', { type: 'pair', playerIndexes: [0, 1] }), null);
  assert.equal(scoreNameParts('Northern Lights', { playerIndexes: [0, 1] }), null);
});
