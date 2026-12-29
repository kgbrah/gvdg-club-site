import { isDoublesScoring } from "./score-view-model.js";
import { layoutHoles, matchCourseByName, rememberLastCourse, sortLayoutsForPick } from "./course-pick.js";
import { clearMemberSession } from "../shared/member-session.js";
import { readOpenPlayName, readOpenPlayToken } from "./open-play-session.js";
import { fieldLog, fieldMark, fieldSince } from "../shared/field-test-gate.js";
import { notifyScoreAuthChanged } from "../shared/player-theme-session.js";

export function cleanRoundCode(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function createScoreRoundSetupController(ctx) {
    const {
        S,
        MODE,
        ROUND_CODE,
        dialogs,
        wakeLock,
        api,
        toast,
        memberToken,
        scoringToken,
        hasScoringIdentity,
        renderSetupFlow,
        renderLoading,
        renderMessage,
        renderHole,
        currentScorerIndex,
        setConflicts,
        setMissing,
        persistMineCache,
        loadMine,
    } = ctx;

    const RECENT_ROUNDS_KEY = 'gvdg_recent_rounds';
    let pruningRecent = false;
    let lastDeviceOrigin = null;

    function rememberRecentRound(entry) {
        try {
            if (!entry || !entry.code) return;
            const key = String(entry.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (!key) return;
            const rows = JSON.parse(localStorage.getItem(RECENT_ROUNDS_KEY) || '[]');
            const next = [{ code: key, label: entry.label || ('Casual round ' + key), updatedAt: Date.now() }]
                .concat((Array.isArray(rows) ? rows : []).filter((row) => String(row && row.code || '').toUpperCase() !== key))
                .slice(0, 12);
            localStorage.setItem(RECENT_ROUNDS_KEY, JSON.stringify(next));
        } catch (e) {}
    }

    function forgetRecentRound(code) {
        try {
            const key = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (!key) return false;
            const rows = JSON.parse(localStorage.getItem(RECENT_ROUNDS_KEY) || '[]');
            const list = Array.isArray(rows) ? rows : [];
            const next = list.filter(function (row) {
                return String(row && row.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '') !== key;
            });
            if (next.length === list.length) return false;
            localStorage.setItem(RECENT_ROUNDS_KEY, JSON.stringify(next));
            return true;
        } catch (e) { return false; }
    }

    async function stillOnRecentRound(code) {
        const live = await api('/rounds/' + code + '/live', { guest: false });
        if (live.neterr) return true;
        if (live.status === 404) return false;
        if (!live.ok || !live.data) return true;
        if (live.data.status !== 'live') return false;
        if (!scoringToken()) return true;
        const mine = await api('/rounds/' + code + '/live/mine');
        if (mine.neterr || mine.status === 401 || mine.status === 403) return true;
        if (mine.status === 404) return false;
        if (!mine.ok || !mine.data) return true;
        if (mine.data.status !== 'live') return false;
        return mine.data.cardId != null && Array.isArray(mine.data.cardmates) && mine.data.cardmates.length > 0;
    }

    async function pruneLeftRounds() {
        if (pruningRecent) return false;
        pruningRecent = true;
        try {
            const rows = JSON.parse(localStorage.getItem(RECENT_ROUNDS_KEY) || '[]');
            const list = Array.isArray(rows) ? rows : [];
            const checks = await Promise.all(list.map(async function (row) {
                const code = String(row && row.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                if (!code) return false;
                try { return await stillOnRecentRound(code); }
                catch (e) { return true; }
            }));
            let changed = false;
            list.forEach(function (row, index) {
                if (checks[index]) return;
                if (forgetRecentRound(row && row.code)) changed = true;
            });
            return changed;
        } catch (e) {
            return false;
        } finally {
            pruningRecent = false;
        }
    }

    // ---- casual round: home, course/layout pickers, create, add guest ----
    function joinRoundCode(value) {
        const code = cleanRoundCode(value);
        if (code.length >= 4) location.search = '?round=' + code;
        else toast('Enter a valid code');
    }

    const watchRoundCode = (value) => ctx.shareWatch.watchRoundCode(value);

    function signOut() {
        ctx.recovery.stopRecovery();
        clearMemberSession();
        wakeLock.stop();
        notifyScoreAuthChanged();
        if (MODE === 'home') renderHome();
        else ctx.auth.renderLogin();
    }

    function renderHome() {
        renderSetupFlow({
            view: 'home',
            signedIn: !!memberToken(),
            playerName: memberToken() ? '' : readOpenPlayName(),
            onStart: startCasualSetup,
            onJoin: joinRoundCode,
            onWatch: watchRoundCode,
            onInvalidCode: function () { toast('Enter a valid code'); },
            onSignOut: signOut,
            onSignIn: function () { ctx.auth.renderLogin(); }
        });
        pruneLeftRounds().then(function (changed) {
            if (changed && MODE === 'home') renderHome();
        });
    }

    async function renderCourseMap(query) {
        renderLoading();
        const listed = await api('/courses', { auth: false });
        const courses = (listed.ok && listed.data && listed.data.courses) || [];
        const course = matchCourseByName(courses, query);
        if (!course) {
            toast('That course is not in the club app yet.');
            renderHome();
            return;
        }
        const layoutRes = await api('/courses/' + encodeURIComponent(course.id) + '/layouts', { auth: false });
        const layouts = sortLayoutsForPick((layoutRes.ok && layoutRes.data && layoutRes.data.layouts) || []);
        const layout = layouts[0] || null;
        const holes = layoutHoles(layout).filter((hole) => hole && hole.tee && hole.target);
        let holeIndex = 0;
        const paint = () => {
            renderSetupFlow({
                view: 'courseMap',
                course: course,
                layout: layout,
                holes: holes,
                holeIndex: holeIndex,
                missing: !holes.length,
                onHole: function (index) { holeIndex = index; paint(); },
                onBack: function () { history.replaceState(null, '', 'score.html'); renderHome(); },
                onStart: function () {
                    if (!hasScoringIdentity()) { ctx.auth.renderOpenPlay(function () { renderLayoutPick(course); }); return; }
                    renderLayoutPick(course);
                },
            });
        };
        paint();
    }

    function startCasualSetup() {
        if (!hasScoringIdentity()) { ctx.auth.renderOpenPlay(function () { renderCoursePick(); }); return; }
        renderCoursePick();
    }

    async function renderCoursePick() {
        renderLoading();
        const r = await api('/courses', { auth: false });
        const courses = (r.ok && r.data && r.data.courses) || [];
        renderSetupFlow({
            view: 'coursePick',
            courses: courses,
            initialOrigin: lastDeviceOrigin,
            onOriginChange: function (origin) { lastDeviceOrigin = origin; },
            onBack: renderHome,
            onSelect: renderLayoutPick
        });
    }

    async function discoverPickedCourse(course, retry) {
        const discovered = await api('/courses/discover', {
            method: 'POST',
            body: { source: course.source, source_id: course.source_id, region: course.region }
        });
        if (discovered.status === 401 && !retry) {
            if (memberToken()) {
                clearMemberSession();
                notifyScoreAuthChanged();
                if (readOpenPlayToken()) return discoverPickedCourse(course, true);
            }
            ctx.auth.renderOpenPlay(function () { renderLayoutPick(course); });
            return null;
        }
        if (!discovered.ok || !discovered.data || !discovered.data.course) {
            toast('Could not load that course right now. Try again.');
            renderCoursePick();
            return null;
        }
        return {
            course: discovered.data.course,
            layouts: Array.isArray(discovered.data.layouts) ? discovered.data.layouts : []
        };
    }

    async function renderLayoutPick(course) {
        renderLoading();
        let layouts = [];
        if (course && course.external) {
            const discovered = await discoverPickedCourse(course);
            if (!discovered) return;
            course = discovered.course;
            layouts = discovered.layouts;
        } else {
            const r = await api('/courses/' + encodeURIComponent(course.id) + '/layouts', { auth: false });
            layouts = (r.ok && r.data && r.data.layouts) || [];
        }
        renderSetupFlow({
            view: 'layoutPick',
            course: course,
            layouts: layouts,
            onBack: renderCoursePick,
            onSelect: function (layout) { renderSetupPick(course, layout); }
        });
    }

    function defaultLiveScoringConfig() {
        return { groupFormat: 'singles', scoringStyle: 'stroke', handicap: false };
    }

    function renderSetupPick(course, layout, notice) {
        renderSetupFlow({
            view: 'setupPick',
            course: course,
            layout: layout,
            defaultConfig: defaultLiveScoringConfig(),
            notice: notice || '',
            onBack: function () { renderLayoutPick(course); },
            onCreate: function (selected) { createRound(course, layout, selected); }
        });
    }

    async function createRound(course, layout, config, retry) {
        const liveScoringConfig = config || defaultLiveScoringConfig();
        const requested = cleanRoundCode(liveScoringConfig.code);
        if (String(liveScoringConfig.code || '').trim() && (requested.length < 4 || requested.length > 12)) {
            renderSetupPick(course, layout, 'Use 4–12 letters or numbers.');
            return;
        }
        renderLoading();
        const body = { course_id: course.id, layout_id: layout.id, liveScoringConfig: { groupFormat: liveScoringConfig.groupFormat, scoringStyle: liveScoringConfig.scoringStyle, handicap: liveScoringConfig.handicap === true && liveScoringConfig.scoringStyle !== 'matchplay' } };
        if (requested) body.code = requested;
        const createMark = fieldMark();
        const r = await api('/rounds', { method: 'POST', body: body });
        if (createMark) {
            fieldLog('round.create', { ok: r.ok, status: r.status, ms: fieldSince(createMark), roundCode: r.data?.code || null,
                courseId: course.id ?? null, layoutId: layout.id ?? null, groupFormat: body.liveScoringConfig.groupFormat });
        }
        if (r.ok && r.data && r.data.code) {
            rememberLastCourse(course);
            location.search = '?round=' + r.data.code;
            return;
        }
        if (r.status === 401) {
            if (!retry && memberToken()) {
                clearMemberSession();
                notifyScoreAuthChanged();
                ctx.auth.renderLogin('Your session expired. Sign in again to save this round to your profile.');
                return;
            }
            if (!retry) {
                ctx.auth.renderOpenPlay(function () { createRound(course, layout, liveScoringConfig, true); });
                return;
            }
        }
        if (r.data && r.data.error === 'code_taken') { renderSetupPick(course, layout, 'That code is already in use. Pick another.'); return; }
        if (r.data && r.data.error === 'invalid_code') { renderSetupPick(course, layout, 'Use 4–12 letters or numbers.'); return; }
        renderMessage('Could not start round', (r.data && r.data.error === 'no_layout_holes') ? 'That layout has no holes/pars yet.' : 'Please try again.', true);
    }

    async function addGuestPrompt() {
        const name = await dialogs.prompt({
            confirmText: 'Add player',
            errorText: 'Enter a player name.',
            label: 'Player name',
            message: 'Add a walk-on player to this card.',
            placeholder: 'Player name',
            required: true,
            title: 'Add player'
        });
        if (!name) return;
        // Doubles requires a pair label per player — collect it now so the walk-on is pairable, rather
        // than leaving the round unscorable until someone opens Manage players.
        let team = null;
        if (isDoublesScoring(S)) {
            team = await dialogs.prompt({
                confirmText: 'Add player',
                errorText: 'Enter a pair label.',
                label: 'Pair label for ' + name,
                message: 'Use the same pair label for exactly two active players before scoring starts.',
                placeholder: 'Pair label',
                required: true,
                title: 'Doubles pair label'
            });
            if (!team) { toast('Doubles needs a pair label for each player'); return; }
        }
        const r = await api('/rounds/' + ROUND_CODE + '/guest', { method: 'POST', body: team ? { name: name, team: team } : { name: name } });
        if (r.ok && r.data && Array.isArray(r.data.cardmates)) { syncCardRosterUpdate(r.data); renderHole(); toast(name + ' added'); }
        else toast('Could not add player');
    }

    // Manage players: remove someone who joined by accident, had to leave, or no-showed (casual round).
    let managePlayersOpen = false;
    let managePlayersSheet = null;
    let managePlayersSheetLoading = null;

    function isManagePlayersOpen() {
        return managePlayersOpen;
    }

    function ensureManagePlayersSheet() {
        if (managePlayersSheet) return Promise.resolve(managePlayersSheet);
        if (!managePlayersSheetLoading) {
            managePlayersSheetLoading = import("./manage-players-sheet.js").then((m) => {
                managePlayersSheet = m.createManagePlayersSheetRenderer();
                return managePlayersSheet;
            });
        }
        return managePlayersSheetLoading;
    }

    function openManagePlayers() { managePlayersOpen = true; renderManagePlayers(); }
    function closeManagePlayers() { managePlayersOpen = false; if (managePlayersSheet) managePlayersSheet.close(); }

    function renderManagePlayers() {
        if (!managePlayersSheet) {
            void ensureManagePlayersSheet().then(() => { if (managePlayersOpen) renderManagePlayers(); }).catch(() => {});
            return;
        }
        managePlayersSheet.render({
            isDoubles: isDoublesScoring(S),
            onClose: closeManagePlayers,
            onRemove: removeFromRound,
            onSavePairs: savePairLabels,
            players: S.cardmates || [],
        });
    }

    function syncCardRosterUpdate(data) {
        if (!data) return;
        if (data.cardId != null) S.cardId = data.cardId;
        if (data.playerIndex != null) S.myIndex = data.playerIndex;
        if (Array.isArray(data.cardmates)) S.cardmates = data.cardmates;
        if (data.roundConfig) S.roundConfig = data.roundConfig;
        if (Array.isArray(data.scoreTargets)) S.scoreTargets = data.scoreTargets;
        S.scoreTargetError = data.scoreTargetError || null;
        if (Array.isArray(data.conflicts)) setConflicts(data.conflicts);
        if (Array.isArray(data.missing)) setMissing(data.missing);
        currentScorerIndex();
        persistMineCache();
    }

    async function savePairLabels(assignments) {
        const r = await api('/rounds/' + ROUND_CODE + '/pairs', { method: 'POST', body: { assignments: assignments } });
        if (!r.ok) {
            if (r.status === 409) toast(r.data && r.data.error === 'scores_exist' ? 'Pair changes are blocked after scoring starts' : 'Could not save pairs');
            else if (r.status === 400 && r.data && r.data.message) toast(r.data.message);
            else toast('Could not save pairs');
            return;
        }
        closeManagePlayers();
        syncCardRosterUpdate(r.data);
        renderHole();
        toast('Pairs saved');
    }

    async function removeFromRound(p) {
        const confirmed = await dialogs.confirm({
            cancelText: 'Cancel',
            confirmText: p.isMe ? 'Leave round' : 'Remove player',
            danger: true,
            message: 'Scores for this player will be cleared.',
            title: p.isMe ? 'Leave this round?' : ('Remove ' + p.name + '?')
        });
        if (!confirmed) return;
        const r = await api('/rounds/' + ROUND_CODE + '/remove', { method: 'POST', body: { index: p.index, name: p.name } });
        closeManagePlayers();
        if (r.status === 409 && r.data && r.data.error === 'player_moved') { await loadMine(); toast('Card changed — open Manage again'); return; }
        if (!r.ok || !r.data) { toast('Could not remove player'); return; }
        if (r.data.cardId == null) {
            forgetRecentRound(ROUND_CODE);
            location.href = location.pathname;
            return;
        } // I left the round → back to home
        syncCardRosterUpdate(r.data);
        renderHole();
        toast(p.name + ' removed');
    }

    return {
        addGuestPrompt,
        closeManagePlayers,
        forgetRecentRound,
        isManagePlayersOpen,
        openManagePlayers,
        rememberRecentRound,
        renderCourseMap,
        renderHome,
        renderManagePlayers,
        startCasualSetup,
    };
}
