import {
    finalizeBlockers,
    finishRoundHint,
    isDoublesScoring,
    isMatchplayScoring,
    isPuttingScoring,
    relClass,
    relText,
    udiscExportData,
} from "./score-view-model.js";
import { decorateStandings, handicapScoringEnabled } from "../shared/handicap.js";
import { fieldLog, fieldMark, fieldSince } from "../shared/field-test-gate.js";

export function createScoreFinishController(ctx) {
    const {
        S,
        MODE,
        WATCH,
        LIVE,
        ROUND_CODE,
        EVENT_ID,
        api,
        toast,
        sameCredential,
        setConflicts,
        setMissing,
        renderHole,
        persistMineCache,
    } = ctx;

    // ---------- leaderboard sheet ----------
    let lbOpen = false;
    let leaderboardSheet = null;
    let leaderboardSheetLoading = null;
    let finishing = false;

    function isLeaderboardOpen() {
        return lbOpen;
    }

    function isFinishing() {
        return finishing;
    }

    function ensureLeaderboardSheet() {
        if (leaderboardSheet) return Promise.resolve(leaderboardSheet);
        if (!leaderboardSheetLoading) {
            leaderboardSheetLoading = import("./leaderboard-sheet.js").then((m) => {
                leaderboardSheet = m.createLeaderboardSheetRenderer();
                return leaderboardSheet;
            });
        }
        return leaderboardSheetLoading;
    }

    function openLeaderboard() { lbOpen = true; renderLeaderboard(); }
    function closeLeaderboard() { lbOpen = false; if (leaderboardSheet) leaderboardSheet.close(); }

    function boardStandings(rows) {
        if (!handicapScoringEnabled(S.roundConfig)) return Array.isArray(rows) ? rows : [];
        return decorateStandings(rows, S.handicaps);
    }

    function ensureHandicaps(layoutId) {
        if (!handicapScoringEnabled(S.roundConfig)) {
            S.handicapTicket += 1;
            const had = S.handicaps != null;
            S.handicaps = null;
            S.handicapLayoutId = null;
            S.handicapLoading = false;
            if (had && lbOpen) renderLeaderboard();
            if (had && WATCH) ctx.shareWatch.renderWatch();
            return;
        }
        const id = Number(layoutId);
        if (!Number.isInteger(id) || id <= 0) return;
        if (S.handicapLayoutId === id && (S.handicaps || S.handicapLoading)) return;
        const ticket = S.handicapTicket + 1;
        S.handicapTicket = ticket;
        S.handicapLayoutId = id;
        S.handicapLoading = true;
        S.handicaps = null;
        api('/layouts/' + id + '/handicaps', { auth: false, guest: false }).then(function (r) {
            if (S.handicapTicket !== ticket) return;
            const map = Object.create(null);
            const players = r.ok && r.data && Array.isArray(r.data.players) ? r.data.players : [];
            players.forEach(function (row) {
                if (!row || !row.key || !Number.isFinite(Number(row.start))) return;
                map[row.key] = { start: Number(row.start), rounds: Number(row.rounds) || 0, provisional: row.provisional === true };
            });
            S.handicaps = map;
            S.handicapLoading = false;
            if (lbOpen) renderLeaderboard();
            if (WATCH) ctx.shareWatch.renderWatch();
        });
    }

    function renderLeaderboard() {
        if (!leaderboardSheet) {
            void ensureLeaderboardSheet().then(() => { if (lbOpen) renderLeaderboard(); }).catch(() => {});
            return;
        }
        const blockers = finalizeBlockers(S);
        blockers.hint = finishRoundHint(blockers, MODE, S.cardLocked || S.status === 'final');
        leaderboardSheet.render({
            blockers: blockers,
            cardLocked: S.cardLocked,
            exportData: udiscExportData(S),
            isDoubles: isDoublesScoring(S),
            isMatchplay: isMatchplayScoring(S),
            isPutting: isPuttingScoring(S),
            mode: MODE,
            onClose: closeLeaderboard,
            onFinalize: WATCH ? null : openFinishConfirm,
            relClass: relClass,
            relText: relText,
            standings: boardStandings((S.snap && S.snap.standings) || []),
            status: S.status,
            onHole: function (holeNumber) {
                const index = (S.holes || []).findIndex(function (hole) { return hole && hole.hole === holeNumber; });
                if (index < 0) return;
                S.holeIdx = index;
                closeLeaderboard();
                renderHole();
            },
            onShare: ctx.shareWatch.shareRound,
        });
    }

    function openFinishConfirm() {
        if (WATCH) return;
        ctx.recovery.readRecovery();
        if (S.recoveryStorageError || S.recoveryItems.length || !ctx.recovery.isCurrentRecovery(ctx.recovery.getRecovery())) {
            toast('Sync this card’s scores and lies before submitting');
            renderHole();
            return;
        }
        if (!finalizeBlockers(S).ready && !S.cardLocked) { toast('Finish the remaining holes first'); return; }
        S.finishConfirmOpen = true;
        closeLeaderboard();
        renderHole();
    }

    function closeFinishConfirm() {
        S.finishConfirmOpen = false;
        renderHole();
    }

    async function agreeFinish(playerIndex) {
        const context = ctx.recovery.getRecovery();
        if (!ctx.recovery.isCurrentRecovery(context) || finishing) return;
        finishing = true;
        renderHole();
        try {
            const perform = async () => {
                if (!ctx.recovery.isCurrentRecovery(context)) return;
                ctx.recovery.readRecovery(context);
                if (S.recoveryStorageError || S.recoveryItems.length || !finalizeBlockers(S).ready) {
                    S.finishConfirmOpen = false;
                    toast('Sync this card’s scores and lies before submitting');
                    return;
                }
                await submitFinish(playerIndex, context);
            };
            if (navigator.locks && navigator.locks.request) {
                await navigator.locks.request(context.journal.lockName,
                    () => navigator.locks.request(context.journal.writeLockName, perform));
            } else { await ctx.recovery.getRecoveryRun(); await perform(); }
        } catch {
            toast('Could not verify this card’s saved changes');
        } finally {
            finishing = false;
            if (ctx.recovery.isCurrentRecovery(context)) { renderHole(); void ctx.recovery.flushRecovery(); }
        }
    }

    async function submitFinish(playerIndex, { credential, scope, journal }) {
        if (S.cardLocked && S.status !== 'final') { toast('This card is already submitted'); return; }
        const { roundId, cardId, actorIndex } = scope;
        const finishMark = fieldMark();
        const r = await api(LIVE + '/finish-card', {
            method: 'POST', credential, body: { playerIndex, recovery: { roundId, cardId, actorIndex } }, timeout: 12000,
        });
        if (finishMark) {
            const locked = r.data?.lockedCardIds?.includes(String(cardId));
            fieldLog('round.finish', {
                roundId, roundCode: ROUND_CODE || null, eventId: EVENT_ID || null, ms: fieldSince(finishMark), status: r.status,
                result: r.ok ? (r.data?.status === 'final' ? 'final' : locked ? 'locked' : 'agreed') : (r.data?.error || 'error'),
            });
        }
        if (r.ok && (r.data?.status === 'final' || r.data?.lockedCardIds?.includes(String(cardId)))) {
            try { journal.markSubmitted(); } catch { /* the server already locked the card */ }
        }
        if (!sameCredential(credential)) return;
        if (r.ok) {
            S.liveWriteSeen = true;
            S.snap = r.data || S.snap;
            if (r.data && r.data.status === 'final') {
                S.status = 'final';
                S.cardLocked = true;
                S.finishConfirmOpen = false;
                ctx.liveSync.stopLiveLocation();
                if (Array.isArray(r.data.players)) ctx.liveSync.mergeFromSnap();
                persistMineCache();
                toast('Round finished');
            } else if (r.data && Array.isArray(r.data.lockedCardIds) && r.data.lockedCardIds.indexOf(String(S.cardId ?? 'c0')) >= 0) {
                S.cardLocked = true;
                S.finishConfirmOpen = false;
                ctx.liveSync.mergeFromSnap();
                toast('Card submitted');
            } else {
                if (r.data && r.data.cardAttestation) S.cardAttestation = r.data.cardAttestation;
                else if (r.data) ctx.liveSync.mergeFromSnap();
                toast('Agreed');
            }
            renderHole();
            if (lbOpen) renderLeaderboard();
            ctx.recovery.fieldFinalCheck();
        } else if (r.status === 409 && r.data && r.data.error === 'scorecard_incomplete') {
            if (Array.isArray(r.data.conflicts)) setConflicts(r.data.conflicts);
            if (Array.isArray(r.data.missing)) setMissing(r.data.missing);
            S.finishConfirmOpen = false;
            toast('Can’t finish yet — scores are incomplete');
            renderHole();
        } else if (r.status === 409 && r.data && r.data.error === 'card_locked') {
            S.cardLocked = true;
            S.finishConfirmOpen = false;
            toast('This card is already submitted');
            renderHole();
        } else {
            toast('Couldn’t record that agreement');
        }
    }

    return {
        agreeFinish,
        boardStandings,
        closeFinishConfirm,
        closeLeaderboard,
        ensureHandicaps,
        isFinishing,
        isLeaderboardOpen,
        openFinishConfirm,
        openLeaderboard,
        renderLeaderboard,
    };
}
