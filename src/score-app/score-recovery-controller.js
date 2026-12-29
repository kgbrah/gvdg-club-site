import { optimisticScores, scoreForPlayerIndexes, scoreRows } from "./score-view-model.js";
import { createRoundJournal, drainRoundJournal, recoveryResult, resetJournalRetries } from "./round-recovery.js";
import { fieldLog, fieldMark, fieldSince, fieldTestOn, fieldTrackClip } from "../shared/field-test-gate.js";

export function createScoreRecoveryController(ctx) {
    const {
        S,
        LIVE,
        WATCH,
        WATCH_KEY,
        ROUND_CODE,
        api,
        toast,
        setOnline,
        sameCredential,
        mergeShotLedgerCell,
        persistMineCache,
        renderHole,
        loadMine,
        boot,
    } = ctx;

    let recovery = null;
    let recoveryTimer = null;
    let recoveryRun = null;
    let recoveryWake = null;
    const fieldChecked = new Set();

    function getRecovery() {
        return recovery;
    }

    function getRecoveryRun() {
        return recoveryRun;
    }

    function isCurrentRecovery(context) {
        return Boolean(context && context === recovery && sameCredential(context.credential));
    }

    function readRecovery(context = recovery) {
        S.recoveryStorageError = false;
        try { S.recoveryItems = context ? context.journal.entries() : []; }
        catch {
            S.recoveryItems = [];
            S.recoveryStorageError = true;
        }
        S.optimisticScores = optimisticScores(S.recoveryItems);
    }

    function stopRecovery() {
        clearTimeout(recoveryTimer);
        recoveryTimer = null;
        recoveryWake = null;
        recovery = null;
        S.lastSavedLie = null;
        S.shotLedgers = {};
        ctx.liveSync.resetWs();
    }

    function bindRecovery(scope, credential, cacheKey) {
        if (scope && isCurrentRecovery(recovery) && recovery.scope.key === scope.key) {
            readRecovery();
            return;
        }
        stopRecovery();
        if (scope) {
            let storage = null;
            try { storage = window.localStorage; } catch { /* availability is surfaced by readRecovery */ }
            const context = { scope, credential, cacheKey, journal: createRoundJournal(storage, scope) };
            context.uploadClip = function (record) {
                if (!isCurrentRecovery(context)) return null;
                const query = new URLSearchParams({
                    hole: record.hole, playerIndex: record.playerIndex, playerName: record.playerName,
                    highlight: record.highlight ? '1' : '0', moment: record.moment || '',
                    clientId: record.id, recoveryRoundId: scope.roundId, recoveryCardId: scope.cardId,
                    recoveryActorIndex: scope.actorIndex,
                });
                const sent = api(LIVE + '/clips?' + query, {
                    method: 'POST', credential, guest: false, raw: true, body: record.blob, timeout: 120000,
                    headers: {
                        'Content-Type': record.blob.type || 'application/octet-stream',
                        ...(credential.type === 'guest' ? { Authorization: 'Guest ' + credential.token } : {}),
                    },
                });
                return fieldTestOn() ? fieldTrackClip(sent, record, 'live') : sent;
            };
            recovery = context;
        }
        readRecovery();
    }

    async function enqueueRecovery(kind, prepare) {
        const context = recovery;
        if (!isCurrentRecovery(context)) { toast('Open your card online to enable recovery'); return; }
        const perform = () => {
            if (!isCurrentRecovery(context)) return false;
            if (ctx.finish.isFinishing() || S.cardLocked || S.status !== 'live' || context.journal.isSubmitted()) {
                toast('This card is already being submitted or locked');
                return false;
            }
            readRecovery(context);
            const edit = prepare();
            if (!edit) return false;
            const item = context.journal.enqueue(kind, edit.body, edit.previous);
            if (fieldTestOn()) fieldQueued(context, item);
            readRecovery(context);
            return true;
        };
        try {
            const added = navigator.locks && navigator.locks.request
                ? await navigator.locks.request(context.journal.writeLockName, (lock) => lock && perform())
                : perform();
            if (!added) return;
        } catch {
            const editLabel = kind === 'score' ? 'Score' : kind === 'shots' ? 'Shot' : 'Lie';
            toast(editLabel + ' not saved. Free space on this phone and try again.');
            return false;
        }
        renderHole();
        void flushRecovery();
        return true;
    }

    function scheduleRecovery(context, at) {
        if (!at || !isCurrentRecovery(context)) return;
        if (recoveryTimer) clearTimeout(recoveryTimer);
        recoveryTimer = setTimeout(() => {
            recoveryTimer = null;
            void flushRecovery();
        }, Math.max(100, at - Date.now()));
    }

    async function flushRecovery(wake) {
        const context = recovery;
        if (!isCurrentRecovery(context) || ctx.finish.isFinishing()) return;
        if (!navigator.onLine) { if (wake === 'manual') toast('Connect to the internet to sync the card'); return; }
        if (wake) recoveryWake = { context, includeErrors: wake === 'manual' || Boolean(recoveryWake?.includeErrors) };
        if (recoveryRun) return recoveryRun;
        clearTimeout(recoveryTimer);
        recoveryTimer = null;
        const perform = async () => {
            if (!isCurrentRecovery(context)) return;
            if (recoveryWake && recoveryWake.context === context) {
                resetJournalRetries(context.journal, { includeErrors: recoveryWake.includeErrors });
                recoveryWake = null;
                readRecovery(context);
                renderHole();
            }
            const at = await drainRoundJournal(context.journal, (item) => {
                if (!isCurrentRecovery(context)) return null;
                const { roundId, cardId, actorIndex } = context.scope;
                const body = { ...item.body, recovery: { roundId, cardId, actorIndex, order: item.order, stream: item.stream, previous: item.previous } };
                const action = item.kind === 'shots' ? 'throws' : item.kind;
                const sent = api(LIVE + '/' + action, { method: 'POST', body, credential: context.credential, timeout: 12000 });
                if (!fieldTestOn()) return sent;
                const mark = fieldMark();
                return sent.then((result) => { fieldAck(context, item, result, fieldSince(mark)); return result; });
            }, {
                active: () => isCurrentRecovery(context) && !ctx.finish.isFinishing(),
                online: () => navigator.onLine,
                onResult: (item, state, result) => {
                    if (!isCurrentRecovery(context)) return;
                    readRecovery(context);
                    if (item.kind === 'shots' && result.data?.ledger) {
                        mergeShotLedgerCell(item.body.scorerIndex, item.body.hole, result.data.ledger);
                        persistMineCache();
                    }
                    if (state === 'saved') {
                        S.liveWriteSeen = true;
                        if (item.kind === 'throws') S.lastSavedLie = { hole: item.body.hole, scorerIndex: item.body.scorerIndex };
                        const snap = item.kind === 'score' ? result.data : result.data && result.data.snapshot;
                        if (snap && snap.recoveryRoundId === context.scope.roundId && (snap.rev == null || snap.rev > S.lastRev)) {
                            S.snap = snap;
                            ctx.liveSync.mergeFromSnap();
                        }
                    }
                    renderHole();
                },
            });
            scheduleRecovery(context, at);
        };
        S.recoverySyncing = true;
        renderHole();
        recoveryRun = (async () => {
            try {
                if (navigator.locks && navigator.locks.request) {
                    await navigator.locks.request(context.journal.lockName, { ifAvailable: true }, (lock) => {
                        if (!lock) { scheduleRecovery(context, Date.now() + 700); return; }
                        return perform();
                    });
                } else await perform();
            } catch {
                if (isCurrentRecovery(context)) {
                    S.recoveryStorageError = true;
                    renderHole();
                    scheduleRecovery(context, Date.now() + 5000);
                }
            }
        })();
        try { await recoveryRun; }
        finally {
            recoveryRun = null;
            S.recoverySyncing = false;
            if (isCurrentRecovery(context)) renderHole();
            if ((recoveryWake && !recoveryTimer) || (recovery && recovery !== context)) void flushRecovery();
        }
    }

    async function discardRecovery(id) {
        const context = recovery;
        if (!isCurrentRecovery(context)) return;
        const perform = () => {
            if (!isCurrentRecovery(context)) return;
            const item = context.journal.entries().find((row) => row.id === id && (row.state === 'error' || row.state === 'auth'));
            if (item) {
                context.journal.remove(item);
                fieldLog('sync.discard', { id: item.id, kind: item.kind, hole: item.body?.hole ?? null, roundId: context.scope.roundId });
            }
            readRecovery(context);
            renderHole();
        };
        try {
            if (navigator.locks && navigator.locks.request) await navigator.locks.request(context.journal.lockName, perform);
            else { await recoveryRun; perform(); }
        } catch { toast('Could not update the saved changes on this phone'); }
        void flushRecovery();
    }

    // ---------- field test mode (no-ops unless a volunteer turned it on) ----------
    function fieldQueueLength(context) {
        try { return context.journal.entries().length; } catch { return null; }
    }

    function fieldScoreKey(body) {
        if (body && body.targetId) return 't:' + body.targetId;
        return body && Number.isInteger(body.index) ? 'i:' + body.index : null;
    }

    function fieldQueued(context, item) {
        const body = (item && item.body) || {};
        fieldLog('sync.queue', {
            id: item.id, kind: item.kind, hole: body.hole ?? null, roundId: context.scope.roundId,
            ...(item.kind === 'score' ? { key: fieldScoreKey(body), strokes: body.strokes ?? null, scorer: body.scorerIndex ?? null } : {}),
            queue: fieldQueueLength(context),
        });
    }

    function fieldAck(context, item, result, ms) {
        const queuedAt = Number(String(item.order || '').split(':')[0]);
        fieldLog('sync.ack', {
            id: item.id, kind: item.kind, hole: item.body?.hole ?? null, roundId: context.scope.roundId, ms,
            queuedMs: Number.isFinite(queuedAt) && queuedAt > 0 ? Math.max(0, Date.now() - queuedAt) : null,
            status: result?.status ?? null, state: recoveryResult(result), attempt: item.attempt || 0,
            error: result?.data?.error || null, queue: fieldQueueLength(context),
        });
    }

    // Once the card is locked or the round is final, compare this phone's entries with the server's card.
    function fieldFinalCheck() {
        if (!fieldTestOn() || !isCurrentRecovery(recovery)) return;
        const reason = S.status === 'final' ? 'final' : S.cardLocked ? 'locked' : null;
        if (!reason) return;
        const key = recovery.scope.roundId + ':' + reason;
        if (fieldChecked.has(key)) return;
        fieldChecked.add(key);
        const players = Array.isArray(S.snap?.players) && S.snap.players.length ? S.snap.players : S.cardmates;
        const holes = (S.holes || []).map((hole) => hole.hole);
        const rows = scoreRows(S).map((row) => ({
            key: row.targetId ? 't:' + row.targetId : 'i:' + row.index,
            holes: Object.fromEntries(holes.map((hole) => [hole, scoreForPlayerIndexes(players, row.playerIndexes, hole)])),
        }));
        fieldLog('round.server', { roundId: recovery.scope.roundId, reason, status: S.status, rows });
    }

    function fieldRoundNames(d) {
        const people = [].concat(Array.isArray(d?.players) ? d.players : [], Array.isArray(d?.cardmates) ? d.cardmates : []);
        const targets = Array.isArray(d?.scoreTargets) ? d.scoreTargets : [];
        return people.map((row) => row && row.name)
            .concat(targets.flatMap((target) => [target && target.label].concat(Array.isArray(target?.members) ? target.members : [])));
    }

    function ensureLiveSync() {
        if (WATCH || !isCurrentRecovery(recovery)) return;
        ctx.liveSync.closeStaleWs();
        ctx.liveSync.connectWs();
        if (S.status === 'live') void loadMine();
    }

    function onWindowOnline() {
        setOnline(true);
        ctx.liveSync.resetWsReconnectAttempts();
        void flushRecovery('online');
        if (WATCH) ctx.shareWatch.resumeSpectator();
        else ensureLiveSync();
    }

    function onWindowOffline() {
        setOnline(false);
        ctx.liveSync.clearWsTimer();
        ctx.shareWatch.offlineSpectator();
    }

    function onWindowPageShow() {
        ctx.shareWatch.resumeSpectator();
    }

    function onWindowStorage(event) {
        if (WATCH && !WATCH_KEY && ROUND_CODE && ['gvdg_member_token', 'gvdg_open_play_token'].includes(event.key)) {
            ctx.shareWatch.checkSpectatorIdentity();
        }
        const context = recovery;
        if (!context) return;
        if (!isCurrentRecovery(context)) { void boot(); return; }
        if (context.journal.hasStorageKey(event.key)) { readRecovery(context); renderHole(); void flushRecovery(); }
    }

    function onDocumentVisibility() {
        if (!document.hidden) {
            ctx.shareWatch.resumeSpectator();
            void flushRecovery();
            ensureLiveSync();
        } else {
            ctx.liveSync.clearWsTimer();
        }
    }

    function bindEvents() {
        window.addEventListener('online', onWindowOnline);
        window.addEventListener('offline', onWindowOffline);
        window.addEventListener('pageshow', onWindowPageShow);
        window.addEventListener('storage', onWindowStorage);
        document.addEventListener('visibilitychange', onDocumentVisibility);
    }

    function destroy() {
        window.removeEventListener('online', onWindowOnline);
        window.removeEventListener('offline', onWindowOffline);
        window.removeEventListener('pageshow', onWindowPageShow);
        window.removeEventListener('storage', onWindowStorage);
        document.removeEventListener('visibilitychange', onDocumentVisibility);
    }

    return {
        bindEvents,
        bindRecovery,
        destroy,
        discardRecovery,
        enqueueRecovery,
        ensureLiveSync,
        fieldFinalCheck,
        fieldRoundNames,
        flushRecovery,
        getRecovery,
        getRecoveryRun,
        isCurrentRecovery,
        readRecovery,
        scheduleRecovery,
        stopRecovery,
    };
}
