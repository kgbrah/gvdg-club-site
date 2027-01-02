import { createScoreDialogRenderer } from "./dialogs.js";
import { createScoreNotificationsRenderer } from "./notifications.js";
import {
    activeHoleIndex,
    buildScorecardViewState,
    cardHoleComplete,
    isDoublesScoring,
    isMatchplayScoring,
    isPuttingScoring,
    nextHoleScore,
    nextPuttingScore,
    playOrderStep,
    scorePendingKey,
    scorecardChoices,
    startingHoleForState,
    strokesForRow,
    throwsByScorer,
} from "./score-view-model.js";
import { resolveApiBase } from "../shared/api-base.js";
import { readMemberToken } from "../shared/member-session.js";
import { createWakeLock } from "../shared/wake-lock.js";
import { isTransientMineFailure, readMineCache, secureMineCacheKey, writeMineCache } from "./score-session-cache.js";
import { OFFLINE_ID } from "../shared/offline-round.js";
import { readOpenPlayToken } from "./open-play-session.js";
import { isLiveWatchRequest, liveRoundCodeFromSearch } from "../shared/live-watch.js";
import { watchKeyFromLocation } from "../shared/spectator-link.js";
import { holeWinners, winnerColor } from "../shared/matchplay-colors.js";
import { roundRecoveryScope } from "./round-recovery.js";
import { fieldLog, fieldRedactNames, fieldTestOn } from "../shared/field-test-gate.js";
import { parseShotRows, shotPoint } from "../shared/shot-ledger.js";
import { shotLedgerState, statsFromShotLedgers } from "./shot-ledger-model.js";
import { decodeJwtPayload } from "../shared/player-theme-session.js";
import { createScoreRecoveryController } from "./score-recovery-controller.js";
import { createScoreLiveSync } from "./score-live-sync.js";
import { createScoreAuthController } from "./score-auth-controller.js";
import { createScoreFinishController } from "./score-finish-controller.js";
import { createScoreRoundSetupController } from "./score-round-setup-controller.js";
import { createScoreShareWatchController } from "./score-share-watch-controller.js";

