import {
    fieldActiveHoleIndex,
    isDoublesScoring,
    isMatchplayScoring,
    isPuttingScoring,
    relClass,
    relText,
} from "./score-view-model.js";
import { cleanRoundCode } from "./score-round-setup-controller.js";
import { buildLivePots, withLiveCtpLeaders } from "../shared/live-pots-model.js";
import { liveWatchHref } from "../shared/live-watch.js";
import { spectatorHeaders, spectatorSocketProtocols, watchUrl } from "../shared/spectator-link.js";
import { fieldLiveUpdate, fieldRedactNames, fieldTestOn, fieldWatchSocket } from "../shared/field-test-gate.js";

export function createScoreShareWatchController(ctx) {
    const {
        S,
        API_BASE,
        EVENT_ID,
        ROUND_CODE,
        WATCH_KEY,
        LIVE,
        dialogs,
        api,
        toast,
        scoringToken,
        currentScorerIndex,
        setShellHeader,
        renderScoreBody,
        liveTeeSignView,
    } = ctx;

    let spectator = null;
    let spectatorLoading = null;
    let watchState = { phase: "connecting", snapshot: null };

    function watchHoleViews() {
        const players = (S.snap && S.snap.players) || S.cardmates || [];
        return (S.holes || []).map(function (h) {
            return {
                hole: h.hole,
                par: h.par,
                distance_ft: h.distance_ft,
                tee: h.tee,
                target: h.target,
                teeSign: liveTeeSignView(h, players),
            };
        });
    }

    async function shareRound() {
        const shareMod = await import("./scorecard-share.js");
        const url = shareCardUrl();
        const model = shareMod.buildShareCard(S, {
            now: new Date(),
            roundCode: "",
            scorerIndex: currentScorerIndex(),
        });
        const title = model.course && model.course !== "Disc golf"
            ? ("GVDG · " + model.course)
            : "GVDG scorecard";
        const text = shareMod.shareCardText(model, url);
        await shareRoundPayload(shareMod, model, { title: title, text: text, url: url });
    }

    function shareCardUrl() {
        if (ROUND_CODE) return "";
        if (EVENT_ID) return location.origin + location.pathname + "?event=" + EVENT_ID + "&watch=1";
        return location.origin + location.pathname;
    }

    async function shareRoundPayload(shareMod, model, payload) {
        let file = null;
        if (model && model.scored) {
            try {
                file = shareMod.shareCardFile(await shareMod.shareCardPng(model), model);
            } catch {
                file = null;
            }
        }
        if (file && shareMod.canShareFiles(file)) {
            navigator.share({
                files: [file],
                title: payload.title,
                text: payload.text,
                ...(payload.url ? { url: payload.url } : {}),
            }).catch(function () {});
            return;
        }
        if (file) shareMod.downloadShareFile(file);
        if (navigator.share) {
            navigator.share({ title: payload.title, text: payload.text, ...(payload.url ? { url: payload.url } : {}) }).catch(function () {});
            if (file) toast("Scorecard saved");
            return;
        }
        if (navigator.clipboard && payload.url) {
            navigator.clipboard.writeText(payload.url).then(function () {
                toast(file ? "Scorecard saved · link copied" : "Link copied");
            }).catch(function () { toast(payload.url); });
            return;
        }
        if (file) toast("Scorecard saved");
        else if (payload.url) toast(payload.url);
        else toast("Couldn’t share this scorecard");
    }

    function shareJoinCode() {
        if (!ROUND_CODE) { shareWatchLink(); return; }
        const join = location.origin + location.pathname + "?round=" + ROUND_CODE;
        const text = "Join my card — code " + ROUND_CODE;
        const payload = { title: "GVDG round " + ROUND_CODE, text: text, url: join };
        if (navigator.share) {
            navigator.share(payload).catch(function () {});
            return;
        }
        const full = text + "\n" + join;
        if (navigator.clipboard) {
            navigator.clipboard.writeText(full).then(function () { toast("Code " + ROUND_CODE + " copied"); }).catch(function () { toast(ROUND_CODE); });
            return;
        }
        toast("Code " + ROUND_CODE);
    }

    function watchHref() {
        return liveWatchHref({ eventId: EVENT_ID, roundCode: ROUND_CODE });
    }

    async function shareWatchLink(key = WATCH_KEY) {
        const path = typeof key === "string" ? "score.html?watch=1" : watchHref();
        if (!path) return false;
        const url = watchUrl(path, location, typeof key === "string" ? key : null);
        try {
            await navigator.clipboard.writeText(url);
            toast('Watch link copied');
            return true;
        } catch {
            await dialogs.prompt({ title: 'Copy watch link', label: 'Watch link', initialValue: url, readOnly: true, confirmText: 'Done' });
            return true;
        }
    }

    function renderWatch() {
        const snap = watchState.snapshot;
        const pots = buildLivePots({ acePot: S.pots && S.pots.acePot, ctps: S.pots && S.pots.ctps, roundStatus: S.status });
        setShellHeader({
            showLeaderboard: false,
            subtitle: snap ? [S.courseName, S.layoutName].filter(Boolean).join(' · ') || 'Live scoring' : 'Live scoring',
            title: snap?.status === 'final' ? 'Final' : 'Watch round',
        });
        renderScoreBody('watch', {
            connection: watchState.phase,
            receivedAt: watchState.receivedAt,
            updatedAt: snap?.updatedAt,
            hasSnapshot: Boolean(snap),
            courseName: S.courseName,
            holes: snap ? watchHoleViews() : [],
            isDoubles: isDoublesScoring(S),
            isMatchplay: isMatchplayScoring(S),
            isPutting: isPuttingScoring(S),
            layoutName: S.layoutName,
            layoutId: S.layoutId || snap?.layoutId || null,
            onCopyLink: snap && (EVENT_ID || WATCH_KEY || S.watchAudience === "public") ? () => shareWatchLink() : null,
            onReconnect: () => spectator?.retry(),
            pots,
            relClass: relClass,
            relText: relText,
            showPots: pots.visible,
            showWeather: Boolean(S.weather),
            standings: ctx.finish.boardStandings(Array.isArray(snap?.standings) ? snap.standings : []),
            status: S.status,
            generation: snap?.recoveryRoundId || null,
            canManageClips: Boolean(snap && !WATCH_KEY && scoringToken()),
            roundSharingApi: ROUND_CODE && !WATCH_KEY && scoringToken() ? (options) => api(LIVE + '/sharing', { ...options, timeout: 8000 }) : null,
            onOwnerCopyWatch: shareWatchLink,
            udiscCourseId: S.udiscCourseId || '',
            weather: S.weather,
            windFromDeg: S.weather && S.weather.current ? S.weather.current.windDirectionDeg : null,
            playerLocations: [],
            players: Array.isArray(snap?.players) ? snap.players : [],
            scoreTargets: Array.isArray(snap?.scoreTargets) ? snap.scoreTargets : [],
            activeHoleIndex: fieldActiveHoleIndex({
                holes: S.holes,
                players: Array.isArray(snap?.players) ? snap.players : [],
            }),
        });
    }

    function startWatch() {
        if (spectator) { spectator.retry(); return; }
        if (spectatorLoading) return;
        spectatorLoading = Promise.all([
            import("./spectator-transport.js"),
            import("../shared/casual-replay.js"),
        ]).then(([{ createSpectatorTransport }, { casualReplaySnapshot, watchableLiveSnapshot }]) => {
            spectatorLoading = null;
            if (spectator) { spectator.retry(); return; }
            function get(path) {
                return api(path, { auth: !WATCH_KEY && Boolean(ROUND_CODE), guest: false, headers: spectatorHeaders(WATCH_KEY), timeout: 8500 });
            }
            spectator = createSpectatorTransport({
                fetchSnapshot: async () => {
                    const response = await get(LIVE);
                    const data = response.ok ? response.data : null;
                    if (watchableLiveSnapshot(data)) return { snapshot: data, status: response.status };
                    if ((ROUND_CODE || WATCH_KEY) && response.ok) {
                        const results = await get(WATCH_KEY ? '/watch-round/results' : '/rounds/' + ROUND_CODE + '/results');
                        const replay = casualReplaySnapshot(results.ok ? results.data : null);
                        return { snapshot: replay, status: results.status };
                    }
                    return { status: response.status };
                },
                openSocket: () => fieldWatchSocket(new WebSocket(API_BASE.replace(/^http/, 'ws') + LIVE + '/ws',
                    spectatorSocketProtocols(WATCH_KEY, ROUND_CODE ? scoringToken() : null)), 'spectator'),
                onState: (next) => {
                    const changed = next.snapshot !== watchState.snapshot;
                    watchState = next;
                    if (changed && next.snapshot) {
                        const d = next.snapshot;
                        if (fieldTestOn()) {
                            fieldRedactNames(ctx.recovery.fieldRoundNames(d));
                            fieldLiveUpdate('spectator', d);
                        }
                        S.snap = d;
                        if (d.viewerAudience) S.watchAudience = d.viewerAudience;
                        S.status = d.status;
                        S.courseName = d.courseName || null;
                        S.layoutName = d.layoutName || null;
                        S.layoutId = d.layoutId || null;
                        S.udiscCourseId = d.udiscCourseId || null;
                        S.roundConfig = d.roundConfig || null;
                        S.weather = d.weather || null;
                        ctx.liveSync.assignHoles(Array.isArray(d.holes) ? d.holes : [], d);
                        ctx.finish.ensureHandicaps(S.layoutId);
                        if (S.pots) S.pots.ctps = withLiveCtpLeaders(S.pots.ctps, d.liveCtps);
                    } else if (!next.snapshot) {
                        S.snap = null;
                        S.watchAudience = null;
                        S.status = null;
                    }
                    renderWatch();
                },
            });
            spectator.start();
            ctx.liveSync.startPotsPolling();
        }).catch(() => { spectatorLoading = null; });
    }

    function watchRoundCode(value) {
        const code = cleanRoundCode(value);
        if (code.length >= 4) location.search = '?round=' + code + '&watch=1';
        else toast('Enter a valid code');
    }

    function resumeSpectator() { spectator?.resume(); }
    function offlineSpectator() { spectator?.offline(); }
    function checkSpectatorIdentity() { spectator?.checkIdentity(); }
    function stopSpectator() { spectator?.stop?.(); }

    return {
        checkSpectatorIdentity,
        offlineSpectator,
        renderWatch,
        resumeSpectator,
        shareJoinCode,
        shareRound,
        shareWatchLink,
        startWatch,
        stopSpectator,
        watchRoundCode,
    };
}
