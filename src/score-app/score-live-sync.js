import { layoutHoles } from "./course-pick.js";
import { fillMissingHolePins, holesFromPositionLabels, markerHasPin } from "../shared/hole-pins.js";
import { withLiveCtpLeaders } from "../shared/live-pots-model.js";
import { scorerSocketProtocols } from "../shared/spectator-link.js";
import { GPS_WATCH_OPTIONS, gpsErrorPolicy } from "../shared/hole-map-model.js";
import { fieldLiveUpdate, fieldLog, fieldWatchSocket } from "../shared/field-test-gate.js";

export function createScoreLiveSync(ctx) {
    const {
        S,
        API_BASE,
        EVENT_ID,
        MODE,
        WATCH,
        LIVE,
        api,
        memberToken,
        scoringCredential,
        setConflicts,
        setMissing,
        upsertConflict,
        conflictAlert,
        renderHole,
        persistMineCache,
        loadMine,
    } = ctx;

    const POTS_REFRESH_MS = 30 * 1000;
    let potsTimer = null;
    let wsWatchdog = null;
    let wsLastContact = 0;
    let wsWasConnected = false;
    let wsReconnectAttempts = 0;
    let locWatchId = null;
    let locRetryTimer = null;
    let locLastSent = 0;
    let locLastFix = null;
    let locLifecycleBound = false;
    let catalogPinsFor = null;

    function stopWsWatchdog() {
        clearInterval(wsWatchdog);
        wsWatchdog = null;
    }

    function clearWsTimer() {
        clearTimeout(S.wsTimer);
        S.wsTimer = null;
    }

    function resetWs() {
        stopWsWatchdog();
        wsLastContact = 0;
        wsWasConnected = false;
        if (S.ws) { const ws = S.ws; S.ws = null; ws.close(); }
        clearWsTimer();
    }

    function resetWsReconnectAttempts() {
        wsReconnectAttempts = 0;
    }

    function closeStaleWs() {
        if (S.ws && S.ws.readyState === WebSocket.OPEN && Date.now() - wsLastContact >= 25_000) {
            const old = S.ws;
            S.ws = null;
            stopWsWatchdog();
            try { old.close(); } catch (e) {}
        }
    }

    async function loadPots() {
        if (!EVENT_ID) {
            S.pots = null;
            return;
        }
        const [ctpsRes, aceRes] = await Promise.all([
            api('/events/' + EVENT_ID + '/ctps', { auth: false, guest: false }),
            api('/events/' + EVENT_ID + '/ace-pot', { auth: false, guest: false }),
        ]);
        S.pots = {
            acePot: aceRes.ok && aceRes.data ? aceRes.data.ace_pot : null,
            ctps: withLiveCtpLeaders(
                ctpsRes.ok && Array.isArray(ctpsRes.data && ctpsRes.data.ctps) ? ctpsRes.data.ctps : [],
                S.snap && S.snap.liveCtps,
            ),
        };
    }

    function startPotsPolling() {
        if (!EVENT_ID || potsTimer != null || S.status === 'final') return;
        void refreshPots();
        potsTimer = setInterval(function () {
            if (S.status === 'final') {
                clearInterval(potsTimer);
                potsTimer = null;
                return;
            }
            if (document.hidden || navigator.onLine === false) return;
            void refreshPots();
        }, POTS_REFRESH_MS);
    }

    async function refreshPots() {
        await loadPots();
        if (WATCH) ctx.shareWatch.renderWatch();
        else if (S.holes.length) renderHole();
    }

    function stopLiveLocation() {
        if (locWatchId != null && navigator.geolocation) {
            try { navigator.geolocation.clearWatch(locWatchId); } catch (e) {}
        }
        locWatchId = null;
        if (locRetryTimer != null) {
            clearTimeout(locRetryTimer);
            locRetryTimer = null;
        }
    }

    function postLiveLocation(lat, lng, force) {
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        locLastFix = { lat: lat, lng: lng };
        const now = Date.now();
        if (!force && now - locLastSent < 8000) return;
        locLastSent = now;
        void api(LIVE + '/location', { method: 'POST', body: { lat: lat, lng: lng } }).then(function (r) {
            if (r.status === 401 || r.status === 403 || r.status === 409) stopLiveLocation();
        });
    }

    function onLiveLocationResume() {
        if (WATCH) return;
        if (S.status === 'final') return;
        startLiveLocation();
    }

    function onLiveLocationVisibility() {
        if (document.visibilityState === 'visible') {
            onLiveLocationResume();
            return;
        }
        if (locLastFix) postLiveLocation(locLastFix.lat, locLastFix.lng, true);
    }

    function bindLiveLocationLifecycle() {
        if (WATCH || locLifecycleBound) return;
        locLifecycleBound = true;
        document.addEventListener('visibilitychange', onLiveLocationVisibility);
        window.addEventListener('pageshow', onLiveLocationResume);
        window.addEventListener('online', onLiveLocationResume);
    }

    function startLiveLocation(forceRestart) {
        if (WATCH) return;
        if (!memberToken()) return;
        if (!navigator.geolocation) return;
        if (S.status === 'final') return;
        bindLiveLocationLifecycle();
        if (!forceRestart && locWatchId != null) return;
        if (locRetryTimer != null) {
            clearTimeout(locRetryTimer);
            locRetryTimer = null;
        }
        if (locWatchId != null && navigator.geolocation) {
            try { navigator.geolocation.clearWatch(locWatchId); } catch (e) {}
            locWatchId = null;
        }
        locWatchId = navigator.geolocation.watchPosition(function (pos) {
            const lat = pos.coords && pos.coords.latitude;
            const lng = pos.coords && pos.coords.longitude;
            postLiveLocation(lat, lng, false);
        }, function (err) {
            const policy = gpsErrorPolicy(err && err.code, true);
            if (!policy.restart) {
                stopLiveLocation();
                return;
            }
            locRetryTimer = setTimeout(function () {
                locRetryTimer = null;
                startLiveLocation(true);
            }, policy.retryMs);
        }, GPS_WATCH_OPTIONS);
    }

    function locationStamp(rows) {
        let max = 0;
        (Array.isArray(rows) ? rows : []).forEach(function (row) {
            const at = Number(row && row.at);
            if (Number.isFinite(at) && at > max) max = at;
        });
        return max;
    }

    function applyPlayerLocations(next) {
        const rows = Array.isArray(next) ? next : [];
        if (!rows.length) {
            const changed = (S.playerLocations || []).length > 0;
            S.playerLocations = [];
            return changed;
        }
        if (locationStamp(rows) < locationStamp(S.playerLocations)) return false;
        S.playerLocations = rows;
        return true;
    }

    function applyLiveExtras(snap) {
        const weatherChanged = Object.prototype.hasOwnProperty.call(snap, 'weather');
        if (weatherChanged) S.weather = snap.weather || null;
        const locationsChanged = Object.prototype.hasOwnProperty.call(snap, 'playerLocations')
            ? applyPlayerLocations(snap.playerLocations)
            : false;
        const baseline = snap && snap.ratingBaseline;
        const baselineChanged = Boolean(baseline && Number.isFinite(baseline.ssa) && Number.isFinite(baseline.ppt)
            && (!S.ratingBaseline || S.ratingBaseline.ssa !== baseline.ssa || S.ratingBaseline.ppt !== baseline.ppt
                || S.ratingBaseline.source !== ''));
        if (baselineChanged) S.ratingBaseline = { ssa: baseline.ssa, ppt: baseline.ppt, source: '' };
        return weatherChanged || locationsChanged || baselineChanged;
    }

    // ---------- merge a snapshot's authoritative scores into our cardmates ----------
    // My own score-target error: a whole-round error (public scoreTargetError) else the per-pair error
    // covering MY player index. The public snapshot narrows scoreTargetError to null on a per-PAIR break
    // (so it can't bleed to every viewer over /ws), exposing the detail in the additive scoreTargetErrors[]
    // — deriving from it here keeps a broken-pair member's banner alive across WS snapshots while a healthy
    // pair on the same card stays clear.
    function myScoreTargetError(snap) {
        if (snap && snap.scoreTargetError) return snap.scoreTargetError;
        const errs = snap && Array.isArray(snap.scoreTargetErrors) ? snap.scoreTargetErrors : [];
        if (!errs.length) return null;
        const mine = S.myIndex != null ? errs.find((e) => e && Array.isArray(e.playerIndexes) && e.playerIndexes.indexOf(S.myIndex) >= 0) : null;
        return mine || errs.find((e) => e && (e.cardId ?? null) === S.cardId) || null;
    }

    function rememberHolePins(holes) {
        if (!S.holePins) S.holePins = {};
        (Array.isArray(holes) ? holes : []).forEach((hole) => {
            const n = Number(hole && hole.hole);
            if (!Number.isInteger(n) || n < 1) return;
            const prev = S.holePins[n] || { hole: n, tee: null, target: null };
            const next = { hole: n, tee: prev.tee || null, target: prev.target || null };
            if (markerHasPin(hole.tee)) next.tee = { label: hole.tee.label || null, lat: Number(hole.tee.lat), lng: Number(hole.tee.lng) };
            if (markerHasPin(hole.target)) next.target = { label: hole.target.label || null, lat: Number(hole.target.lat), lng: Number(hole.target.lng) };
            S.holePins[n] = next;
        });
    }

    function holesNeedPins(holes) {
        return (Array.isArray(holes) ? holes : []).some((hole) => !markerHasPin(hole && hole.tee) || !markerHasPin(hole && hole.target));
    }

    function pinSignature(holes) {
        return (Array.isArray(holes) ? holes : []).map((hole) => {
            const tee = (hole && hole.tee) || {};
            const basket = (hole && hole.target) || {};
            return [hole && hole.hole, tee.lat, tee.lng, basket.lat, basket.lng].join(",");
        }).join("|");
    }

    function noteCourse(source) {
        if (!source) return;
        if (source.courseId) S.courseId = source.courseId;
        if (source.layoutId) S.layoutId = source.layoutId;
    }

    function assignHoles(holes, source) {
        noteCourse(source);
        const list = Array.isArray(holes) ? holes : [];
        rememberHolePins(list);
        S.holes = fillMissingHolePins(list, [Object.values(S.holePins || {})]);
        if (holesNeedPins(S.holes)) void ensureCatalogPins();
    }

    async function ensureCatalogPins() {
        const courseId = Number(S.courseId);
        if (!Number.isInteger(courseId) || courseId <= 0) return;
        if (!holesNeedPins(S.holes)) return;
        if (catalogPinsFor === courseId) return;
        catalogPinsFor = courseId;
        const [layoutRes, posRes] = await Promise.all([
            api("/courses/" + courseId + "/layouts", { auth: false, guest: false }),
            api("/courses/" + courseId + "/positions", { auth: false, guest: false }),
        ]);
        if (layoutRes.status === 0 && posRes.status === 0) {
            catalogPinsFor = null;
            return;
        }
        const positions = posRes.ok && posRes.data && Array.isArray(posRes.data.positions) ? posRes.data.positions : [];
        rememberHolePins(holesFromPositionLabels(positions));
        const layouts = layoutRes.ok && layoutRes.data && Array.isArray(layoutRes.data.layouts) ? layoutRes.data.layouts : [];
        const layoutId = Number(S.layoutId);
        const layout = layouts.find((row) => Number(row && row.id) === layoutId) || null;
        if (layout) rememberHolePins(layoutHoles(layout));
        const before = pinSignature(S.holes);
        S.holes = fillMissingHolePins(S.holes, [Object.values(S.holePins || {})]);
        if (pinSignature(S.holes) === before) return;
        if (WATCH) ctx.shareWatch.renderWatch();
        else if (S.holes.length) renderHole();
        if (S.cardId) persistMineCache();
    }

    function mergeFromSnap() {
        const snap = S.snap; if (!snap || !Array.isArray(snap.players)) return;
        if (snap.roundConfig) S.roundConfig = snap.roundConfig;
        ctx.finish.ensureHandicaps(snap.layoutId || S.layoutId);
        const extrasChanged = applyLiveExtras(snap);
        if (snap.status === 'final') stopLiveLocation();
        // Drop a stale/out-of-order snapshot (a newer one from another device was already applied).
        if (snap.rev != null) { if (snap.rev <= S.lastRev) { if (extrasChanged) renderHole(); return; } S.lastRev = snap.rev; }
        if (snap.status) S.status = snap.status; // reflect a finalize (or start) that happened on another device
        if (Array.isArray(snap.holes) && snap.holes.length) assignHoles(snap.holes, snap);
        if (typeof snap.cardLocked === 'boolean') S.cardLocked = snap.cardLocked;
        else if (Array.isArray(snap.lockedCardIds)) S.cardLocked = snap.lockedCardIds.indexOf(String(S.cardId ?? 'c0')) >= 0;
        if (snap.cardAttestation) S.cardAttestation = snap.cardAttestation;
        else if (snap.cardAttestations && S.cardId != null) {
            const votes = snap.cardAttestations[String(S.cardId ?? 'c0')] || [];
            S.cardAttestation = { agreedIndexes: votes, neededIndexes: (S.cardmates || []).map((row) => row.index), complete: false };
        }
        if (S.cardLocked) S.finishConfirmOpen = false;
        S.roundConfig = snap.roundConfig || S.roundConfig;
        S.scoreTargets = Array.isArray(snap.scoreTargets) ? snap.scoreTargets : S.scoreTargets;
        S.scoreTargetError = myScoreTargetError(snap);
        setConflicts(snap.conflicts);
        setMissing(snap.missing);
        if (S.pots) S.pots.ctps = withLiveCtpLeaders(S.pots.ctps, snap.liveCtps);
        const byIndex = new Map(snap.players.map((p) => [p.index, p]));
        // Card roster changed (a player was removed elsewhere, or a new walk-on/cardmate joined on
        // another device)? The snapshot omits removed players and includes new ones; rebuild from /mine
        // (which carries isMe/canEnterScorecard the public snapshot lacks) so removed players don't
        // linger as ghost rows, joins appear, and a selector pointing at a removed scorer is reset.
        const snapMine = snap.players.reduce((indexes, p) => { if ((p.cardId ?? null) === S.cardId) indexes.push(p.index); return indexes; }, []).sort((a, b) => a - b);
        const haveMine = S.cardmates.map((c) => c.index).sort((a, b) => a - b);
        if (snapMine.join(',') !== haveMine.join(',')) { loadMine(); return; }
        if (Array.isArray(snap.joinRequests)) {
            S.joinRequests = snap.joinRequests.filter(function (request) {
                return request && (request.cardId ?? null) === (S.cardId ?? null);
            });
        }
        S.cardmates.forEach((cm) => {
            const player = byIndex.get(cm.index);
            if (!player) return;
            cm.scores = player.scores || {};
            cm.scorecards = player.scorecards || {};
            if (player.throws) cm.throws = player.throws;
        });
        renderHole();
        if (ctx.finish.isLeaderboardOpen()) ctx.finish.renderLeaderboard();
        if (ctx.roundSetup.isManagePlayersOpen()) ctx.roundSetup.renderManagePlayers();
        persistMineCache();
        ctx.recovery.fieldFinalCheck();
    }

    // ---------- WebSocket live sync ----------
    function connectWs() {
        if (MODE === 'home' || WATCH || !ctx.recovery.isCurrentRecovery(ctx.recovery.getRecovery())) return;
        if (S.status === 'final' || document.hidden || navigator.onLine === false) return;
        if (S.ws && (S.ws.readyState === WebSocket.OPEN || S.ws.readyState === WebSocket.CONNECTING)) return;
        clearWsTimer();
        let ws;
        try { ws = fieldWatchSocket(new WebSocket(API_BASE.replace(/^http/, 'ws') + LIVE + '/ws', scorerSocketProtocols(scoringCredential())), 'scorer'); }
        catch (e) { return; }
        S.ws = ws;
        wsLastContact = Date.now();
        ws.addEventListener('open', function () {
            if (S.ws !== ws) return;
            wsLastContact = Date.now();
            wsReconnectAttempts = 0;
            stopWsWatchdog();
            wsWatchdog = setInterval(function () {
                if (S.ws !== ws || ws.readyState !== WebSocket.OPEN) { stopWsWatchdog(); return; }
                if (Date.now() - wsLastContact >= 25_000) { try { ws.close(); } catch (e) {} return; }
                try { ws.send('ping'); } catch (e) {}
            }, 10_000);
            if (wsWasConnected) void loadMine();
            wsWasConnected = true;
        });
        ws.addEventListener('message', function (ev) {
            wsLastContact = Date.now();
            if (ev.data === 'pong') return;
            let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
            // Two scorers on the same card disagreed on a hole — alert this card immediately to reconcile.
            if (msg && msg.type === 'conflict') {
                if (msg.cardId === S.cardId) {
                    fieldLog('sync.conflict', { hole: msg.hole ?? null, source: 'ws' });
                    upsertConflict(msg); conflictAlert(msg); renderHole();
                }
                return;
            }
            if (msg && msg.type === 'snapshot') {
                const recovery = ctx.recovery.getRecovery();
                if (!ctx.recovery.isCurrentRecovery(recovery)) return;
                if (msg.recoveryRoundId !== recovery.scope.roundId) { void loadMine(); return; }
                if (msg.rev != null && msg.rev < S.lastRev) return;
                fieldLiveUpdate('scorer', msg);
                S.snap = msg;
                mergeFromSnap();
            }
        });
        ws.addEventListener('close', function (event) {
            if (S.ws !== ws) return;
            stopWsWatchdog();
            S.ws = null;
            if (event.code === 4403) { void loadMine(); return; }
            if (S.wsTimer || S.status === 'final' || document.hidden || navigator.onLine === false) return;
            const delay = Math.min(30_000, 4000 * Math.pow(2, Math.min(wsReconnectAttempts, 4)));
            wsReconnectAttempts += 1;
            S.wsTimer = setTimeout(function () { S.wsTimer = null; connectWs(); }, delay);
        });
        ws.addEventListener('error', function () { try { ws.close(); } catch (e) {} });
    }

    function destroy() {
        clearWsTimer();
        stopWsWatchdog();
        if (S.ws) { try { S.ws.close(); } catch (e) {} S.ws = null; }
        if (potsTimer != null) { clearInterval(potsTimer); potsTimer = null; }
        stopLiveLocation();
    }

    return {
        assignHoles,
        clearWsTimer,
        closeStaleWs,
        connectWs,
        destroy,
        ensureCatalogPins,
        loadPots,
        mergeFromSnap,
        refreshPots,
        resetWs,
        resetWsReconnectAttempts,
        startLiveLocation,
        startPotsPolling,
        stopLiveLocation,
    };
}