export function startScoreApp(options) {
    "use strict";
    options = options || {};
    const API_BASE = resolveApiBase({ datasetKeys: ['apiBase'] });

    const GUESTREG_KEY = 'gvdg_guest_regs';
    const params = new URLSearchParams(location.search);
    const EVENT_ID = (params.get('event') || '').replace(/[^0-9]/g, '');
    const ROUND_CODE = liveRoundCodeFromSearch(params);
    const MODE = ROUND_CODE ? 'round' : (EVENT_ID ? 'event' : 'home'); // event scoring · casual round · home
    const offlineReturn = MODE === 'home' && OFFLINE_ID.test(params.get('returnToOffline') || '') ? params.get('returnToOffline') : null;
    const COURSE_QUERY = MODE === 'home' ? String(params.get('course') || '').trim() : '';
    const WATCH = isLiveWatchRequest(params);
    const WATCH_KEY = WATCH && !EVENT_ID ? watchKeyFromLocation(location) : null;
    const LIVE = WATCH_KEY ? '/watch-round' : ROUND_CODE ? ('/rounds/' + ROUND_CODE + '/live') : ('/events/' + EVENT_ID + '/live');
    // A guest scores an EVENT via their registration token (URL ?gt= or saved at registration).
    // Casual rounds accept a member session OR an open-play scoring token (no club PIN).
    function guestTokenStored() { try { const a = JSON.parse(localStorage.getItem(GUESTREG_KEY) || '{}'); return (a[EVENT_ID] && a[EVENT_ID].guestToken) || null; } catch (e) { return null; } }
    const GUEST_TOKEN = MODE === 'event' ? (params.get('gt') || guestTokenStored()) : null;

    const dialogs = createScoreDialogRenderer();
    const notifications = createScoreNotificationsRenderer();
    const scoreBody = options && options.body;
    const scoreShell = options && options.shell;
    const S = { holes: [], cardId: null, myIndex: null, scorerIndex: null, cardmates: [], joinRequests: [], snap: null, holeIdx: 0, ws: null, wsTimer: null, status: null, conflicts: [], missing: [], courseName: null, layoutName: null, lastRev: -1, liveWriteSeen: false, udiscCourseId: null, roundConfig: null, scoreTargets: [], scoreTargetError: null, weather: null, pots: null, playerLocations: [], cardLocked: false, cardAttestation: { agreedIndexes: [], neededIndexes: [], complete: false }, finishConfirmOpen: false, handicaps: null, handicapLayoutId: null, handicapLoading: false, handicapTicket: 0, bagDiscs: [], bagThrowGroups: [], bagLoadedFor: null };
    const wakeLock = createWakeLock();
    let phoneActivitySession = null;
    let mineRequest = 0;
    let ratingAnchorStarted = false;
    let joinPoll = null;

    // ---------- identity & notifications ----------
    function memberToken() { return readMemberToken() || null; }
    function phoneActivityApi() {
        const token = memberToken();
        if (!token) { phoneActivitySession = null; return null; }
        if (phoneActivitySession?.token !== token) {
            const credential = { type: 'bearer', token };
            phoneActivitySession = { token, request: (path, options = {}) => api(path, { ...options, guest: false, credential }) };
        }
        return phoneActivitySession.request;
    }
    function scoringCredential() {
        const member = memberToken();
        if (member) return { type: 'bearer', token: member };
        const token = MODE === 'event' ? GUEST_TOKEN : readOpenPlayToken();
        return { type: MODE === 'event' ? 'guest' : 'bearer', token };
    }
    function scoringToken() { return scoringCredential().token; }
    function sameCredential(credential) {
        const current = scoringCredential();
        return Boolean(credential && credential.token && credential.type === current.type && credential.token === current.token);
    }
    function hasScoringIdentity() { return !!(memberToken() || readOpenPlayToken()); }

    function toast(msg) {
        notifications.showToast(msg);
    }
    // A loud, sticky, top-of-screen alert (with a buzz) when the card has a scoring conflict. Tap to dismiss.
    function conflictAlert(msg) {
        if (navigator.vibrate) { try { navigator.vibrate([120, 60, 120]); } catch (e) {} }
        const values = Array.isArray(msg.values) && msg.values.length ? msg.values.join(' vs ') : ((msg.from != null && msg.to != null) ? (msg.from + ' vs ' + msg.to) : 'scores do not match');
        const text = 'Scoring conflict - Hole ' + msg.hole + ', ' + (msg.playerName || 'a player') + ': ' + values + '. Confirm with your card.';
        notifications.showConflict(text);
    }
    function setOnline(on) { notifications.setOnline(on); }

    function setShellHeader(nextHeader) {
        if (scoreShell && typeof scoreShell.setHeader === 'function') scoreShell.setHeader(nextHeader);
    }
    function resetShellHeader() {
        setShellHeader({ showLeaderboard: false, subtitle: 'Greenville Disc Golf Club', title: 'Live Scoring' });
    }

    // ---------- API (member Bearer token OR guest ?gt=/guestToken) ----------
    async function api(path, opts = {}) {
        const headers = { ...opts.headers };
        let url = path;
        const credential = opts.credential || scoringCredential();
        const token = opts.auth !== false && credential.type === 'bearer' ? credential.token : null;
        const guest = opts.guest !== false && credential.type === 'guest' ? credential.token : null;
        if (token) headers.Authorization = 'Bearer ' + token;
        if (guest) url += (url.includes('?') ? '&' : '?') + 'gt=' + encodeURIComponent(guest);
        let body = opts.body;
        if (body !== undefined && !opts.raw) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(guest ? { guestToken: guest, ...body } : body);
        }
        const abort = opts.timeout ? new AbortController() : null;
        const timer = abort ? setTimeout(() => abort.abort(), opts.timeout) : null;
        try {
            const method = opts.method || 'GET';
            const cache = method === 'GET' && opts.auth === false && !opts.fresh && !guest && /^\/courses(?:\/[^/?]+\/(?:layouts|positions))?$/.test(url)
                ? 'default'
                : 'no-store';
            const response = await fetch(API_BASE + url, { method, headers, body, cache, signal: abort?.signal });
            const retryAfter = response.headers.get('Retry-After');
            if (!response.ok) {
                const errData = await response.json().catch(() => null);
                return { ok: false, status: response.status, data: errData, retryAfter };
            }
            const data = await response.json().catch(() => null);
            return { ok: true, status: response.status, data, retryAfter };
        } catch {
            return { ok: false, status: 0, data: null, neterr: true };
        } finally {
            clearTimeout(timer);
        }
    }

    // ---------- score state & card mutations ----------
    function currentScorerIndex() {
        const choices = scorecardChoices(S);
        if (!choices.length) return null;
        if (choices.some((p) => p.index === S.scorerIndex)) return S.scorerIndex;
        const mine = choices.find((p) => p.index === S.myIndex);
        S.scorerIndex = (mine || choices[0]).index;
        return S.scorerIndex;
    }
    function setConflicts(rows) {
        S.conflicts = (Array.isArray(rows) ? rows : []).filter((c) => c && c.cardId === S.cardId);
    }
    function setMissing(rows) {
        // Holes with no living consensus score yet (guests are optional). Drives the
        // "what's blocking finalize" panel; scoped to our own card.
        S.missing = (Array.isArray(rows) ? rows : []).filter((m) => m && m.cardId === S.cardId);
    }
    function upsertConflict(msg) {
        if (!msg || msg.cardId !== S.cardId) return;
        S.conflicts = S.conflicts.filter((c) => !((msg.targetId && c.targetId === msg.targetId || !msg.targetId && c.playerIndex === msg.playerIndex) && c.hole === msg.hole));
        if (Array.isArray(msg.values) && msg.values.length > 1) S.conflicts.push({ cardId: msg.cardId, playerIndex: msg.playerIndex, playerName: msg.playerName, targetId: msg.targetId, label: msg.label, hole: msg.hole, values: msg.values });
    }

    function postThrows(hole, edit, scorerIndex) {
        if (scorerIndex == null || scorerIndex !== currentScorerIndex()) return;
        void enqueueRecovery('throws', () => {
            const previous = throwsByScorer(S, scorerIndex)[hole] || [];
            const throws = edit(previous).map((point) => ({ lat: Number(point.lat.toFixed(5)), lng: Number(point.lng.toFixed(5)), n: point.n }));
            if (throws.length === previous.length) return null;
            if (throws.length > 18) { toast('This hole already has 18 marked lies'); return null; }
            const discColor = document.documentElement?.getAttribute('data-disc-color');
            const body = { hole, throws, scorerIndex, ...(discColor ? { discColor } : {}) };
            return { body, previous };
        });
    }
    function mergeShotLedgerCell(scorerIndex, hole, ledger) {
        const ledgers = S.shotLedgers || (S.shotLedgers = {});
        const book = ledgers[scorerIndex] || (ledgers[scorerIndex] = {});
        if (ledger.version >= (book[hole]?.version ?? 0)) book[hole] = ledger;
    }
    function mergePrivateShotLedgers(ledgers) {
        for (const [scorer, book] of Object.entries(ledgers || {})) {
            for (const [hole, ledger] of Object.entries(book)) mergeShotLedgerCell(scorer, hole, ledger);
        }
    }
    async function refreshShotLedgers() {
        const context = getRecovery();
        if (!isCurrentRecovery(context) || !navigator.onLine) return;
        const result = await api(LIVE + '/mine', { credential: context.credential, timeout: 12000 });
        if (!isCurrentRecovery(context) || !result.ok || result.data?.recoveryRoundId !== context.scope.roundId ||
            result.data?.playerIndex !== context.scope.actorIndex || result.data?.cardId !== context.scope.cardId) return;
        mergePrivateShotLedgers(result.data.shotLedgers);
        persistMineCache();
        renderHole();
    }
    async function postShots(hole, scorerIndex, model, next) {
        const rows = parseShotRows(next);
        if (!rows) { toast('Check the shot details and try again'); return false; }
        return enqueueRecovery('shots', () => {
            if (scorerIndex !== currentScorerIndex() || !S.holes.some((row) => row.hole === hole.hole)) return null;
            const current = shotLedgerState(S, scorerIndex, hole);
            if (!current || current.revision !== model.revision || current.target.id !== model.target.id ||
                current.target.binding !== model.target.binding) {
                toast('These shots changed. Review the current ledger before saving.');
                return null;
            }
            return {
                body: { hole: hole.hole, scorerIndex, ledger: { targetId: model.target.id, binding: model.target.binding, rows,
                    geometry: { tee: shotPoint(model.geometry.tee), target: shotPoint(model.geometry.target) } } },
                previous: model.revision,
            };
        });
    }
    function patchHoleMarker(hole, kind, point) {
        const row = (S.holes || []).find(function (h) { return h && h.hole === hole; });
        if (!row || !point) return;
        const label = kind === 'tee'
            ? ((row.tee && row.tee.label) || 'Tee')
            : ((row.target && row.target.label) || 'Basket');
        const marker = { label: label, lat: point.lat, lng: point.lng };
        if (kind === 'tee') row.tee = marker;
        else row.target = marker;
    }
    function postMapMark(kind, hole, fix, reason) {
        if (reason === 'gps_inaccurate') { toast('GPS needs ±49 ft or better — hold steady or step into clearer sky'); return; }
        if (!memberToken()) { toast('Sign in to help map this course'); return; }
        if (S.status === 'final') { toast('This round is already final'); return; }
        const lat = fix && fix.lat;
        const lng = fix && fix.lng;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) { toast('Need GPS to mark that'); return; }
        const body = { hole: hole, kind: kind, lat: lat, lng: lng };
        if (Number.isFinite(fix.accuracyM)) body.accuracyM = fix.accuracyM;
        void api(LIVE + '/map-mark', { method: 'POST', body: body }).then(function (r) {
            if (r.ok && r.data) {
                patchHoleMarker(hole, kind, r.data.consensus || r.data.point);
                if (r.data.published) toast(kind === 'tee' ? 'Tee pad published on the club map' : 'Basket published on the club map');
                else toast((kind === 'tee' ? 'Tee pad saved' : 'Basket saved') + ' · ' + String(r.data.members || 1) + ' mark' + (r.data.members === 1 ? '' : 's'));
                renderHole();
                return;
            }
            if (r.status === 401 || r.status === 403) toast('Sign in to help map this course');
            else if (r.data && r.data.error === 'gps_inaccurate') toast('GPS needs ±49 ft or better — hold steady or step into clearer sky');
            else if (r.data && r.data.error === 'too_far') toast('That mark is too far from this hole');
            else if (r.data && r.data.error === 'off_course') toast('That GPS point is off this course');
            else if (r.data && r.data.error === 'rate_limited') toast('Slow down a second');
            else toast('Could not save that map mark');
        });
    }
    function postScore(row, hole, strokes, viewScorer, step) {
        const scorerIndex = currentScorerIndex();
        if (viewScorer !== undefined && viewScorer !== scorerIndex) return;
        if (scorerIndex == null) { toast('Choose a scorecard'); return; }
        void enqueueRecovery('score', () => {
            const key = scorePendingKey(scorerIndex, row.index, hole, row.targetId);
            const player = S.cardmates.find((mate) => mate.index === row.playerIndexes?.[0]);
            const previous = S.optimisticScores.has(key) ? S.optimisticScores.get(key) : player?.scorecards?.[hole]?.['player:' + scorerIndex] ?? null;
            let value = strokes;
            if (step === "plus" || step === "minus") {
                const current = strokesForRow(S, row, hole, scorerIndex);
                const par = S.holes.find((entry) => entry.hole === hole)?.par;
                value = (isPuttingScoring(S) ? nextPuttingScore : nextHoleScore)(current, par, step);
            }
            const body = { scorerIndex, hole, strokes: value };
            if (row.targetId) body.targetId = row.targetId;
            else body.index = row.index;
            return { body, previous };
        });
    }
    async function postCtpVote(ctp, nomineeIndex) {
        const scorerIndex = currentScorerIndex();
        if (scorerIndex == null) { toast('Choose a scorecard'); return; }
        const r = await api(LIVE + '/ctp', { method: 'POST', body: { ctpId: Number(ctp.id), nomineeIndex: nomineeIndex, scorerIndex: scorerIndex } });
        if (r.ok) { S.snap = r.data; mergeFromSnap(); renderHole(); }
        else if (r.status === 403) toast('Everyone on this card has to agree — vote as yourself');
        else if (r.status === 401) toast('Session expired — sign in again');
        else if (r.status === 409) toast('Round isn’t live');
        else if (r.status === 404) toast('That CTP isn’t on this event');
        else if (r.data && r.data.error === "not_in_ctp") toast('That player isn’t in the CTP');
        else if (r.data && r.data.error === "wrong_division") toast('That CTP is a different division');
        else toast('Could not mark CTP');
    }

    // ---------- views ----------
    function renderScoreBody(kind, props) {
        if (!scoreBody || typeof scoreBody.render !== 'function') throw new Error('Missing score body renderer');
        scoreBody.render(kind, props);
    }
    function renderAuthFlow(props) {
        resetShellHeader();
        renderScoreBody('auth', props);
        return true;
    }
    function renderSetupFlow(props) {
        resetShellHeader();
        renderScoreBody('setup', props);
        return true;
    }
    function renderStatusView(props) {
        resetShellHeader();
        renderScoreBody('status', props);
        return true;
    }
    function renderLoading() {
        return renderStatusView({ mode: 'loading' });
    }
    function renderMessage(title, sub, withRetry) {
        renderStatusView({
            mode: 'message',
            onLeaderboard: openLeaderboard,
            onRetry: boot,
            sub: sub,
            title: title,
            withRetry: withRetry,
        });
    }

    function holeMeta(idx) { return S.holes[idx] || { hole: idx + 1, par: 3 }; }
    function liveTeeSignView(h, players) {
        const id = Number(h && h.tee_sign_id);
        if (!id) return null;
        // Matchplay: tint this hole's tee sign in the winning team's color. Halved holes stay as-is
        // (no color) in the scoring app, per spec.
        let highlightColor = null;
        if (isMatchplayScoring(S)) {
            const w = holeWinners([{ hole: h.hole }], players || S.cardmates)[h.hole];
            const c = winnerColor(w, { tie: false });
            if (c) highlightColor = c;
        }
        return {
            alt: 'Tee sign for hole ' + h.hole,
            highlightColor: highlightColor,
            hole: h.hole,
            src: API_BASE + '/tee-signs/' + id + '/image',
        };
    }

    function ensureBagLoaded() {
        const token = memberToken();
        if (!token || WATCH || S.bagLoadedFor === token) return;
        S.bagLoadedFor = token;
        void api('/me/practice', { timeout: 6000 }).then((r) => {
            if (!r || !r.ok || !r.data) return;
            const discs = Array.isArray(r.data.discs) ? r.data.discs : [];
            const throwGroups = Array.isArray(r.data.throwGroups) ? r.data.throwGroups : [];
            S.bagDiscs = discs.filter((item) => {
                const rec = item && (item.record || item);
                return rec && rec.model && rec.inBag !== false && rec.archived !== true;
            });
            S.bagThrowGroups = throwGroups;
            if (S.holes.length) renderHole();
        }).catch(() => {});
    }

    function renderHole() {
        if (!S.holes.length) return;
        ensureBagLoaded();
        const h = holeMeta(S.holeIdx);
        const scorerIndex = currentScorerIndex();
        const recovery = getRecovery();
        if (recovery && !isCurrentRecovery(recovery)) return;
        const finishing = isFinishing();
        const scorecardState = buildScorecardViewState({
            state: S,
            mode: MODE,
            roundCode: ROUND_CODE,
            scorerIndex: scorerIndex,
            teeSign: liveTeeSignView(h),
        });
        const shotLedger = !scorecardState.putting && scorerIndex === S.myIndex ? shotLedgerState(S, scorerIndex, h) : null;
        const shotStats = !scorecardState.putting ? statsFromShotLedgers(S, S.myIndex, throwsByScorer(S, S.myIndex)) : null;
        const ledgerScore = scorecardState.rows.find((row) => row.source.playerIndexes.includes(scorerIndex));
        renderScoreBody('scorecard', {
            ...scorecardState,
            courseId: Number(S.courseId) || null,
            lostFoundCourseId: Number(S.courseId) || null,
            watchApi: !WATCH && (memberToken() || (ROUND_CODE && readOpenPlayToken())) ? api : null,
            courseConditionApi: !WATCH ? phoneActivityApi() : null,
            phoneActivityApi: !WATCH ? phoneActivityApi() : null,
            phoneOwnerId: decodeJwtPayload(memberToken())?.sub || null,
            eventId: EVENT_ID,
            onFullScorecard: openLeaderboard,
            onAddPlayer: addGuestPrompt,
            onManagePlayers: openManagePlayers,
            onNext: function () { S.holeIdx = playOrderStep(S.holes, S.holeIdx, startingHoleForState(S), 1); renderHole(); },
            onPrevious: function () { S.holeIdx = playOrderStep(S.holes, S.holeIdx, startingHoleForState(S), -1); renderHole(); },
            onJumpHole: function (index) { S.holeIdx = index; renderHole(); },
            onScore: postScore,
            clipRecovery: recovery ? { scopeKey: recovery.scope.key, upload: recovery.uploadClip } : null,
            recoveryItems: S.recoveryItems || [],
            recoverySyncing: Boolean(S.recoverySyncing),
            lastSavedLie: S.lastSavedLie,
            recoveryStorageError: S.recoveryStorageError,
            recoveryUnavailable: !recovery,
            onRetryRecovery: () => { void flushRecovery('manual'); },
            onDiscardRecovery: discardRecovery,
            onThrows: !finishing && !S.cardLocked && S.status === 'live' ? postThrows : null,
            shotLedger,
            shotStats,
            ledgerScore: ledgerScore?.conflictText ? null : ledgerScore?.currentScore ?? null,
            onRefreshShots: refreshShotLedgers,
            onSaveShots: shotLedger && recovery && !finishing && !S.cardLocked && S.status === 'live'
                ? (model, rows) => postShots(h, scorerIndex, model, rows) : null,
            bagDiscs: S.bagDiscs,
            bagThrowGroups: S.bagThrowGroups,
            onQuickLogToast: toast,
            onMapMark: memberToken() && S.status !== 'final' ? postMapMark : null,
            onCtpVote: EVENT_ID && !WATCH ? postCtpVote : null,
            onOpenFinish: WATCH ? null : openFinishConfirm,
            onCloseFinish: closeFinishConfirm,
            onAgreeFinish: agreeFinish,
            finishing,
            onScorerChange: function (index) { S.scorerIndex = index; renderHole(); },
            onShare: shareRound,
            onShareCode: ROUND_CODE && S.status === 'live' ? shareJoinCode : null,
            onWatchShare: !ROUND_CODE && EVENT_ID ? shareWatchLink : null,
            roundSharingApi: ROUND_CODE && isCurrentRecovery(recovery) ? (options) => api(LIVE + '/sharing', { ...options, timeout: 8000 }) : null,
            onCopyWatch: shareWatchLink,
            clipGeneration: recovery?.scope.roundId || null,
            joinRequests: S.joinRequests || [],
            onApproveJoin: answerJoinRequest,
            onDeclineJoin: declineJoinRequest,
        });
    }

    // ---------- boot & card loading ----------
    function persistMineCache() {
        const recovery = getRecovery();
        if (!isCurrentRecovery(recovery)) return;
        writeMineCache(recovery.cacheKey, {
            recoveryRoundId: recovery.scope.roundId,
            rev: S.lastRev,
            cardAttestation: S.cardAttestation,
            cardId: S.cardId,
            cardLocked: S.cardLocked,
            cardmates: S.cardmates,
            conflicts: S.conflicts,
            courseName: S.courseName,
            holes: S.holes,
            layoutName: S.layoutName,
            missing: S.missing,
            playerIndex: S.myIndex,
            playerLocations: S.playerLocations,
            roundConfig: S.roundConfig,
            scoreTargetError: S.scoreTargetError,
            scoreTargets: S.scoreTargets,
            shotLedgers: S.shotLedgers,
            status: S.status,
            udiscCourseId: S.udiscCourseId,
            weather: S.weather,
        });
    }

    function applyMinePayload(d, options) {
        // cached: a quick look at the card saved on this phone while the server's copy loads (weak signal at the
        // course meant a spinner for up to 10 s with a whole card saved). The server's card, applied next, always
        // replaces it (even with a lower rev) and is what connects, shares location and saves.
        const { offline, cached, credential, cacheKey } = options;
        const scope = roundRecoveryScope({ roundCode: ROUND_CODE, eventId: EVENT_ID, roundId: d.recoveryRoundId, cardId: d.cardId, playerIndex: d.playerIndex });
        const recovery = getRecovery();
        const sameScope = scope && recovery && scope.key === recovery.scope.key;
        if (sameScope && !offline && !cached && !S.cardPreview && d.rev != null && d.rev < S.lastRev && (S.snap?.players || S.liveWriteSeen)) return;
        S.cardPreview = Boolean(cached);
        if (!sameScope) S.liveWriteSeen = false;
        else if (!offline && !cached) S.liveWriteSeen = true;
        bindRecovery(scope, credential, cacheKey);
        if (fieldTestOn()) fieldRedactNames(fieldRoundNames(d));
        S.snap = d;
        S.lastRev = d.rev ?? -1;
        S.status = d.status || null;
        assignHoles(Array.isArray(d.holes) ? d.holes : [], d);
        S.cardId = d.cardId; S.myIndex = d.playerIndex; S.cardmates = d.cardmates;
        mergePrivateShotLedgers(d.shotLedgers);
        S.joinRequests = Array.isArray(d.joinRequests) ? d.joinRequests : [];
        stopJoinPoll();
        S.cardLocked = d.cardLocked === true || (Array.isArray(d.lockedCardIds) && d.lockedCardIds.indexOf(String(d.cardId ?? 'c0')) >= 0);
        S.cardAttestation = d.cardAttestation || { agreedIndexes: [], neededIndexes: [], complete: false };
        S.roundConfig = d.roundConfig || null; S.scoreTargets = Array.isArray(d.scoreTargets) ? d.scoreTargets : []; S.scoreTargetError = d.scoreTargetError || null;
        S.courseName = d.courseName || null; S.layoutName = d.layoutName || null; S.udiscCourseId = d.udiscCourseId || null;
        S.layoutId = d.layoutId || null;
        if (!offline && !cached) ensureHandicaps(S.layoutId);
        S.weather = d.weather || null;
        S.playerLocations = Array.isArray(d.playerLocations) ? d.playerLocations : [];
        if (!sameScope) S.scorerIndex = d.playerIndex;
        if (MODE === 'round') {
            const place = [S.courseName, S.layoutName].filter(Boolean).join(' · ');
            rememberRecentRound({ code: ROUND_CODE, label: place || ('Casual round ' + ROUND_CODE) });
        }
        currentScorerIndex();
        setConflicts(d.conflicts);
        setMissing(d.missing);
        if (!sameScope) S.holeIdx = activeHoleIndex({
            holes: S.holes,
            startingHole: startingHoleForState(S),
            isHoleComplete: function (hole) { return cardHoleComplete(S, hole, S.scorerIndex); },
        });
        setShellHeader({
            showLeaderboard: true,
            subtitle: [S.courseName, S.layoutName].filter(Boolean).join(' · ') || 'Greenville Disc Golf Club',
            title: MODE === 'round' ? ('Round ' + ROUND_CODE) : ('Card ' + (S.cardId || ''))
        });
        if (!sameScope && fieldTestOn()) {
            fieldLog('round.open', {
                mode: MODE, roundCode: ROUND_CODE || null, eventId: EVENT_ID || null, roundId: d.recoveryRoundId || null,
                cardId: d.cardId ?? null, courseId: d.courseId ?? S.courseId ?? null, layoutId: S.layoutId ?? null,
                holeCount: S.holes.length, playerCount: Array.isArray(d.cardmates) ? d.cardmates.length : 0,
                doubles: isDoublesScoring(S), status: S.status, cached: Boolean(offline || cached), rev: d.rev ?? null,
                pendingEdits: (S.recoveryItems || []).length,
            });
        }
        renderHole();
        if (cached) return;
        if (!offline) connectWs();
        startPotsPolling();
        if (!offline) startLiveLocation();
        void flushRecovery('boot');
        loadPlayingAnchor();
        void wakeLock.start();
        if (offline) { connectWs(); toast('Offline — showing your saved card. Changes sync when reconnected.'); }
        else persistMineCache();
        fieldFinalCheck();
    }

    async function loadPlayingAnchor() {
        if (ratingAnchorStarted || WATCH || !memberToken()) return;
        ratingAnchorStarted = true;
        const me = await api('/me');
        const pdga = me.ok && me.data ? me.data.pdgaNo : null;
        if (!pdga) return;
        const stats = await api('/pdga-stats?pdga=' + encodeURIComponent(String(pdga)), { auth: false, guest: false });
        const rating = stats.ok && stats.data ? Number(stats.data.official_rating) : NaN;
        if (!Number.isFinite(rating) || rating <= 0) return;
        S.officialRating = rating;
        renderHole();
    }

    async function loadMine() {
        const ticket = ++mineRequest;
        const credential = scoringCredential();
        const active = () => ticket === mineRequest && sameCredential(credential);
        const cacheKey = await secureMineCacheKey(ROUND_CODE, EVENT_ID, credential.token).catch(() => '');
        if (!active()) return;
        // Show the card saved on this phone at once; the server's copy replaces it as soon as it arrives.
        if (!S.snap) {
            const preview = readMineCache(cacheKey);
            if (preview) applyMinePayload(preview, { cached: true, credential, cacheKey });
        }
        let r = await api(LIVE + '/mine', { credential, timeout: 10000 });
        if (!active()) return;
        // Casual round: if we're not on it yet, join with the code, then re-load our card.
        // Once a hole is scored, the card has to approve the join before we are added.
        if (MODE === 'round' && r.ok && r.data && r.data.cardId == null && r.data.status === 'live') {
            if (r.data.pendingJoin) {
                S.snap = r.data;
                S.status = r.data.status;
                renderJoinWait('waiting');
                startJoinPoll();
                return;
            }
            const jr = await api('/rounds/' + ROUND_CODE + '/join', { method: 'POST', body: {}, credential });
            if (!active()) return;
            if (jr.ok && jr.data && jr.data.pendingJoin) {
                S.snap = r.data;
                S.status = r.data.status;
                renderJoinWait('waiting');
                startJoinPoll();
                return;
            }
            if (!jr.ok) {
                renderMessage(
                    'Could not join this card',
                    jr.data && jr.data.error === 'join_full' ? 'Too many people are already waiting on this card.' : 'Check the code and try again.',
                    true,
                );
                return;
            }
            if (jr.ok) r = await api(LIVE + '/mine', { credential, timeout: 10000 });
            if (!active()) return;
        }
        if (r.status === 401 || r.status === 403) {
            fieldLog('auth.expired', { status: r.status, where: 'card' });
            stopRecovery();
            renderLogin('Sign in to sync any saved scores, lies and clips.');
            return;
        }
        if (!r.ok || !r.data) {
            const cached = isTransientMineFailure(r) ? readMineCache(cacheKey) : null;
            if (cached) { applyMinePayload(cached, { offline: true, credential, cacheKey }); return; }
            stopRecovery();
            renderMessage('Couldn’t load your card', 'Check your connection and try again.', true); return;
        }
        const d = r.data;
        if (d.cardId == null || !Array.isArray(d.cardmates) || !d.cardmates.length) {
            stopRecovery();
            if (MODE === 'round') {
                forgetRecentRound(ROUND_CODE);
                renderMessage('Round not found', 'That round code isn’t active. Double-check it, or start a new round.', true);
            }
            else renderMessage('No card yet', 'Either the round hasn’t started or you’re not on a card for this event. Ask an admin to start the round and assign cards.', true);
            return;
        }
        applyMinePayload(d, { credential, cacheKey });
    }

    function stopJoinPoll() {
        if (!joinPoll) return;
        clearInterval(joinPoll);
        joinPoll = null;
    }
    function renderJoinWait(kind) {
        renderStatusView({
            action: kind === 'declined' ? { label: 'Ask again', onClick: requestJoinAgain } : null,
            mode: 'message',
            onLeaderboard: openLeaderboard,
            sub: kind === 'declined'
                ? 'Ask again if you still want on this card.'
                : 'A hole is already scored. Someone on the card has to approve you before you are added.',
            title: kind === 'declined' ? 'The card said no' : 'Waiting on the card',
        });
    }
    function startJoinPoll() {
        if (joinPoll) return;
        joinPoll = setInterval(function () { pollJoin(); }, 3000);
    }
    async function pollJoin() {
        const next = await api(LIVE + '/mine');
        if (!next.ok || !next.data || next.data.status !== 'live') return;
        if (next.data.cardId != null) {
            stopJoinPoll();
            await loadMine();
            return;
        }
        if (!next.data.pendingJoin) {
            stopJoinPoll();
            S.snap = next.data;
            renderJoinWait('declined');
        }
    }
    async function requestJoinAgain() {
        const jr = await api('/rounds/' + ROUND_CODE + '/join', { method: 'POST', body: {} });
        if (jr.ok && jr.data && jr.data.pendingJoin) {
            renderJoinWait('waiting');
            startJoinPoll();
            return;
        }
        if (jr.ok) {
            await loadMine();
        }
    }
    async function answerJoinRequest(id) {
        const response = await api('/rounds/' + ROUND_CODE + '/join-approve', { method: 'POST', body: { id: id } });
        if (response.ok && response.data && Array.isArray(response.data.cardmates)) await loadMine();
        else toast('Could not add them to the card.');
    }
    async function declineJoinRequest(id) {
        const response = await api('/rounds/' + ROUND_CODE + '/join-decline', { method: 'POST', body: { id: id } });
        if (response.ok && response.data && Array.isArray(response.data.cardmates)) await loadMine();
        else toast('Could not update that request.');
    }

    async function boot() {
        if (!isCurrentRecovery(getRecovery())) stopRecovery();
        setOnline(navigator.onLine);
        if (WATCH && (EVENT_ID || ROUND_CODE || WATCH_KEY)) {
            startWatch();
            return;
        }
        if (MODE === 'home') {
            if (offlineReturn) { renderLogin(); return; }
            if (COURSE_QUERY) { renderCourseMap(COURSE_QUERY); return; }
            if (params.get('start') === '1') {
                history.replaceState(null, '', 'score.html');
                startCasualSetup();
                return;
            }
            renderHome();
            return;
        }
        if (MODE === 'event' && !memberToken() && !GUEST_TOKEN) { renderLogin(); return; }
        if (MODE === 'round' && !hasScoringIdentity()) { renderOpenPlay(); return; }
        renderLoading();
        await loadMine();
    }

    // ---------- wire controller modules ----------
    const ctx = {
        API_BASE, EVENT_ID, ROUND_CODE, MODE, offlineReturn, WATCH, WATCH_KEY, LIVE, GUEST_TOKEN,
        S, dialogs, wakeLock,
        api, toast, conflictAlert, setOnline, setShellHeader,
        renderScoreBody, renderAuthFlow, renderSetupFlow, renderLoading, renderMessage,
        memberToken, scoringCredential, scoringToken, sameCredential, hasScoringIdentity,
        currentScorerIndex, setConflicts, setMissing, upsertConflict,
        mergeShotLedgerCell, liveTeeSignView, renderHole, persistMineCache, loadMine, boot,
    };

    const recoveryCtrl = ctx.recovery = createScoreRecoveryController(ctx);
    const liveSync = ctx.liveSync = createScoreLiveSync(ctx);
    const auth = ctx.auth = createScoreAuthController(ctx);
    const finish = ctx.finish = createScoreFinishController(ctx);
    const roundSetup = ctx.roundSetup = createScoreRoundSetupController(ctx);
    const shareWatch = ctx.shareWatch = createScoreShareWatchController(ctx);

    const { bindRecovery, discardRecovery, enqueueRecovery, fieldFinalCheck, fieldRoundNames, flushRecovery, getRecovery, isCurrentRecovery, stopRecovery } = recoveryCtrl;
    const { assignHoles, connectWs, mergeFromSnap, startLiveLocation, startPotsPolling } = liveSync;
    const { renderLogin, renderOpenPlay } = auth;
    const { agreeFinish, closeFinishConfirm, ensureHandicaps, isFinishing, openFinishConfirm, openLeaderboard } = finish;
    const { addGuestPrompt, forgetRecentRound, openManagePlayers, rememberRecentRound, renderCourseMap, renderHome, startCasualSetup } = roundSetup;
    const { shareJoinCode, shareRound, shareWatchLink, startWatch } = shareWatch;

    if (scoreShell && typeof scoreShell.setLeaderboardHandler === 'function') scoreShell.setLeaderboardHandler(openLeaderboard);
    recoveryCtrl.bindEvents();
    boot();

    return function destroy() {
        recoveryCtrl.destroy();
        liveSync.destroy();
        stopJoinPoll();
        shareWatch.stopSpectator();
        wakeLock.stop?.();
    };
}
