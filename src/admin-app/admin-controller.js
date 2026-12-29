import { adminRequest } from "./admin-api.js";
import { adminConfirm, adminShowPin } from "./admin-dialogs.js";
import { currentAdminRoute, publishAdminActiveTab, publishAdminAuthGateState, publishAdminMessageState, publishAdminOrdersBadgeCount } from "./admin-shell-state.js";
import { publishAdminNeeds } from "./admin-needs.js";
import { installCourseLayoutsController } from "./course-layouts-controller.js";
import { installDataArchiveController } from "./data-archive-controller.js";
import { installImportController } from "./import-controller.js";
import { installTeeSignReviewController } from "./tee-sign-review-controller.js";
import { normalizeConfig as normalizeScoringConfig } from "./scoring-model.js";
import { destination, navigationHref, readAppRoute } from "../shared/app-navigation.js";
import { resolveApiBase } from "../shared/api-base.js";
import { readMemberToken } from "../shared/member-session.js";

export function startAdminController() {
        // ============================================================
        //  Config + auth — admin.html relies on the session the member
        //  established on the Members page. The session token lives in
        //  localStorage under 'gvdg_member_token' (migrated from sessionStorage)
        //  and is preserved across PWA restarts.
        // ============================================================
        const AUTH_BASE = resolveApiBase({ datasetKeys: ['authBase'] });
        let ME_ID = null;   // the signed-in admin's memberId (from /me .sub), for the self-demote warning

        // Shared fetch helper (delegates to admin-api.js for in-flight dedup, 30s GET cache, and write invalidation).
        function api(path, { method = 'GET', token, body, fresh = false } = {}) {
            return adminRequest(path, { method, token: token ?? '', body, fresh });
        }

        function setAdminAuthGateState(state) {
            publishAdminAuthGateState(state);
        }

        function showAdminPanel() {
            setAdminAuthGateState({ status: 'panel' });
            initAdmin();
        }

        // Render the gate with a message and (optionally) a link back to the
        // Members page so the user can sign in. Never injects API data.
        function showGate(message, withMembersLink) {
            setAdminAuthGateState({ status: 'gate', message, withMembersLink: Boolean(withMembersLink) });
        }

        // On load: verify the session token grants admin, then show the panel.
        async function checkAdminSession() {
            const token = readMemberToken();
            if (!token) {
                showGate('Admin sign-in required — please log in on the Members page first.', true);
                return;
            }
            try {
                const res = await api('/me', { token });
                if (res.status === 200) {
                    const data = await res.json();
                    ME_ID = data && data.sub ? data.sub : null;
                    if (data && data.isAdmin === true) {
                        showAdminPanel();
                    } else {
                        showGate("You don't have admin access.", false);
                    }
                } else {
                    showGate('Session expired — log in again.', true);
                }
            } catch (e) {
                showGate('Session expired — log in again.', true);
            }
        }

        let adminInited = false;
        function setAdminMessageState(state) {
            publishAdminMessageState(state);
        }
        function adminMsg(text, ok) {
            const message = text || '';
            setAdminMessageState({ text: message, ok: message ? ok === true : null });
        }
        function adminApi(path, opts) { return api(path, { ...(opts || {}), token: readMemberToken() }); }
        function dollarsFromCents(c) { const n = Number(c || 0); const abs = Math.abs(n); const out = '$' + (abs / 100).toLocaleString(undefined, { minimumFractionDigits: abs % 100 ? 2 : 0 }); return n < 0 ? '-' + out : out; }
        function dollarsToCents(v) { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n * 100) : null; }
        let adminCoursesCache = [];
        let loadTeeSignReview = async () => {};
        let adminProductInventoryControlsSnapshot = {};
        let adminOrderControlsSnapshot = {};
        let lastEventId = null;
        let lastCourseId = null;
        let navTicket = 0;
        let loadCourseLayouts = async () => {};

        function publishRoute(tabValue, detail = {}, { fromHistory = false, focusHeading = true } = {}) {
            const item = destination('admin', tabValue);
            const contextId = (value) => /^\d{1,12}$/.test(String(value ?? '')) && Number(value) > 0 ? String(Number(value)) : null;
            const eventContext = item.context === 'event' || item.key === 'wallets' || item.key === 'create';
            const eventId = eventContext
                ? contextId('eventId' in detail ? detail.eventId : item.context === 'event' ? lastEventId : null)
                : null;
            const courseId = item.context === 'course'
                ? contextId('courseId' in detail ? detail.courseId : lastCourseId)
                : null;
            if (item.context === 'event' || eventId) lastEventId = eventId;
            if (item.context === 'course') lastCourseId = courseId;
            const memberId = item.key === 'wallets' && typeof detail.memberId === 'string' ? detail.memberId : null;
            const route = { tab: item.key, eventId, courseId, memberId, filter: detail.filter || null, focusHeading };
            if (!fromHistory) {
                const href = navigationHref('admin', window.location, item.key, route);
                const current = window.location.pathname + window.location.search + window.location.hash;
                if (href !== current || memberId !== currentAdminRoute().memberId) window.history.pushState({ memberId }, '', href);
            }
            publishAdminActiveTab(item.key, route);
            return route;
        }

        async function adminSwitch(tab, detail = {}, options = {}) {
            const route = publishRoute(tab, detail, options);
            const ticket = ++navTicket;
            const pane = destination('admin', route.tab).pane || route.tab;
            if (pane !== 'scoring') scCloseWs();
            if (pane === 'create') {
                if (!detail || !detail.eventId) aeResetForm();
                adminLoadCourses();
                adminLoadLeagues();
            }
            if (pane === 'today' || pane === 'events') adminLoadEvents();
            if (pane === 'events') { adminLoadFundraisers(); adminLoadMeetings(); }
            if (pane === 'today') { adminLoadShelf(); adminLoadOrders({ status: '' }); refreshAdminNeeds(); }
            if (pane === 'scoring') {
                if (route.eventId) {
                    await Promise.all([
                        scLoadEvents(),
                        scSelectEventFromReact({ eventId: route.eventId }),
                    ]);
                } else {
                    await scLoadEvents();
                    if (ticket !== navTicket) return;
                    const selected = route.tab === 'scoring' ? scEvents().find((event) => event.status === 'live')?.id : null;
                    if (selected) publishRoute(route.tab, { eventId: selected }, { fromHistory: true, focusHeading: false });
                    await scSelectEventFromReact({ eventId: selected });
                }
            }
            if (pane === 'layouts') {
                adminLoadCourses();
                await loadCourseLayouts({ courseId: route.courseId });
            }
            if (pane === 'leagues-mgmt') adminLoadLeagues();
            if (pane === 'fundraisers') adminLoadFundraisers();
            if (pane === 'meetings') adminLoadMeetings();
            if (pane === 'registration') {
                if (route.eventId) {
                    await Promise.all([
                        rgLoadEvents(),
                        rgSelectEventFromReact({ eventId: route.eventId }),
                    ]);
                } else {
                    await rgLoadEvents();
                    if (ticket !== navTicket) return;
                    await rgSelectEventFromReact({ eventId: route.eventId });
                }
            }
            if (pane === 'shop') adminLoadProducts(route.filter === 'stock' ? { status: 'active', sort: 'stock_asc', lowStock: true } : { ...adminProductInventoryControlsSnapshot, lowStock: false });
            if (pane === 'orders') adminLoadOrders({ status: route.filter === 'new' ? 'unfulfilled' : route.filter === 'handoff' ? 'ready' : '' });
            if (pane === 'tee-signs') loadTeeSignReview({ courseId: route.courseId, ...(route.filter === 'candidate' ? { status: 'candidate' } : {}) });
            if (pane === 'members') adminLoadMembers();
        }

        function navigationFromUrl(force = false) {
            const route = readAppRoute('admin', window.location);
            const queryTab = new URLSearchParams(window.location.search).get('tab');
            if (!window.location.hash && queryTab === 'orders' && !route.filter) route.filter = 'new';
            if (!window.location.hash && queryTab === 'members' && !route.filter) route.tab = 'applications';
            if (!window.location.hash && queryTab === 'tee-signs' && !route.filter) route.filter = 'candidate';
            route.memberId = window.history.state?.memberId || null;
            const current = currentAdminRoute();
            if (!force && ['tab', 'eventId', 'courseId', 'filter', 'memberId'].every((key) => current[key] === route[key])) return;
            void adminSwitch(route.tab, route, { fromHistory: true, focusHeading: !force }).catch(() => {});
        }

        function setAdminEventFormLayoutsState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-event-form-layouts', { detail: state }));
        }
        async function adminLoadEventFormLayouts(detail) {
            const courseId = detail && detail.courseId != null ? String(detail.courseId) : '';
            if (!courseId) {
                setAdminEventFormLayoutsState({ courseId: '', layouts: [], status: 'idle' });
                return;
            }
            setAdminEventFormLayoutsState({ courseId, layouts: [], status: 'loading' });
            try {
                const r = await api('/courses/' + encodeURIComponent(courseId) + '/layouts');
                if (r.ok) {
                    const layouts = (await r.json()).layouts || [];
                    setAdminEventFormLayoutsState({ courseId, layouts, status: 'ready' });
                    return;
                }
            } catch (e) {}
            setAdminEventFormLayoutsState({ courseId, layouts: [], status: 'error' });
        }

        async function adminLoadCourses() {
            let courses = [];
            try { const r = await api('/courses'); if (r.ok) courses = (await r.json()).courses || []; } catch (e) {}
            adminCoursesCache = courses;
            setAdminCoursesListState({ status: 'ready', courses });
        }
        function setAdminCoursesListState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-courses-list', { detail: state }));
        }

        async function adminLoadEvents() {
            window.dispatchEvent(new CustomEvent('gvdg:admin-events-list', { detail: { status: 'loading', events: [] } }));
            let events = [];
            let status = 'error';
            try {
                const r = await api('/events');
                if (r.ok) {
                    events = (await r.json()).events || [];
                    status = 'ready';
                }
            } catch (e) {}
            window.dispatchEvent(new CustomEvent('gvdg:admin-events-list', { detail: { status, events } }));
        }

        function aeResetForm() {
            window.dispatchEvent(new CustomEvent('gvdg:admin-event-form-reset'));
        }
        function aeEditEvent(ev) {
            adminSwitch('create', { eventId: ev.id });
            window.dispatchEvent(new CustomEvent('gvdg:admin-event-form-edit', { detail: { event: ev } }));
        }
        async function adminSaveEventFromReact(detail) {
            const requestId = detail && detail.requestId;
            if (!requestId) return;
            const body = detail.body || {};
            if (detail.valid !== true || !String(body.name || '').trim()) {
                const message = detail.message || 'Name required';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-event-save-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            let r;
            try {
                r = detail.eventId != null
                    ? await adminApi('/admin/events/' + detail.eventId, { method: 'PATCH', body })
                    : await adminApi('/admin/events', { method: 'POST', body: { ...body, source: 'manual' } });
            } catch (e) {
                const message = detail.eventId != null ? 'Update failed' : 'Create failed';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-event-save-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            if (r.ok) {
                const created = detail.eventId == null;
                let eventId = detail.eventId;
                if (created) {
                    const saved = await r.json().catch(() => ({}));
                    eventId = saved.event && saved.event.id;
                }
                adminMsg((created ? 'Created' : 'Updated') + ' "' + body.name + '"', true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-event-save-result', { detail: { ok: true, requestId, eventId: eventId } }));
                if (created && eventId != null) adminSwitch('registration', { eventId: eventId });
                else adminSwitch('events');
                adminLoadEvents();
            } else {
                const message = (detail.eventId != null ? 'Update' : 'Create') + ' failed (' + r.status + ')';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-event-save-result', { detail: { ok: false, requestId, message } }));
            }
        }

        async function adminAddCourseFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            const body = detail.body || {};
            const name = String(body.name || '').trim();
            if (detail.valid !== true || !name) {
                const message = 'Course name required';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-course-create-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/courses', { method: 'POST', body });
            } catch (err) {
                const message = 'Add course failed';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-course-create-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            if (r.ok) {
                adminMsg('Added course "' + (detail.labelText || name) + '"', true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-course-create-result', { detail: { ok: true, requestId } }));
                adminLoadCourses();
            } else {
                const message = 'Add course failed (' + r.status + ')';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-course-create-result', { detail: { ok: false, requestId, message } }));
            }
        }

        async function adminImportNearbyCoursesFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            adminMsg('Importing nearby courses…', true);
            let r;
            try {
                r = await adminApi('/admin/import/nearby-courses', { method: 'POST', body: {} });
            } catch (err) {
                const message = 'Nearby course import failed';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-nearby-courses-import-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            if (r.ok) {
                const d = await r.json();
                const imported = d && d.imported != null ? d.imported : 0;
                adminMsg('Imported ' + imported + ' nearby courses', true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-nearby-courses-import-result', { detail: { ok: true, requestId, imported } }));
                adminLoadCourses();
            } else {
                const message = 'Nearby course import failed (' + r.status + ')';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-nearby-courses-import-result', { detail: { ok: false, requestId, message } }));
            }
        }

        // ============================================================
        //  Live Scoring (S2). React owns the visible scorekeeper UI; this
        //  bridge loads events/snapshots, handles admin API requests, and
        //  publishes state/result events.
        // ============================================================
        let scEventId = null, scSnap = null, scSelectedEvent = null, scTeeSignData = { teeSigns: [], layouts: [] };
        let scEventsState = { status: 'loading', events: [] };
        let scState = { eventId: '', layouts: [], status: 'idle' };
        function scCurrentConfig(config) {
            return normalizeScoringConfig(config || null, null, null);
        }
        function setAdminScoringEventsState(state) {
            scEventsState = state && typeof state === 'object' ? state : { status: 'loading', events: [] };
            window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-events-state', { detail: scEventsState }));
        }
        function setAdminScoringState(state) {
            scState = state && typeof state === 'object' ? state : { eventId: '', layouts: [], status: 'idle' };
            window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-state', { detail: scState }));
        }
        function finishAdminScoringAction(kind, ok, extra) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-action-result', { detail: { ...(extra || {}), kind, ok } }));
        }
        function scEvents() {
            return scEventsState && Array.isArray(scEventsState.events) ? scEventsState.events : [];
        }
        function scEventById(id) {
            return scEvents().find((event) => String(event && event.id) === String(id)) || null;
        }
        function scEventConfig(event) {
            return normalizeScoringConfig(event && (event.liveScoringConfig || event.live_scoring_config || event.live_scoring_config_json || null), event && event.play_format, event && event.format);
        }
        async function scLayoutsForEvent(event) {
            const courseId = event && event.course_id;
            if (!courseId) return [];
            try {
                const r = await api('/courses/' + encodeURIComponent(courseId) + '/layouts');
                if (r.ok) return (await r.json()).layouts || [];
            } catch (e) {}
            return [];
        }

        async function scLoadEvents() {
            setAdminScoringEventsState({ status: 'loading', events: [] });
            let events = [];
            try { const r = await api('/events'); if (r.ok) events = (await r.json()).events || []; } catch (e) {}
            setAdminScoringEventsState({ status: 'ready', events });
            if (scEventId) scSelectedEvent = scEventById(scEventId) || scSelectedEvent;
        }

        async function scSelectEventFromReact(detail) {
            const eventId = detail && detail.eventId ? Number(detail.eventId) : null;
            if (scWsEvent && scWsEvent !== eventId) scCloseWs();
            scEventId = eventId;
            scSnap = null;
            scTeeSignData = { teeSigns: [], layouts: [] };
            if (!scEventId) {
                scCloseWs();
                scSelectedEvent = null;
                setAdminScoringState({ eventId: '', layouts: [], status: 'idle' });
                return;
            }
            scSelectedEvent = scEventById(scEventId);
            if (!scSelectedEvent) {
                await scLoadEvents();
                if (eventId !== scEventId) return;
                scSelectedEvent = scEventById(eventId);
            }
            if (!scSelectedEvent) {
                scCloseWs();
                setAdminScoringState({ eventId: String(scEventId), layouts: [], message: 'Event not found.', status: 'error' });
                return;
            }
            setAdminScoringState({ event: scSelectedEvent, eventId: String(scEventId), layouts: [], status: 'loading' });
            if (scSelectedEvent.status === 'live' || scSelectedEvent.status === 'final' || currentAdminRoute().tab === 'results') {
                await scRefresh();
                return;
            }
            scCloseWs();
            await scShowStartControls();
        }
        async function scShowStartControls(validation) {
            const eventId = scEventId;
            const layouts = await scLayoutsForEvent(scSelectedEvent);
            if (eventId !== scEventId) return;
            setAdminScoringState({
                config: scEventConfig(scSelectedEvent),
                event: scSelectedEvent,
                eventId: String(scEventId),
                layoutId: scSelectedEvent.layout_id == null ? '' : String(scSelectedEvent.layout_id),
                layouts,
                status: 'start',
                validation: validation || '',
            });
        }

        function scStartErrorMessage(status, body) {
            const error = body && body.error;
            if (error === 'no_layout_holes') {
                return 'That event has no layout with pars - pick one above (or build one on the Layouts tab).';
            }
            if (error === 'empty_roster') {
                return (body && body.message) || 'Add players in Registration before starting live scoring.';
            }
            if (error === 'invalid_score_targets' && body && body.message) {
                return body.message;
            }
            return 'Start failed (' + status + ')';
        }

        async function scStartFromReact(detail) {
            scEventId = detail && detail.eventId ? Number(detail.eventId) : scEventId;
            scSelectedEvent = scEventById(scEventId) || scSelectedEvent;
            try {
                const layoutId = detail && detail.layoutId ? Number(detail.layoutId) : null;
                if (layoutId) {
                    const pr = await adminApi('/admin/events/' + scEventId, { method: 'PATCH', body: { layout_id: layoutId } });
                    if (pr.ok && scSelectedEvent) scSelectedEvent.layout_id = layoutId;
                }
                const liveScoringConfig = scCurrentConfig(detail && detail.liveScoringConfig);
                if (liveScoringConfig.scoringStyle === 'matchplay') {
                    const current = scState && typeof scState === 'object' ? scState : {};
                    setAdminScoringState({ ...current, validation: 'Match play requires exactly two score targets per card; start will be blocked if the roster/pairs do not satisfy that.' });
                }
                // The round always seeds from BOTH registered players and manually-added walk-ons (unioned server-side).
                const r = await adminApi('/events/' + scEventId + '/live/start', { method: 'POST', body: { liveScoringConfig } });
                if (r.ok) {
                    adminMsg('Live scoring started', true);
                    if (scSelectedEvent) scSelectedEvent.status = 'live';
                    finishAdminScoringAction('start', true);
                    await scRefresh();
                } else {
                    const e = await r.json().catch(() => ({}));
                    adminMsg(scStartErrorMessage(r.status, e), false);
                    finishAdminScoringAction('start', false);
                    if (e && e.error === 'empty_roster' && scEventId) {
                        const targetEventId = scEventId;
                        await adminSwitch('registration', { eventId: targetEventId });
                        setAdminRegistrationControlsState({
                            notice: 'This event has no players yet. Add the pairs (same pair label on both teammates), then come back to Live Scoring to start.',
                        });
                    }
                }
            } catch {
                adminMsg('Start failed', false);
                finishAdminScoringAction('start', false);
            }
        }

        async function scRefresh() {
            if (!scEventId) return;
            const eventId = scEventId;
            let r;
            try {
                r = await api('/events/' + eventId + '/live');
            } catch {
                if (eventId === scEventId) setAdminScoringState({ event: scSelectedEvent, eventId: String(scEventId), layouts: [], message: 'Could not reach live scoring.', status: 'error' });
                return;
            }
            if (eventId !== scEventId) return;
            if (!r.ok) {
                setAdminScoringState({ event: scSelectedEvent, eventId: String(scEventId), layouts: [], message: 'Live scoring is not available for this event.', status: 'error' });
                return;
            }
            const snap = await r.json();
            if (eventId !== scEventId) return;
            scSnap = snap;
            if (scSnap.status !== 'live' && scSnap.status !== 'final') {
                if (scSelectedEvent && scSelectedEvent.status === 'final') {
                    scSnap = null;
                    setAdminScoringState({
                        authBase: AUTH_BASE,
                        canCancel: false,
                        canOverride: false,
                        event: scSelectedEvent,
                        eventId: String(eventId),
                        layouts: [],
                        snap: null,
                        status: 'final',
                        teeSignData: scTeeSignData,
                    });
                    return;
                }
                if (currentAdminRoute().tab === 'results') {
                    setAdminScoringState({ event: scSelectedEvent, eventId: String(eventId), layouts: [], message: 'Results will appear when scoring starts.', status: 'error' });
                    return;
                }
                await scShowStartControls(scSelectedEvent && scSelectedEvent.status === 'live'
                    ? 'Event is marked Live, but scoring has not started yet. Add players if needed, then start live scoring here.'
                    : '');
                return;
            }
            // Render the scorecard and open live updates immediately; tee-sign references hydrate in the background.
            scTeeSignData = { authBase: AUTH_BASE, layouts: [], teeSigns: [], token: readMemberToken() };
            publishScoringLiveState();
            if (scSnap.status === 'live') scConnectWs();
            void scLoadTeeSignData().then((teeSignData) => {
                if (eventId !== scEventId) return;
                scTeeSignData = teeSignData;
                publishScoringLiveState();
            }).catch(() => {});
        }
        async function scLoadTeeSignData() {
            const courseId = scSelectedEvent && scSelectedEvent.course_id;
            if (!courseId) return { teeSigns: [], layouts: [] };
            const token = readMemberToken();
            const [td, ld] = await Promise.all([
                api('/courses/' + encodeURIComponent(courseId) + '/tee-signs', { token }).then((r) => r.ok ? r.json() : null).catch(() => null),
                api('/courses/' + encodeURIComponent(courseId) + '/layouts').then((r) => r.ok ? r.json() : null).catch(() => null),
            ]);
            return { authBase: AUTH_BASE, layouts: (ld && ld.layouts) || [], teeSigns: (td && td.teeSigns) || [], token };
        }
        function publishScoringLiveState() {
            const live = scSnap && scSnap.status === 'live';
            setAdminScoringState({
                authBase: AUTH_BASE,
                canCancel: live,
                canOverride: live,
                event: scSelectedEvent,
                eventId: String(scEventId || ''),
                layouts: [],
                snap: scSnap,
                status: scSnap && scSnap.status === 'final' ? 'final' : 'live',
                teeSignData: scTeeSignData,
            });
        }

        // Subscribe to the live event's WebSocket so scores entered by players on the course appear here
        // as they happen. React score inputs preserve focused drafts while snapshots refresh.
        let scWs = null, scWsEvent = null, scWsTimer = null;
        function scCloseWs() {
            if (scWsTimer) { clearTimeout(scWsTimer); scWsTimer = null; }
            scWsEvent = null;
            const prev = scWs;
            scWs = null;
            try { if (prev) prev.close(); } catch (e) {}
        }
        function scConnectWs() {
            if (scWsEvent === scEventId && scWs && scWs.readyState <= 1) return;
            try { if (scWs) scWs.close(); } catch (e) {}
            scWsEvent = scEventId;
            let ws;
            try { ws = new WebSocket(AUTH_BASE.replace(/^http/, 'ws') + '/events/' + scEventId + '/live/ws'); } catch (e) { return; }
            scWs = ws;
            ws.addEventListener('message', (ev) => {
                let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
                if (msg && msg.type === 'snapshot' && scWs === ws && scWsEvent === scEventId) { scSnap = msg; publishScoringLiveState(); }
            });
            ws.addEventListener('close', () => { if (scWs === ws && scWsEvent === scEventId && !scWsTimer) scWsTimer = setTimeout(() => { scWsTimer = null; if (scWsEvent === scEventId) scConnectWs(); }, 4000); });
            ws.addEventListener('error', () => { try { ws.close(); } catch (e) {} });
        }

        async function scApplyOverrideFromReact(detail) {
            const clear = detail && detail.clear === true;
            const hole = Number(detail && detail.hole);
            if (!hole) { adminMsg('Pick a hole to override', false); return; }
            const body = { hole, clear };
            if (!clear) {
                const par = parseInt(detail && detail.par, 10);
                const dist = parseInt(detail && detail.distance, 10);
                if (Number.isFinite(par)) { if (par < 1 || par > 15) { adminMsg('Par must be 1-15', false); return; } body.par = par; }
                if (Number.isFinite(dist)) { if (dist < 20 || dist > 2000) { adminMsg('Distance must be 20-2000 ft', false); return; } body.distance_ft = dist; }
                if (body.par == null && body.distance_ft == null) { adminMsg('Enter a temporary par and/or distance', false); return; }
            }
            try {
                const r = await adminApi('/events/' + scEventId + '/live/override', { method: 'POST', body });
                if (r.ok) { adminMsg(clear ? 'Override cleared - hole reverted' : 'Temporary override applied (this round only)', true); await scRefresh(); }
                else { const e = await r.json().catch(() => ({})); adminMsg(e.error === 'empty_override' ? 'Enter a temporary par and/or distance' : 'Override failed (' + r.status + ')', false); }
            } catch {
                adminMsg('Override failed', false);
            }
        }

        async function scPostScoreFromReact(detail) {
            const row = detail && detail.row || {};
            const hole = Number(detail && detail.hole);
            const strokes = parseInt(detail && detail.value, 10);
            const putting = scSnap && scSnap.roundConfig && scSnap.roundConfig.scoringStyle === 'putting';
            const holeMeta = putting && Array.isArray(scSnap.holes) ? scSnap.holes.find((candidate) => candidate && candidate.hole === hole) : null;
            const max = putting && holeMeta && Number.isInteger(holeMeta.par) ? holeMeta.par : 30;
            const min = putting ? 0 : 1;
            if (!(strokes >= min && strokes <= max)) { adminMsg(putting ? 'Makes must be 0–' + max : 'Strokes must be 1–30', false); return; }
            const body = { hole, strokes };
            if (row.targetId) body.targetId = row.targetId;
            else body.index = row.index;
            try {
                const r = await adminApi('/events/' + scEventId + '/live/score', { method: 'POST', body });
                if (r.ok) { scSnap = await r.json(); publishScoringLiveState(); }
                else { adminMsg('Score save failed', false); }
            } catch {
                adminMsg('Score save failed', false);
            }
        }

        async function scReopen() {
            let ok = false;
            try {
                const confirmed = await adminConfirm({
                    title: 'Reopen finalized round?',
                    message: 'Return this event to live scoring so cards can be edited and re-finalized?',
                    confirmText: 'Reopen round',
                });
                if (!confirmed) return;
                const r = await adminApi('/events/' + scEventId + '/live/reopen', { method: 'POST', body: {} });
                if (r.ok) {
                    ok = true;
                    scSnap = await r.json();
                    publishScoringLiveState();
                    scConnectWs();
                    adminMsg('Round reopened for live edits', true);
                    scLoadEvents();
                } else {
                    const e = await r.json().catch(() => ({}));
                    adminMsg((e && e.message) || 'Reopen failed', false);
                }
            } catch {
                adminMsg('Reopen failed', false);
            } finally {
                window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-action-result', { detail: { kind: 'reopen', ok } }));
            }
        }
        async function scUnlockCards() {
            let ok = false;
            try {
                const r = await adminApi('/events/' + scEventId + '/live/unlock-card', { method: 'POST', body: {} });
                if (r.ok) {
                    ok = true;
                    scSnap = await r.json();
                    publishScoringLiveState();
                    adminMsg('Submitted cards unlocked for editing', true);
                } else {
                    adminMsg('Unlock failed', false);
                }
            } catch {
                adminMsg('Unlock failed', false);
            } finally {
                window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-action-result', { detail: { kind: 'unlock', ok } }));
            }
        }
        async function scAddPlayerFromReact(detail) {
            let ok = false;
            try {
                const body = {
                    name: detail && detail.name,
                    startingHole: detail && detail.startingHole,
                    division: detail && detail.division,
                };
                const r = await adminApi('/events/' + scEventId + '/live/add-player', { method: 'POST', body });
                if (r.ok) {
                    ok = true;
                    scSnap = await r.json();
                    publishScoringLiveState();
                    adminMsg('Added ' + (body.name || 'player') + ' to live round', true);
                } else {
                    const e = await r.json().catch(() => ({}));
                    adminMsg(e.error === 'already_in_round' ? 'Player is already in this round' : 'Could not add player (' + (e.error || r.status) + ')', false);
                }
            } catch {
                adminMsg('Could not add player', false);
            } finally {
                window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-action-result', { detail: { kind: 'add-player', ok } }));
            }
        }
        async function scMoveCardFromReact(detail) {
            let ok = false;
            try {
                const body = { index: detail && detail.index, startingHole: detail && detail.startingHole };
                const r = await adminApi('/events/' + scEventId + '/live/move-card', { method: 'POST', body });
                if (r.ok) {
                    ok = true;
                    scSnap = await r.json();
                    publishScoringLiveState();
                    adminMsg('Moved player to hole ' + body.startingHole + ' card', true);
                } else {
                    const e = await r.json().catch(() => ({}));
                    adminMsg('Move failed (' + (e.error || r.status) + ')', false);
                }
            } catch {
                adminMsg('Move failed', false);
            } finally {
                window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-action-result', { detail: { kind: 'move-card', ok } }));
            }
        }
        async function scRemovePlayerFromReact(detail) {
            let ok = false;
            try {
                const body = { index: detail && detail.index, name: detail && detail.name, dnf: Boolean(detail && detail.dnf) };
                const r = await adminApi('/events/' + scEventId + '/live/remove', { method: 'POST', body });
                if (r.ok) {
                    ok = true;
                    await scRefresh();
                    adminMsg(body.dnf ? 'Marked ' + (body.name || 'player') + ' as DNF' : 'Removed ' + (body.name || 'player') + ' from round', true);
                } else {
                    const e = await r.json().catch(() => ({}));
                    adminMsg(e.error === 'player_moved' ? 'Roster changed — try again' : 'Update failed (' + (e.error || r.status) + ')', false);
                }
            } catch {
                adminMsg('Could not update player', false);
            } finally {
                window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-action-result', { detail: { kind: 'remove-player', ok } }));
            }
        }
        async function scChangeLayoutFromReact(detail) {
            let ok = false;
            try {
                const layoutId = detail && detail.layoutId;
                const r = await adminApi('/events/' + scEventId + '/live/change-layout', { method: 'POST', body: { layoutId } });
                if (r.ok) {
                    ok = true;
                    scSnap = await r.json();
                    publishScoringLiveState();
                    adminMsg('Switched live round layout', true);
                } else {
                    const e = await r.json().catch(() => ({}));
                    adminMsg('Layout switch failed (' + (e.error || r.status) + ')', false);
                }
            } catch {
                adminMsg('Layout switch failed', false);
            } finally {
                window.dispatchEvent(new CustomEvent('gvdg:admin-scoring-action-result', { detail: { kind: 'change-layout', ok } }));
            }
        }
        function scFinalize() { return doFinalize(false); } // click handler (no args)
        async function scCancel() {
            let ok = false;
            try {
                const confirmed = await adminConfirm({
                    title: 'Cancel live scoring',
                    message: 'Cancel live scoring for this event? This wipes every entered score and returns the event to Scheduled so you can re-start it.',
                    confirmText: 'Cancel scoring',
                    danger: true,
                });
                if (!confirmed) return;
                const r = await adminApi('/events/' + scEventId + '/live/cancel', { method: 'POST' });
                if (r.ok) {
                    ok = true;
                    adminMsg('Scoring cancelled — event returned to Scheduled.', true);
                    scCloseWs();
                    if (scSelectedEvent) scSelectedEvent.status = 'scheduled';
                    await scLoadEvents();
                    await scSelectEventFromReact({ eventId: scEventId });
                    adminLoadEvents();
                    return;
                }
                adminMsg('Cancel failed (' + r.status + ')', false);
            } catch {
                adminMsg('Cancel failed', false);
            } finally {
                finishAdminScoringAction('cancel', ok);
            }
        }
        async function doFinalize(force, skipConfirm) {
            let finalized = false;
            let delegated = false;
            try {
                if (!skipConfirm) {
                    const ask = force
                        ? 'Force-finalize despite unmatched scorecards? Results lock exactly as they stand.'
                        : 'Finalize this event? This writes final results and closes scoring.';
                    const confirmed = await adminConfirm({
                        title: force ? 'Force-finalize event' : 'Finalize event',
                        message: ask,
                        confirmText: force ? 'Force-finalize' : 'Finalize',
                        danger: force,
                    });
                    if (!confirmed) return;
                }
                const r = await adminApi('/events/' + scEventId + '/live/finalize', { method: 'POST', ...(force ? { body: { force: true } } : {}) });
                if (r.ok) {
                    finalized = true;
                    adminMsg('Event finalized — results saved.', true);
                    scCloseWs();
                    scEventId = null; scSnap = null; scSelectedEvent = null;
                    setAdminScoringState({ eventId: '', layouts: [], status: 'idle' });
                    scLoadEvents(); adminLoadEvents();
                    return;
                }
                const data = await r.json().catch(() => ({}));
                if (r.status === 409 && data.error === 'scorecard_incomplete') {
                    const conflicts = Array.isArray(data.conflicts) ? data.conflicts.length : 0;
                    const missing = Array.isArray(data.missing) ? data.missing.length : 0;
                    const c = conflicts + ' conflict' + (conflicts === 1 ? '' : 's');
                    const m = missing + ' unconfirmed score' + (missing === 1 ? '' : 's');
                    adminMsg('Scorecards don’t agree yet: ' + c + ', ' + m + '.', false);
                    await scRefresh();
                    // Admin override: the finalize route is admin-gated, so an admin may push it through.
                    const confirmed = await adminConfirm({
                        title: 'Force-finalize event',
                        message: 'Scorecards don’t fully agree (' + c + ', ' + m + '). Force-finalize as admin and lock results as they stand?',
                        confirmText: 'Force-finalize',
                        danger: true,
                    });
                    if (confirmed) {
                        delegated = true;
                        return await doFinalize(true, true); // this prompt IS the force confirmation → skip the inner one
                    }
                } else {
                    adminMsg('Finalize failed (' + r.status + ')', false);
                }
            } catch {
                adminMsg('Finalize failed', false);
            } finally {
                if (!delegated) finishAdminScoringAction('finalize', finalized);
            }
        }

        // ---- Leagues management (Phase 4) ----
        async function adminLoadLeagues() {
            let leagues = [];
            try { const r = await api('/leagues'); if (r.ok) leagues = (await r.json()).leagues || []; } catch (e) {}
            window.dispatchEvent(new CustomEvent('gvdg:admin-leagues-list', { detail: { leagues } }));
        }
        async function adminAddLeagueFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            const body = detail.body || {};
            const name = String(body.name || '').trim();
            if (detail.valid !== true || !name) {
                const message = 'League name required';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-league-create-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/leagues', { method: 'POST', body });
            } catch (err) {
                const message = 'Add league failed';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-league-create-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            if (r.ok) {
                adminMsg('Added league "' + (detail.labelText || name) + '"', true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-league-create-result', { detail: { ok: true, requestId } }));
                adminLoadLeagues();
            } else {
                const message = 'Add league failed (' + r.status + ')';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-league-create-result', { detail: { ok: false, requestId, message } }));
            }
        }
        async function adminStartLeagueNightFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            const leagueId = detail.leagueId;
            const body = detail.body || {};
            if (detail.valid !== true || !leagueId) {
                const message = !leagueId ? 'Select a league' : (body.start && !body.layout_id ? 'Pick a layout before starting live cards' : 'Week label and matches are required');
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-league-night-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/leagues/' + leagueId + '/nights', { method: 'POST', body });
            } catch (err) {
                const message = 'League night failed';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-league-night-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            const data = await r.json().catch(() => ({}));
            if (r.ok) {
                const count = data && data.night && Array.isArray(data.night.events) ? data.night.events.length : 0;
                adminMsg('Built ' + count + ' league match' + (count === 1 ? '' : 'es'), true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-league-night-result', { detail: { ok: true, requestId, night: data.night } }));
                adminLoadEvents();
                scLoadEvents();
            } else {
                const message = data.message || data.error || ('League night failed (' + r.status + ')');
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-league-night-result', { detail: { ok: false, requestId, message } }));
            }
        }

        // ---- Fundraisers management (Phase 4) ----
        async function adminLoadFundraisers() {
            let items = [];
            try { const r = await api('/fundraisers'); if (r.ok) items = (await r.json()).fundraisers || []; } catch (e) {}
            window.dispatchEvent(new CustomEvent('gvdg:admin-fundraisers-list', { detail: { fundraisers: items } }));
        }
        async function adminAddFundraiserFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            const body = detail.body || {};
            const title = String(body.title || '').trim();
            if (detail.valid !== true || !title) {
                const message = 'Title required';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-fundraiser-create-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/fundraisers', { method: 'POST', body });
            } catch (err) {
                const message = 'Add failed';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-fundraiser-create-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            if (r.ok) {
                adminMsg('Added fundraiser', true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-fundraiser-create-result', { detail: { ok: true, requestId } }));
                adminLoadFundraisers();
            } else {
                const message = 'Add failed (' + r.status + ')';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-fundraiser-create-result', { detail: { ok: false, requestId, message } }));
            }
        }

        // ---- Meetings management (Phase 4) ----
        async function adminLoadMeetings() {
            let items = [];
            try { const r = await api('/meetings'); if (r.ok) items = (await r.json()).meetings || []; } catch (e) {}
            window.dispatchEvent(new CustomEvent('gvdg:admin-meetings-list', { detail: { meetings: items } }));
        }
        async function adminAddMeetingFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            const body = detail.body || {};
            const title = String(body.title || '').trim();
            if (detail.valid !== true || !body.date || !title) {
                const message = 'Date and title required';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-meeting-create-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/meetings', { method: 'POST', body });
            } catch (err) {
                const message = 'Add failed';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-meeting-create-result', { detail: { ok: false, requestId, message } }));
                return;
            }
            if (r.ok) {
                adminMsg('Added meeting', true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-meeting-create-result', { detail: { ok: true, requestId } }));
                adminLoadMeetings();
            } else {
                const message = 'Add failed (' + r.status + ')';
                adminMsg(message, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-meeting-create-result', { detail: { ok: false, requestId, message } }));
            }
        }

        // --- Members: onboard / issue temporary PINs ---
        function showTempPin(member, tempPin) {
            const state = { member: member || null, tempPin: tempPin || '' };
            window.dispatchEvent(new CustomEvent('gvdg:admin-member-temp-pin', { detail: state }));
            const pin = String(tempPin || '').trim();
            if (!pin) return;
            const name = member && member.name ? member.name : 'this member';
            const signInId = (member && (member.pdgaNo || member.udisc || member.email)) || '';
            const idNote = signInId ? ' Sign-in ID: ' + signInId + '.' : '';
            adminShowPin({
                title: 'Temporary PIN for ' + name,
                pin: pin,
                copyText: signInId ? ('Sign-in: ' + signInId + ' | Temporary PIN: ' + pin) : pin,
                message: 'Give this PIN to the member.' + idNote + ' They will set a new one when they sign in. Their old PIN no longer works.',
            });
        }
        let adminMembersQuietRefresh = false;
        async function adminLoadMembers() {
            const quiet = adminMembersQuietRefresh;
            adminMembersQuietRefresh = false;
            if (!quiet) {
                window.dispatchEvent(new CustomEvent('gvdg:admin-members-list', { detail: { status: 'loading', members: [], currentMemberId: ME_ID } }));
            }
            // Members and applications load side by side (one after the other made the Members tab slow).
            const applications = adminLoadMembershipApplications(quiet);
            let members = [];
            try { const r = await adminApi('/admin/members'); if (r.ok) members = (await r.json()).members || []; } catch (e) {}
            window.dispatchEvent(new CustomEvent('gvdg:admin-members-list', { detail: { status: 'ready', members, currentMemberId: ME_ID } }));
            await applications;
        }
        async function adminLoadMembershipApplications(quiet) {
            if (!quiet) {
                window.dispatchEvent(new CustomEvent('gvdg:admin-membership-applications', { detail: { status: 'loading', applications: [] } }));
            }
            let applications = [];
            let duesOnline = false;
            try { const r = await adminApi('/admin/members/applications'); if (r.ok) { const d = await r.json(); applications = d.applications || []; duesOnline = d.duesOnline === true; } } catch (e) {}
            window.dispatchEvent(new CustomEvent('gvdg:admin-membership-applications', { detail: { status: 'ready', applications, duesOnline } }));
            window.dispatchEvent(new CustomEvent('gvdg:admin-needs-refresh'));
        }
        async function adminCreateMemberFromReact(detail) {
            const body = detail.body || {};
            const requestId = detail.requestId;
            if (!requestId) return;
            if (!body.name) {
                adminMsg('Name is required', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-member-create-result', { detail: { ok: false, requestId } }));
                return;
            }
            if (detail.valid !== true || (!body.email && !body.pdgaNo && !body.udisc)) {
                adminMsg('Email, PDGA#, or UDisc is required', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-member-create-result', { detail: { ok: false, requestId } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/members', { method: 'POST', body });
            } catch (e) {
                adminMsg('Create failed', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-member-create-result', { detail: { ok: false, requestId } }));
                return;
            }
            if (r.ok) {
                const j = await r.json().catch(() => ({}));
                showTempPin(j.member, j.tempPin);
                // Already on the club's sheets: what came over from their held account.
                adminMsg(j.carriedOver ? 'Member created. ' + j.carriedOver : 'Member created', true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-member-create-result', { detail: { ok: true, requestId } }));
                adminMembersQuietRefresh = true;
                adminLoadMembers();
            }
            else {
                let err = {};
                try { err = await r.json(); } catch (e) {}
                const msg = err.error === 'member_exists'
                    ? 'That member is already in the club — use Reissue PIN if they need a new PIN.'
                    : err.error === 'member_conflict'
                        ? 'That email, PDGA #, or UDisc is already on another member’s account.'
                        : err.error === 'invalid_email'
                            ? 'Enter a valid email address.'
                            : 'Create failed: ' + (err.error || r.status);
                adminMsg(msg, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-member-create-result', { detail: { ok: false, requestId } }));
            }
        }

        function adminProductInventoryControlsState(detail) {
            const source = detail && typeof detail === 'object' ? detail : adminProductInventoryControlsSnapshot;
            const sort = typeof source.sort === 'string' && source.sort ? source.sort : 'newest';
            const status = typeof source.status === 'string' && source.status ? source.status : 'active';
            adminProductInventoryControlsSnapshot = { sort, status, lowStock: source.lowStock === true };
            return adminProductInventoryControlsSnapshot;
        }
        async function adminLoadProducts(detail) {
            const { sort, status, lowStock } = adminProductInventoryControlsState(detail);
            setAdminProductsListState({ status: 'loading', products: [], inventoryStatus: status });
            let products = [];
            const params = new URLSearchParams();
            if (sort) params.set('sort', sort);
            if (status) params.set('status', status);
            try { const r = await adminApi('/admin/shop/products?' + params.toString()); if (r.ok) products = (await r.json()).products || []; } catch (e) {}
            if (lowStock) products = products.filter((product) => Number(product.stock_qty) <= 2);
            setAdminProductsListState({ status: 'ready', products, inventoryStatus: status, lowStock, sort });
        }
        function setAdminProductsListState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-products-list', { detail: state }));
        }
        // Today's "Low on the shelf": a count, not the whole product list with its photos.
        async function adminLoadShelf() {
            let shelf = { count: 0, name: '' };
            try {
                const r = await adminApi('/admin/shop/low-stock');
                if (r.ok) shelf = await r.json();
            } catch (e) {}
            window.dispatchEvent(new CustomEvent('gvdg:admin-shelf', { detail: { count: Number(shelf.count) || 0, name: shelf.name || '' } }));
        }
        async function adminCreateProductFromReact(detail) {
            const body = detail.body || {};
            const requestId = detail.requestId;
            if (!requestId) return;
            if (detail.valid !== true || !body.name || body.price_cents == null) {
                adminMsg('Product name and price are required', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-product-create-result', { detail: { ok: false, requestId } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/shop/products', { method: 'POST', body });
            } catch (e) {
                adminMsg('Add product failed', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-product-create-result', { detail: { ok: false, requestId } }));
                return;
            }
            adminMsg(r.ok ? 'Product added' : 'Add product failed (' + r.status + ')', r.ok);
            window.dispatchEvent(new CustomEvent('gvdg:admin-product-create-result', { detail: { ok: r.ok, requestId } }));
            if (r.ok) { adminLoadProducts(); adminLoadShelf(); }
        }
        // ---- Pro shop orders: status, tracking, and the new-order badge ----
        function setOrdersBadge(n) {
            publishAdminOrdersBadgeCount(n);
        }
        function adminOrderControlsState(detail) {
            const source = detail && typeof detail === 'object' ? detail : adminOrderControlsSnapshot;
            const status = typeof source.status === 'string' ? source.status : '';
            adminOrderControlsSnapshot = { status };
            return adminOrderControlsSnapshot;
        }
        async function adminLoadOrders(detail) {
            const { status } = adminOrderControlsState(detail);
            setAdminOrdersListState({ status: 'loading', orders: [], filterStatus: status });
            let orders = [], unfulfilled = 0;
            try {
                const r = await adminApi('/admin/orders' + (status && status !== 'unfulfilled' ? '?status=' + encodeURIComponent(status) : ''));
                if (!r.ok) throw new Error('orders_failed');
                const d = await r.json();
                orders = d.orders || [];
                if (status === 'unfulfilled') orders = orders.filter((order) => order.status === 'submitted' || order.status === 'processing');
                unfulfilled = d.unfulfilled || 0;
            } catch (e) {
                setOrdersBadge(0);
                setAdminOrdersListState({ status: 'error', orders: [], filterStatus: status });
                return;
            }
            setOrdersBadge(unfulfilled);
            setAdminOrdersListState({ status: 'ready', orders, filterStatus: status });
        }
        function setAdminOrdersListState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-orders-list', { detail: state }));
        }
        async function saveOrder(id, body) {
            try {
                const r = await adminApi('/admin/orders/' + id, { method: 'PATCH', body });
                if (r.ok) {
                    adminMsg('Order #' + id + ' updated', true);
                    adminLoadOrders();
                    if (body && body.status === 'cancelled') window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-balances-refresh'));
                    return true;
                }
                const d = await r.json().catch(() => ({}));
                const msg = r.status === 409 && d.error === 'already_cancelled'
                    ? 'Cancelled orders cannot be reopened'
                    : 'Order update failed' + (d.error ? ' (' + d.error + ')' : '');
                adminMsg(msg, false);
                return false;
            } catch {
                adminMsg('Order update failed', false);
                return false;
            }
        }
        async function cancelOrder(id, status) {
            if (status === 'cancelled') return false;
            return saveOrder(id, { status: 'cancelled' });
        }
        async function deleteOrder(id) {
            try {
                const r = await adminApi('/admin/orders/' + id, { method: 'DELETE' });
                if (r.ok) {
                    adminMsg('Order #' + id + ' deleted', true);
                    adminLoadOrders();
                    window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-balances-refresh'));
                    return true;
                }
                const d = await r.json().catch(() => ({}));
                adminMsg('Order delete failed' + (d.error ? ' (' + d.error + ')' : ''), false);
                return false;
            } catch {
                adminMsg('Order delete failed', false);
                return false;
            }
        }
        // Keeps the last count while it checks (it used to blink to 0 every minute); a failed check clears it.
        async function refreshOrdersBadge() {
            try {
                const r = await adminApi('/admin/orders');
                if (!r.ok) { setOrdersBadge(0); return; }
                setOrdersBadge((await r.json()).unfulfilled || 0);
            } catch (e) { setOrdersBadge(0); }
        }

        let adminNeedsRequest = 0;
        async function refreshAdminNeeds() {
            const request = ++adminNeedsRequest;
            const next = { bagRequests: 0, bagChallenges: 0, applications: 0, teeSigns: 0, marketReports: 0, lostFoundReports: 0, karmaFlags: 0, donations: 0, workdayCheckins: 0 };
            const [tags, applications, signs, market, lostFound, donations, workdays] = await Promise.all([
                adminApi('/admin/bag-tags').then(async (r) => r.ok ? r.json() : null).catch(() => null),
                adminApi('/admin/members/applications').then(async (r) => r.ok ? r.json() : null).catch(() => null),
                adminApi('/admin/tee-signs?status=candidate').then(async (r) => r.ok ? r.json() : null).catch(() => null),
                adminApi('/admin/market/summary').then(async (r) => r.ok ? r.json() : null).catch(() => null),
                adminApi('/admin/lost-found/summary').then(async (r) => r.ok ? r.json() : null).catch(() => null),
                adminApi('/admin/donations').then(async (r) => r.ok ? r.json() : null).catch(() => null),
                adminApi('/admin/workdays').then(async (r) => r.ok ? r.json() : null).catch(() => null),
            ]);
            if (request !== adminNeedsRequest) return;
            if (tags) {
                next.bagRequests = Array.isArray(tags.requests) ? tags.requests.length : 0;
                next.bagChallenges = Array.isArray(tags.challenges) ? tags.challenges.length : 0;
            }
            if (applications) next.applications = Array.isArray(applications.applications) ? applications.applications.length : 0;
            if (signs) next.teeSigns = Array.isArray(signs.teeSigns) ? signs.teeSigns.length : 0;
            if (market) next.marketReports = Number(market.openReports) || 0;
            if (lostFound) {
                next.lostFoundReports = Number(lostFound.openReports) || 0;
                next.karmaFlags = Number(lostFound.karmaFlags) || 0;
            }
            if (donations) next.donations = Array.isArray(donations.pending) ? donations.pending.length : 0;
            if (workdays) next.workdayCheckins = Number(workdays.pendingCheckins) || 0;
            publishAdminNeeds(next);
        }

        async function adminPostWalletAdjustmentFromReact(detail) {
            const body = detail.body || {};
            const requestId = detail.requestId;
            if (!requestId) return;
            if (detail.valid !== true || !body.member_id || body.amount_cents == null || body.amount_cents === 0) {
                adminMsg('Member and non-zero amount are required', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-adjustment-result', { detail: { ok: false, requestId } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/wallets/credit', { method: 'POST', body });
            } catch (e) {
                adminMsg('Wallet update failed', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-adjustment-result', { detail: { ok: false, requestId } }));
                return;
            }
            if (r.ok) {
                const d = await r.json().catch(() => ({}));
                adminMsg('Wallet updated. Balance: ' + dollarsFromCents(d.balance_cents || 0), true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-adjustment-result', { detail: { ok: true, requestId } }));
            }
            else {
                const d = await r.json().catch(() => ({}));
                const msg = d.error === 'member_not_found' ? 'No member matches that — try their PDGA#, UDisc, or exact name'
                    : d.error === 'member_ambiguous' ? 'More than one member has that name — use their PDGA# or UDisc instead'
                    : 'Wallet update failed (' + r.status + ')';
                adminMsg(msg, false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-adjustment-result', { detail: { ok: false, requestId } }));
            }
        }

        // ---- Registration management (Track G) ----
        let rgEventId = null;
        let adminRegistrationControlsSnapshot = { status: 'loading', events: [], selectedEventId: null, configStatus: 'idle', config: null };
        function currentAdminRegistrationControlsState() {
            const state = adminRegistrationControlsSnapshot;
            return state && typeof state === 'object' ? state : { status: 'loading', events: [], selectedEventId: null, configStatus: 'idle', config: null };
        }
        function setAdminRegistrationControlsState(state) {
            const current = currentAdminRegistrationControlsState();
            const next = Object.assign({}, current, state || {});
            adminRegistrationControlsSnapshot = next;
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-controls', { detail: next }));
        }
        function setAdminRegistrationMemberOptionsState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-member-options', { detail: state }));
        }
        function setAdminRegistrationClubMembersState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-members-list', { detail: state }));
        }
        function rgClearSelectedEventState() {
            setAdminRegistrationRosterState({ status: 'ready', registrations: [], manualPlayers: [] });
            setAdminRegistrationMemberOptionsState({ status: 'ready', options: [] });
            setAdminRegistrationClubMembersState({ status: 'ready', members: [] });
            setAdminRegistrationCtpsState({ status: 'ready', ctps: [] });
            setAdminRegistrationCreditsState({ status: 'ready', payouts: [] });
            setAdminRegistrationAcePotState({ status: 'ready', acePot: null });
        }
        function rgSelectedEventLabel() {
            const state = currentAdminRegistrationControlsState();
            const selected = String(state.selectedEventId || '');
            const event = (state.events || []).find((item) => String(item.id) === selected);
            if (!event) return 'event';
            return event.name ? event.name + (event.status ? ' [' + event.status + ']' : '') : 'event';
        }
        async function rgLoadEvents() {
            setAdminRegistrationControlsState({ status: 'loading' });
            let events = [];
            try {
                const r = await api('/events');
                if (!r.ok) throw new Error('events_failed');
                events = ((await r.json()).events || []).filter((e) => e.status === 'scheduled' || e.status === 'live' || String(e.id) === currentAdminRoute().eventId);
            } catch (e) {
                setAdminRegistrationControlsState({ status: 'error', events: [] });
                return;
            }
            setAdminRegistrationControlsState({ status: 'ready', events });
        }
        async function rgSelectEventFromReact(detail) {
            const rawEventId = detail && detail.eventId != null && detail.eventId !== '' ? detail.eventId : null;
            const selectedEventId = rawEventId == null ? null : rawEventId;
            rgEventId = selectedEventId == null ? null : Number(selectedEventId);
            if (!rgEventId || !Number.isFinite(rgEventId)) {
                rgEventId = null;
                setAdminRegistrationControlsState({ selectedEventId: null, configStatus: 'idle', config: null });
                rgClearSelectedEventState();
                return;
            }
            const eventId = rgEventId;
            setAdminRegistrationControlsState({ selectedEventId: eventId, configStatus: 'loading', config: null });
            // Start roster, member picker, CTPs, credits, and ace pot concurrently with the registration config fetch.
            rgLoadRoster();
            rgLoadMembers();
            rgLoadCtps();
            rgLoadCredits();
            rgLoadAcePot();
            let cfg = null;
            let configStatus = 'ready';
            try {
                const r = await adminApi('/events/' + eventId + '/registration');
                if (!r.ok) throw new Error('registration_config_failed');
                cfg = (await r.json()).config || null;
            } catch (e) {
                configStatus = 'error';
            }
            if (eventId !== rgEventId) return;
            setAdminRegistrationControlsState({ selectedEventId: eventId, configStatus, config: cfg, notice: null });
        }
        async function rgSaveConfigFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            if (!rgEventId || detail.valid !== true) {
                adminMsg('Select an event first', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-config-save-result', { detail: { ok: false, requestId } }));
                return;
            }
            const body = detail.body || {};
            try {
                const r = await adminApi('/admin/events/' + rgEventId + '/config', { method: 'PUT', body });
                adminMsg(r.ok ? 'Registration settings saved' : 'Save failed (' + r.status + ')', r.ok);
                if (r.ok) setAdminRegistrationControlsState({ configStatus: 'ready', config: body });
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-config-save-result', { detail: { ok: r.ok, requestId } }));
            } catch {
                adminMsg('Save failed', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-config-save-result', { detail: { ok: false, requestId } }));
            }
        }
        async function rgLoadRoster(options) {
            const eventId = rgEventId;
            const quiet = Boolean(options && options.quiet);
            if (!quiet) setAdminRegistrationRosterState({ status: 'loading', registrations: [], manualPlayers: [] });
            let regs = [];
            let manual = [];
            let ok = true;
            const [regsRes, eventRes] = await Promise.all([
                adminApi('/admin/events/' + eventId + '/registrations').then(async (r) => {
                    if (!r.ok) throw new Error('registrations_failed');
                    return (await r.json()).registrations || [];
                }).catch(() => { ok = false; return []; }),
                api('/events/' + eventId).then(async (r) => {
                    if (!r.ok) throw new Error('event_failed');
                    return ((await r.json()).event || {}).players || [];
                }).catch(() => { ok = false; return []; }),
            ]);
            regs = regsRes;
            manual = eventRes;
            if (eventId !== rgEventId || (!ok && quiet)) return;
            const memberOptions = regs.filter((rg) => rg.member_id).map((rg) => ({ value: rg.member_id, label: rg.name || rg.member_id }));
            setAdminRegistrationMemberOptionsState({ status: ok ? 'ready' : 'error', options: memberOptions });
            setAdminRegistrationRosterState({ status: ok ? 'ready' : 'error', registrations: regs, manualPlayers: manual });
        }
        async function rgLoadMembers() {
            setAdminRegistrationClubMembersState({ status: 'loading', members: [] });
            let members = [];
            let ok = true;
            try {
                const r = await adminApi('/admin/members');
                if (!r.ok) throw new Error('members_failed');
                members = (await r.json()).members || [];
            } catch (e) {
                ok = false;
            }
            setAdminRegistrationClubMembersState({ status: ok ? 'ready' : 'error', members });
        }
        function setAdminRegistrationRosterState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-roster', { detail: state }));
        }
        async function adminLoadDesk(eventId, quiet) {
            const id = Number(eventId);
            if (!id) return;
            if (!quiet) window.dispatchEvent(new CustomEvent('gvdg:admin-desk', { detail: { eventId: String(id), status: 'loading', players: [] } }));
            let regs = [];
            let ok = true;
            try {
                const r = await adminApi('/admin/events/' + id + '/registrations');
                if (!r.ok) throw new Error('desk_failed');
                regs = (await r.json()).registrations || [];
            } catch (e) { ok = false; }
            window.dispatchEvent(new CustomEvent('gvdg:admin-desk', { detail: {
                eventId: String(id),
                players: regs.map((row) => ({ checkedIn: Boolean(row.checked_in), id: row.id, name: row.name || 'Player', paid: Boolean(row.paid_entry) })),
                status: ok ? 'ready' : 'error',
            } }));
        }
        async function rgAddManualPlayerFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            if (!rgEventId) {
                adminMsg('Select an event first', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-manual-player-add-result', { detail: { ok: false, requestId } }));
                return;
            }
            const body = detail.body || {};
            if (detail.valid !== true || !String(body.name || '').trim()) {
                adminMsg('Player name required', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-manual-player-add-result', { detail: { ok: false, requestId } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/events/' + rgEventId + '/players', { method: 'POST', body });
            } catch (e) {
                adminMsg('Add player failed', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-manual-player-add-result', { detail: { ok: false, requestId } }));
                return;
            }
            if (r.ok) {
                adminMsg('Player added', true);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-manual-player-add-result', { detail: { ok: true, requestId } }));
                rgLoadRoster({ quiet: true });
            } else {
                const e = await r.json().catch(() => ({}));
                adminMsg(rgRosterMutationError(e, r.status, 'Add player failed'), false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-manual-player-add-result', { detail: { ok: false, requestId } }));
            }
        }
        async function rgAddMembersFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            if (!rgEventId) {
                adminMsg('Select an event first', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-members-add-result', { detail: { ok: false, requestId } }));
                return;
            }
            const body = detail.body || {};
            const ids = Array.isArray(body.member_ids) ? body.member_ids : [];
            if (detail.valid !== true || !ids.length) {
                adminMsg('Select at least one member', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-members-add-result', { detail: { ok: false, requestId } }));
                return;
            }
            let r;
            try {
                r = await adminApi('/admin/events/' + rgEventId + '/registrations', { method: 'POST', body });
            } catch (e) {
                adminMsg('Add members failed', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-members-add-result', { detail: { ok: false, requestId } }));
                return;
            }
            if (r.ok) {
                const data = await r.json().catch(() => ({}));
                const added = Array.isArray(data.added) ? data.added.length : 0;
                const skipped = Array.isArray(data.skipped) ? data.skipped.length : 0;
                let msg = added ? ('Added ' + added + ' member' + (added === 1 ? '' : 's')) : 'No members added';
                if (skipped) msg += ' (' + skipped + ' skipped)';
                adminMsg(msg, added > 0);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-members-add-result', { detail: { ok: true, requestId, added, skipped } }));
                rgLoadRoster({ quiet: true });
            } else {
                const e = await r.json().catch(() => ({}));
                adminMsg(rgRosterMutationError(e, r.status, 'Add members failed'), false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-members-add-result', { detail: { ok: false, requestId } }));
            }
        }
        function rgRosterMutationError(body, status, fallback) {
            const error = body && body.error;
            if (error === 'scoring_started') return (body && body.message) || 'Live scoring already started — add or remove players on the scorecard instead.';
            if (error === 'already_registered') return 'That player is already on this event.';
            if (error === 'event_started') return 'This event has already started. Cancel scoring before changing the roster.';
            if (error === 'too_many_members') return 'Select 40 or fewer members at a time.';
            return fallback + ' (' + status + ')';
        }
        async function rgRemoveManualPlayer(player) {
            try {
                const r = await adminApi('/admin/events/' + rgEventId + '/players/' + player.id, { method: 'DELETE' });
                if (r.ok) { adminMsg('Player removed', true); rgLoadRoster({ quiet: true }); return; }
                const e = await r.json().catch(() => ({}));
                adminMsg(rgRosterMutationError(e, r.status, 'Remove failed'), false);
            } catch {
                adminMsg('Remove failed', false);
            }
        }
        async function rgRemoveRegistration(registration) {
            try {
                const r = await adminApi('/admin/events/' + rgEventId + '/registrations/' + registration.id, { method: 'DELETE' });
                if (r.ok) { adminMsg('Player removed', true); rgLoadRoster({ quiet: true }); return; }
                const e = await r.json().catch(() => ({}));
                adminMsg(rgRosterMutationError(e, r.status, 'Remove failed'), false);
            } catch {
                adminMsg('Remove failed', false);
            }
        }
        async function rgAwardCredit(memberId, name, amountValue, opts = {}) {
            const requestId = opts.requestId || '';
            const emit = (ok) => {
                if (requestId) window.dispatchEvent(new CustomEvent('gvdg:admin-registration-credit-result', { detail: { ok, requestId } }));
            };
            const amount = dollarsToCents(amountValue);
            if (amount == null || amount <= 0) { adminMsg('Enter a store credit amount', false); emit(false); return; }
            try {
                const body = { member_id: memberId, member_name: name || null, amount_cents: amount, note: 'Event payout: ' + rgSelectedEventLabel() };
                if (opts.idempotencyKey) body.idempotency_key = opts.idempotencyKey;
                const r = await adminApi('/admin/events/' + rgEventId + '/store-credit', { method: 'POST', body });
                if (r.ok) {
                    const d = await r.json();
                    adminMsg('Awarded ' + dollarsFromCents(amount) + ' to ' + (name || memberId) + '. Balance: ' + dollarsFromCents(d.balance_cents || 0), true);
                    rgLoadRoster({ quiet: true });
                    rgLoadCredits();
                    window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-balances-refresh'));
                    emit(true);
                } else {
                    adminMsg(await rgStoreCreditError(r, 'Store credit award failed'), false);
                    emit(false);
                }
            } catch {
                adminMsg('Store credit award failed (network error)', false);
                emit(false);
            }
        }
        async function rgStoreCreditError(r, fallback) {
            const d = await r.json().catch(() => ({}));
            if (d.error === 'member_not_found') return fallback + ': member id not found';
            if (d.error === 'invalid_store_credit') return fallback + ': enter a valid member and amount';
            if (d.error === 'ctp_already_paid') return fallback + ': store credit was already awarded for this CTP';
            if (d.error === 'idempotency_key_conflict') return fallback + ': payout already recorded with different details';
            return fallback + ' (' + r.status + ')';
        }
        async function rgPatch(rid, patch) {
            try {
                const r = await adminApi('/admin/events/' + rgEventId + '/registrations/' + rid, { method: 'PATCH', body: patch });
                if (!r.ok) adminMsg('Update failed', false);
            } catch {
                adminMsg('Update failed', false);
            }
            rgLoadRoster({ quiet: true });
        }
        // Assignment (shotgun cards by starting hole), random.
        async function rgAssign(kind, body) {
            try {
                const r = await adminApi('/admin/events/' + rgEventId + '/' + kind, { method: 'POST', body });
                adminMsg(r.ok ? 'Assigned' : 'Assign failed (' + r.status + ')', r.ok);
                if (r.ok) rgLoadRoster({ quiet: true });
                return r.ok;
            } catch {
                adminMsg('Assign failed', false);
                return false;
            }
        }
        async function rgAssignFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            if (!rgEventId) {
                adminMsg('Select an event first', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-assign-result', { detail: { ok: false, requestId } }));
                return;
            }
            const groupSize = Math.max(1, parseInt(detail.groupSize, 10) || 4);
            const ok = await rgAssign('assign-starting-holes', { shuffle: true, groupSize });
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-assign-result', { detail: { ok, requestId } }));
        }
        // CTPs
        async function rgLoadCtps() {
            const eventId = rgEventId;
            setAdminRegistrationCtpsState({ status: 'loading', ctps: [] });
            let ctps = [];
            try {
                const r = await api('/events/' + eventId + '/ctps');
                if (!r.ok) throw new Error('ctps_failed');
                ctps = (await r.json()).ctps || [];
            } catch (e) {
                if (eventId === rgEventId) setAdminRegistrationCtpsState({ status: 'error', ctps: [] });
                return;
            }
            if (eventId !== rgEventId) return;
            setAdminRegistrationCtpsState({ status: 'ready', ctps });
        }
        function setAdminRegistrationCtpsState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ctps-list', { detail: state }));
        }
        async function rgAwardCtpCredit(ctp, memberIdValue, winnerNameValue, amountValue, opts = {}) {
            const requestId = opts.requestId || '';
            const emit = (ok) => {
                if (requestId) window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ctp-credit-result', { detail: { ok, requestId } }));
            };
            const memberId = String(memberIdValue || '').trim();
            const winnerName = String(winnerNameValue || '').trim();
            const amount = dollarsToCents(amountValue);
            if (!memberId) { adminMsg('CTP store credit needs a member id', false); emit(false); return; }
            if (amount == null || amount <= 0) { adminMsg('Enter a CTP store credit amount', false); emit(false); return; }
            try {
                const body = { member_id: memberId, winner_name: winnerName || null, amount_cents: amount };
                if (opts.idempotencyKey) body.idempotency_key = opts.idempotencyKey;
                const r = await adminApi('/admin/events/' + rgEventId + '/ctps/' + ctp.id + '/store-credit', { method: 'POST', body });
                if (r.ok) {
                    const d = await r.json();
                    adminMsg('Awarded CTP credit ' + dollarsFromCents(amount) + '. Balance: ' + dollarsFromCents(d.balance_cents || 0), true);
                    rgLoadCtps();
                    rgLoadCredits();
                    window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-balances-refresh'));
                    emit(true);
                } else {
                    adminMsg(await rgStoreCreditError(r, 'CTP store credit award failed'), false);
                    emit(false);
                }
            } catch {
                adminMsg('CTP store credit award failed (network error)', false);
                emit(false);
            }
        }
        async function rgAddCtpFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            const body = detail.body || {};
            if (!rgEventId) {
                adminMsg('Select an event first', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ctp-add-result', { detail: { ok: false, requestId } }));
                return;
            }
            if (detail.valid !== true || !(Number(body.hole) >= 1)) {
                adminMsg('CTP needs a hole', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ctp-add-result', { detail: { ok: false, requestId } }));
                return;
            }
            try {
                const r = await adminApi('/admin/events/' + rgEventId + '/ctps', { method: 'POST', body });
                if (r.ok) { adminMsg('CTP added', true); rgLoadCtps(); }
                else adminMsg('Add CTP failed', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ctp-add-result', { detail: { ok: r.ok, requestId } }));
            } catch {
                adminMsg('Add CTP failed', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ctp-add-result', { detail: { ok: false, requestId } }));
            }
        }
        async function rgLoadCredits() {
            const eventId = rgEventId;
            setAdminRegistrationCreditsState({ status: 'loading', payouts: [] });
            let payouts = [];
            try {
                const r = await adminApi('/admin/events/' + eventId + '/store-credit');
                if (!r.ok) throw new Error('credits_failed');
                payouts = (await r.json()).payouts || [];
            } catch (e) {
                if (eventId === rgEventId) setAdminRegistrationCreditsState({ status: 'error', payouts: [] });
                return;
            }
            if (eventId !== rgEventId) return;
            setAdminRegistrationCreditsState({ status: 'ready', payouts });
        }
        function setAdminRegistrationCreditsState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-credits-list', { detail: state }));
        }
        // Ace pot
        async function rgLoadAcePot() {
            const eventId = rgEventId;
            setAdminRegistrationAcePotState({ status: 'loading', acePot: null });
            let pot = null;
            try {
                const r = await api('/events/' + eventId + '/ace-pot');
                if (!r.ok) throw new Error('ace_pot_failed');
                pot = (await r.json()).ace_pot;
            } catch (e) {
                if (eventId === rgEventId) setAdminRegistrationAcePotState({ status: 'error', acePot: null });
                return;
            }
            if (eventId !== rgEventId) return;
            setAdminRegistrationAcePotState({ status: 'ready', acePot: pot });
        }
        function setAdminRegistrationAcePotState(state) {
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ace-pot', { detail: state }));
        }
        async function rgAcePut(body) {
            try {
                const r = await adminApi('/admin/events/' + rgEventId + '/ace-pot', { method: 'PUT', body });
                adminMsg(r.ok ? 'Ace pot updated' : 'Ace pot failed', r.ok);
                if (r.ok) rgLoadAcePot();
                return r.ok;
            } catch {
                adminMsg('Ace pot failed', false);
                return false;
            }
        }
        async function rgAcePutFromReact(detail) {
            const requestId = detail.requestId;
            if (!requestId) return;
            if (!rgEventId) {
                adminMsg('Select an event first', false);
                window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ace-pot-action-result', { detail: { ok: false, requestId } }));
                return;
            }
            const ok = await rgAcePut(detail.body || {});
            window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ace-pot-action-result', { detail: { ok, requestId, action: detail.action || '' } }));
        }

        function initAdmin() {
            if (adminInited) { adminLoadEvents(); adminLoadCourses(); adminLoadLeagues(); return; }
            adminInited = true;
            const adminControllerDeps = { adminApi, adminMsg };
            loadCourseLayouts = installCourseLayoutsController({ api, ...adminControllerDeps }).loadCourseLayouts;
            installDataArchiveController(adminControllerDeps);
            installImportController(adminControllerDeps);
            loadTeeSignReview = installTeeSignReviewController({
                adminApi,
                adminMsg,
                api,
                authBase: AUTH_BASE,
                getCourses: () => adminCoursesCache,
                ensureCoursesLoaded: adminLoadCourses,
            }).loadReview;
            window.addEventListener('gvdg:admin-tab-request', (event) => {
                const tab = event.detail && event.detail.tab;
                if (tab) adminSwitch(tab, event.detail || {}).catch(() => {});
            });
            window.addEventListener('gvdg:admin-event-edit-request', (event) => {
                const ev = event.detail && event.detail.event;
                if (ev) aeEditEvent(ev);
            });
            window.addEventListener('gvdg:admin-event-status-request', async (event) => {
                const detail = event.detail || {};
                const ev = detail.event;
                const status = detail.status;
                if (!ev || ev.id == null || !status) return;
                try {
                    const r = await adminApi('/admin/events/' + ev.id, { method: 'PATCH', body: { status } });
                    if (r.ok) {
                        adminMsg('Updated “' + ev.name + '” → ' + status, true);
                        adminLoadEvents();
                        return;
                    }
                    const e = await r.json().catch(() => ({}));
                    adminMsg((e && e.message) || 'Update failed', false);
                    adminLoadEvents();
                } catch (err) {
                    adminMsg('Update failed', false);
                }
            });
            window.addEventListener('gvdg:admin-event-delete-request', async (event) => {
                const ev = event.detail && event.detail.event;
                if (!ev || ev.id == null) return;
                try {
                    const r = await adminApi('/admin/events/' + ev.id, { method: 'DELETE' });
                    if (r.ok) {
                        adminMsg('Deleted “' + ev.name + '”', true);
                        adminLoadEvents();
                        return;
                    }
                    const e = await r.json().catch(() => ({}));
                    if (r.status === 409 && e && e.error === 'event_has_data') {
                        const confirmed = await adminConfirm({
                            title: 'Event has paid entries or results',
                            message: e.message || 'This event has paid registrations or recorded results. Deleting it permanently erases them with no automatic refunds. Cancel the event instead, or confirm permanent delete.',
                            confirmLabel: 'Permanently delete',
                            danger: true,
                        });
                        if (!confirmed) return;
                        const r2 = await adminApi('/admin/events/' + ev.id + '?force=1', { method: 'DELETE' });
                        adminMsg(r2.ok ? 'Deleted “' + ev.name + '”' : 'Delete failed', r2.ok);
                        if (r2.ok) adminLoadEvents();
                        return;
                    }
                    adminMsg((e && e.message) || 'Delete failed', false);
                } catch (err) {
                    adminMsg('Delete failed', false);
                }
            });
            window.addEventListener('gvdg:admin-event-form-layouts-load-request', async (event) => {
                await adminLoadEventFormLayouts(event.detail || {});
            });
            window.addEventListener('gvdg:admin-event-save-request', async (event) => {
                await adminSaveEventFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-event-edit-cancel-request', () => {
                aeResetForm();
                adminSwitch('events');
            });
            window.addEventListener('gvdg:admin-import-candidate-create-request', async (event) => {
                const detail = event.detail || {};
                const candidate = detail.candidate || {};
                const requestId = detail.requestId;
                if (!requestId || !candidate.name) return;
                let ok = false;
                try {
                    let r;
                    if (candidate.type === 'league') {
                        r = await adminApi('/admin/leagues', { method: 'POST', body: { name: candidate.name, season: candidate.season || null, format: candidate.format || null, description: candidate.description || candidate.external_url || null, source: 'udisc' } });
                    } else {
                        let leagueId = null;
                        if (candidate.league_name) {
                            try {
                                const listed = await api('/leagues');
                                const leagues = listed.ok ? ((await listed.json()).leagues || []) : [];
                                const match = leagues.find((league) => league && league.name === candidate.league_name);
                                if (match) leagueId = match.id;
                            } catch (err) { /* the event can still be created without the league link */ }
                        }
                        r = await adminApi('/admin/events', { method: 'POST', body: { type: candidate.type || 'tournament', name: candidate.name, date: candidate.date || null, format: candidate.format || null, source: candidate.source || 'manual', external_url: candidate.external_url || null, notes: candidate.notes || null, league_id: leagueId } });
                    }
                    ok = r.ok;
                    if (!r.ok) adminMsg('Import failed', false);
                    if (r.ok) {
                        if (candidate.type === 'league') adminLoadLeagues();
                        else adminLoadEvents();
                    }
                } catch (err) {
                    adminMsg('Import failed', false);
                } finally {
                    window.dispatchEvent(new CustomEvent('gvdg:admin-import-candidate-create-result', { detail: { ok, requestId } }));
                }
            });
            window.addEventListener('gvdg:admin-league-create-request', async (event) => {
                await adminAddLeagueFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-league-night-request', async (event) => {
                await adminStartLeagueNightFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-fundraiser-create-request', async (event) => {
                await adminAddFundraiserFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-meeting-create-request', async (event) => {
                await adminAddMeetingFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-udisc-save-result', (event) => {
                if (event.detail && event.detail.ok) {
                    adminLoadLeagues();
                    adminLoadEvents();
                }
            });
            window.addEventListener('gvdg:admin-league-delete-request', async (event) => {
                const league = event.detail && event.detail.league;
                if (!league || league.id == null) return;
                try {
                    const r = await adminApi('/admin/leagues/' + league.id, { method: 'DELETE' });
                    const body = r.ok ? {} : await r.json().catch(() => ({}));
                    const message = r.ok ? 'Deleted league' : body.error === 'league_live' ? 'Finish the live round before deleting this league' : body.error === 'protected' ? 'The Ryder Cup league stays. Delete the imported one instead.' : 'Delete failed';
                    adminMsg(message, r.ok);
                    if (r.ok) {
                        adminLoadLeagues();
                        adminLoadEvents();
                    }
                } catch (err) {
                    adminMsg('Delete failed', false);
                }
            });
            window.addEventListener('gvdg:admin-fundraiser-status-request', async (event) => {
                const detail = event.detail || {};
                const fundraiser = detail.fundraiser;
                const status = detail.status;
                if (!fundraiser || fundraiser.id == null || !status) return;
                try {
                    const r = await adminApi('/admin/fundraisers/' + fundraiser.id, { method: 'PATCH', body: { status } });
                    adminMsg(r.ok ? 'Updated' : 'Update failed', r.ok);
                    if (r.ok) adminLoadFundraisers();
                } catch (err) {
                    adminMsg('Update failed', false);
                }
            });
            window.addEventListener('gvdg:admin-fundraiser-delete-request', async (event) => {
                const fundraiser = event.detail && event.detail.fundraiser;
                if (!fundraiser || fundraiser.id == null) return;
                try {
                    const r = await adminApi('/admin/fundraisers/' + fundraiser.id, { method: 'DELETE' });
                    adminMsg(r.ok ? 'Deleted' : 'Delete failed', r.ok);
                    if (r.ok) adminLoadFundraisers();
                } catch (err) {
                    adminMsg('Delete failed', false);
                }
            });
            window.addEventListener('gvdg:admin-meeting-delete-request', async (event) => {
                const meeting = event.detail && event.detail.meeting;
                if (!meeting || meeting.id == null) return;
                try {
                    const r = await adminApi('/admin/meetings/' + meeting.id, { method: 'DELETE' });
                    adminMsg(r.ok ? 'Deleted' : 'Delete failed', r.ok);
                    if (r.ok) adminLoadMeetings();
                } catch (err) {
                    adminMsg('Delete failed', false);
                }
            });
            window.addEventListener('gvdg:admin-member-edit-request', async (event) => {
                const detail = event.detail || {};
                const memberId = detail.memberId;
                if (!memberId || !detail.body) return;
                try {
                    const r = await adminApi('/admin/members/' + encodeURIComponent(memberId), { method: 'PATCH', body: detail.body });
                    if (r.ok) {
                        adminMsg('Member details updated', true);
                        adminMembersQuietRefresh = true;
                        adminLoadMembers();
                    } else {
                        let err = {}; try { err = await r.json(); } catch (e) {}
                        const msg = err.error === 'conflict_email' ? 'That email is already on another account.'
                            : err.error === 'conflict_pdga' ? 'That PDGA # is already on another account.'
                            : err.error === 'conflict_udisc' ? 'That UDisc username is already on another account.'
                            : err.error === 'identifier_required' ? 'Keep at least an email, PDGA #, or UDisc username.'
                            : err.error === 'invalid_email' ? 'Enter a valid email address.'
                            : ('Update failed (' + (err.error || r.status) + ')');
                        adminMsg(msg, false);
                    }
                } catch (err) {
                    adminMsg('Update failed', false);
                }
            });
            window.addEventListener('gvdg:admin-member-reset-pin-request', async (event) => {
                const detail = event.detail || {};
                const identifier = detail.identifier;
                const memberId = detail.member && detail.member.memberId;
                if (!identifier && !memberId) return;
                try {
                    const r = await adminApi('/admin/members/reset-pin', { method: 'POST', body: { identifier, memberId } });
                    if (r.ok) {
                        const j = await r.json();
                        showTempPin(j.member, j.tempPin);
                        adminMsg('New temp PIN issued', true);
                        adminMembersQuietRefresh = true;
                        adminLoadMembers();
                    } else {
                        adminMsg('Reissue failed (' + r.status + ')', false);
                    }
                } catch (err) {
                    adminMsg('Reissue failed', false);
                }
            });
            // Lift every lockout on a member (wrong-PIN, the email step's limits, Forgot PIN requests): they can try now.
            window.addEventListener('gvdg:admin-member-clear-locks-request', async (event) => {
                const member = (event.detail || {}).member;
                if (!member || !member.memberId) return;
                try {
                    const r = await adminApi('/admin/members/clear-locks', { method: 'POST', body: { memberId: member.memberId } });
                    if (r.ok) {
                        const j = await r.json().catch(() => ({}));
                        adminMsg(j.cleared ? 'Lockouts cleared for ' + member.name + ' - they can try again now' : member.name + ' has no lockouts', true);
                    } else {
                        adminMsg('Clear lockouts failed (' + r.status + ')', false);
                    }
                } catch (err) {
                    adminMsg('Clear lockouts failed', false);
                }
            });
            window.addEventListener('gvdg:admin-member-clear-passkeys-request', async (event) => {
                const member = (event.detail || {}).member;
                if (!member || !member.memberId) return;
                try {
                    const r = await adminApi('/admin/members/' + encodeURIComponent(member.memberId) + '/passkeys', { method: 'DELETE' });
                    if (r.ok) {
                        adminMsg('Passkeys cleared for ' + member.name, true);
                    } else {
                        adminMsg('Clear passkeys failed (' + r.status + ')', false);
                    }
                } catch (err) {
                    adminMsg('Clear passkeys failed', false);
                }
            });
            window.addEventListener('gvdg:admin-member-role-request', async (event) => {
                const detail = event.detail || {};
                const member = detail.member;
                const promoting = detail.isAdmin === true;
                if (!member || !member.memberId) return;
                try {
                    const r = await adminApi('/admin/members/set-role', { method: 'POST', body: { memberId: member.memberId, isAdmin: promoting } });
                    if (r.ok) {
                        adminMsg((promoting ? 'Promoted ' : 'Demoted ') + member.name, true);
                        adminLoadMembers();
                    } else {
                        let err = {}; try { err = await r.json(); } catch (e) {}
                        adminMsg(err.error === 'last_admin' ? "Can't remove the last admin" : ('Role change failed (' + r.status + ')'), false);
                    }
                } catch (err) {
                    adminMsg('Role change failed', false);
                }
            });
            // Account tiers (Admin / Member / Guest), linking a held account from the sheets, lapsed members to Guest.
            window.addEventListener('gvdg:admin-member-tier-request', async (event) => {
                const detail = event.detail || {};
                const member = detail.member;
                if (!member || !member.memberId || !detail.tier) return;
                try {
                    const r = await adminApi('/admin/members/set-tier', { method: 'POST', body: { memberId: member.memberId, tier: detail.tier } });
                    if (r.ok) {
                        adminMsg(member.name + ' is now ' + (detail.tier === 'admin' ? 'an admin' : detail.tier === 'guest' ? 'a guest' : 'a member'), true);
                    } else {
                        let err = {}; try { err = await r.json(); } catch (e) {}
                        adminMsg(err.error === 'last_admin' ? "Can't remove the last admin" : ('Tier change failed (' + r.status + ')'), false);
                    }
                    adminLoadMembers();
                } catch (err) {
                    adminMsg('Tier change failed', false);
                }
            });
            window.addEventListener('gvdg:admin-member-link-held-request', async (event) => {
                const detail = event.detail || {};
                if (!detail.heldId || !detail.memberId) return;
                try {
                    const r = await adminApi('/admin/members/link-held', { method: 'POST', body: { heldId: detail.heldId, memberId: detail.memberId } });
                    const j = r.ok ? await r.json().catch(() => ({})) : {};
                    adminMsg(r.ok ? (j.carriedOver || 'Linked') : ('Link failed (' + r.status + ')'), r.ok);
                    adminLoadMembers();
                } catch (err) {
                    adminMsg('Link failed', false);
                }
            });
            window.addEventListener('gvdg:admin-members-lapsed-to-guest-request', async () => {
                try {
                    const r = await adminApi('/admin/members/lapsed-to-guest', { method: 'POST', body: {} });
                    const j = r.ok ? await r.json().catch(() => ({})) : {};
                    adminMsg(r.ok ? ('Moved ' + (j.moved || 0) + ' lapsed ' + (j.moved === 1 ? 'member' : 'members') + ' to Guest') : ('Move failed (' + r.status + ')'), r.ok);
                    adminLoadMembers();
                } catch (err) {
                    adminMsg('Move failed', false);
                }
            });
            window.addEventListener('gvdg:admin-member-renew-request', async (event) => {
                const member = event.detail && event.detail.member;
                if (!member || !member.memberId) return;
                try {
                    const r = await adminApi('/admin/members/renew', { method: 'POST', body: { memberId: member.memberId } });
                    if (r.ok) {
                        const j = await r.json();
                        adminMsg(member.name + ' renewed through ' + (j.member && j.member.memberThroughYear), true);
                        adminLoadMembers();
                    } else {
                        let err = {}; try { err = await r.json(); } catch (e) {}
                        adminMsg(err.error === 'already_renewed' ? 'Already renewed for next year' : ('Renew failed (' + r.status + ')'), false);
                    }
                } catch (err) {
                    adminMsg('Renew failed', false);
                }
            });
            window.addEventListener('gvdg:admin-member-remove-request', async (event) => {
                const member = event.detail && event.detail.member;
                if (!member || !member.memberId) return;
                try {
                    const r = await adminApi('/admin/members/remove', { method: 'POST', body: { memberId: member.memberId } });
                    if (r.ok) {
                        adminMsg('Removed ' + member.name, true);
                        adminLoadMembers();
                    } else {
                        let err = {}; try { err = await r.json(); } catch (e) {}
                        adminMsg(err.error === 'last_admin' ? "Can't remove the last admin" : err.error === 'self' ? "You can't remove your own login" : ('Remove failed (' + r.status + ')'), false);
                    }
                } catch (err) {
                    adminMsg('Remove failed', false);
                }
            });
            window.addEventListener('gvdg:admin-product-save-request', async (event) => {
                const detail = event.detail || {};
                const product = detail.product;
                if (!product || product.id == null) return;
                let ok = false;
                try {
                    const parsedStock = parseInt(detail.stockValue, 10);
                    const r = await adminApi('/admin/shop/products/' + product.id, { method: 'PATCH', body: { price_cents: dollarsToCents(detail.priceValue), stock_qty: Number.isFinite(parsedStock) ? parsedStock : 0, active: detail.active === true } });
                    ok = r.ok;
                    adminMsg(r.ok ? 'Product updated' : 'Product update failed', r.ok);
                    if (r.ok) { adminLoadProducts(); adminLoadShelf(); }
                } catch (err) {
                    adminMsg('Product update failed', false);
                } finally {
                    window.dispatchEvent(new CustomEvent('gvdg:admin-product-save-result', { detail: { productId: product.id, ok } }));
                }
            });
            window.addEventListener('gvdg:admin-product-delete-request', async (event) => {
                const product = event.detail && event.detail.product;
                if (!product || product.id == null) return;
                try {
                    const r = await adminApi('/admin/shop/products/' + product.id, { method: 'DELETE' });
                    adminMsg(r.ok ? 'Product permanently deleted' : 'Delete failed', r.ok);
                    if (r.ok) { adminLoadProducts(); adminLoadShelf(); }
                } catch (err) {
                    adminMsg('Delete failed', false);
                }
            });
            window.addEventListener('gvdg:admin-product-photo-ready', (event) => {
                const sizeKb = event.detail && Number(event.detail.sizeKb);
                adminMsg('Photo ready (~' + (Number.isFinite(sizeKb) ? sizeKb : '?') + ' KB). Add the product to save it.', true);
            });
            window.addEventListener('gvdg:admin-product-photo-error', () => {
                adminMsg('Could not read that image - try another.', false);
            });
            window.addEventListener('gvdg:admin-product-create-request', async (event) => {
                await adminCreateProductFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-product-read-request', async (event) => {
                const detail = event.detail || {};
                const requestId = detail.requestId;
                if (!requestId || !detail.image) return;
                let fields = null;
                try {
                    const r = await adminApi('/admin/shop/read-label', { method: 'POST', body: { image: detail.image } });
                    if (r.ok) fields = (await r.json()).fields || null;
                } catch (e) {}
                window.dispatchEvent(new CustomEvent('gvdg:admin-product-read-result', { detail: { requestId, fields } }));
            });
            window.addEventListener('gvdg:admin-order-save-request', async (event) => {
                const detail = event.detail || {};
                const order = detail.order;
                if (!order || order.id == null) return;
                const body = { status: detail.status };
                if ('trackingCarrier' in detail) body.tracking_carrier = String(detail.trackingCarrier || '').trim() || null;
                if ('trackingNumber' in detail) body.tracking_number = String(detail.trackingNumber || '').trim() || null;
                const ok = await saveOrder(order.id, body);
                window.dispatchEvent(new CustomEvent('gvdg:admin-order-action-result', { detail: { requestId: detail.requestId, ok } }));
            });
            window.addEventListener('gvdg:admin-order-cancel-request', async (event) => {
                const detail = event.detail || {};
                const order = detail.order;
                if (!order || order.id == null) return;
                const ok = await cancelOrder(order.id, order.status);
                window.dispatchEvent(new CustomEvent('gvdg:admin-order-action-result', { detail: { requestId: detail.requestId, ok } }));
            });
            window.addEventListener('gvdg:admin-order-delete-request', async (event) => {
                const detail = event.detail || {};
                const order = detail.order;
                if (!order || order.id == null) return;
                const ok = await deleteOrder(order.id);
                window.dispatchEvent(new CustomEvent('gvdg:admin-order-action-result', { detail: { requestId: detail.requestId, ok } }));
            });
            window.addEventListener('gvdg:admin-wallet-adjustment-request', async (event) => {
                await adminPostWalletAdjustmentFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-member-create-request', async (event) => {
                await adminCreateMemberFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-membership-approve-request', async (event) => {
                const id = event.detail && event.detail.id;
                if (!id) return;
                let ok = false;
                try {
                    const r = await adminApi('/admin/members/applications/' + encodeURIComponent(id) + '/approve', { method: 'POST' });
                    ok = r.ok;
                    const approved = r.ok ? await r.json().catch(() => ({})) : {};
                    // Already on the club's sheets: say what came over from their held account.
                    adminMsg(r.ok ? ('Approved ' + (event.detail.name || 'applicant') + (approved.carriedOver ? '. ' + approved.carriedOver : '')) : 'Approve failed', r.ok);
                    if (r.ok) adminLoadMembers();
                } catch (err) {
                    adminMsg('Approve failed', false);
                } finally {
                    window.dispatchEvent(new CustomEvent('gvdg:admin-membership-action-result', { detail: { id, ok } }));
                }
            });
            window.addEventListener('gvdg:admin-membership-mark-paid-request', async (event) => {
                const id = event.detail && event.detail.id;
                if (!id) return;
                try {
                    const r = await adminApi('/admin/members/applications/' + encodeURIComponent(id) + '/mark-paid', { method: 'POST', body: { note: event.detail.note || '' } });
                    adminMsg(r.ok ? ('Marked ' + (event.detail.name || 'applicant') + ' paid') : 'Mark paid failed', r.ok);
                    if (r.ok) adminLoadMembershipApplications(true);
                } catch (err) {
                    adminMsg('Mark paid failed', false);
                }
            });
            window.addEventListener('gvdg:admin-membership-reject-request', async (event) => {
                const id = event.detail && event.detail.id;
                if (!id) return;
                let ok = false;
                try {
                    const r = await adminApi('/admin/members/applications/' + encodeURIComponent(id) + '/reject', {
                        method: 'POST',
                        body: { force: Boolean(event.detail && event.detail.force) },
                    });
                    ok = r.ok;
                    adminMsg(r.ok ? ('Rejected ' + (event.detail.name || 'applicant')) : 'Reject failed', r.ok);
                    if (r.ok) adminLoadMembershipApplications();
                } catch (err) {
                    adminMsg('Reject failed', false);
                } finally {
                    window.dispatchEvent(new CustomEvent('gvdg:admin-membership-action-result', { detail: { id, ok } }));
                }
            });
            window.addEventListener('gvdg:admin-registration-event-select-request', async (event) => {
                const tab = currentAdminRoute().tab;
                const next = publishRoute(tab === 'check-in' ? tab : 'registration', event.detail || {}, { focusHeading: false });
                await rgSelectEventFromReact(next);
            });
            window.addEventListener('gvdg:admin-desk-request', async (event) => {
                await adminLoadDesk(event.detail && event.detail.eventId);
            });
            window.addEventListener('gvdg:admin-desk-tap-request', async (event) => {
                const detail = event.detail || {};
                const eventId = Number(detail.eventId);
                const registrationId = detail.registrationId;
                if (!eventId || registrationId == null) return;
                try {
                    const patch = detail.settle
                        ? { checked_in: true, paid_entry: true }
                        : detail.unpay
                            ? { checked_in: false, paid_entry: false }
                            : { checked_in: false };
                    const r = await adminApi('/admin/events/' + eventId + '/registrations/' + registrationId, { method: 'PATCH', body: patch });
                    if (!r.ok) adminMsg('Check-in failed', false);
                    if (r.ok && Number(rgEventId) === eventId) rgLoadRoster({ quiet: true });
                    await adminLoadDesk(eventId, true);
                } catch (err) {
                    adminMsg('Check-in failed', false);
                }
            });
            window.addEventListener('gvdg:admin-registration-config-save-request', async (event) => {
                await rgSaveConfigFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-registration-assign-request', async (event) => {
                await rgAssignFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-registration-ctp-add-request', async (event) => {
                await rgAddCtpFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-registration-ace-pot-action-request', async (event) => {
                await rgAcePutFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-registration-roster-patch-request', async (event) => {
                const detail = event.detail || {};
                const registration = detail.registration;
                if (!registration || registration.id == null || !rgEventId) return;
                await rgPatch(registration.id, detail.patch || {});
            });
            window.addEventListener('gvdg:admin-registration-roster-credit-request', async (event) => {
                const detail = event.detail || {};
                if (!detail.memberId || !rgEventId) {
                    if (detail.requestId) window.dispatchEvent(new CustomEvent('gvdg:admin-registration-credit-result', { detail: { ok: false, requestId: detail.requestId } }));
                    return;
                }
                await rgAwardCredit(detail.memberId, detail.memberName, detail.amountValue, { idempotencyKey: detail.idempotencyKey, requestId: detail.requestId });
            });
            window.addEventListener('gvdg:admin-registration-manual-remove-request', async (event) => {
                const player = event.detail && event.detail.player;
                if (!player || player.id == null || !rgEventId) return;
                await rgRemoveManualPlayer(player);
            });
            window.addEventListener('gvdg:admin-registration-remove-request', async (event) => {
                const registration = event.detail && event.detail.registration;
                if (!registration || registration.id == null || !rgEventId) return;
                await rgRemoveRegistration(registration);
            });
            window.addEventListener('gvdg:admin-registration-manual-player-add-request', async (event) => {
                await rgAddManualPlayerFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-registration-members-add-request', async (event) => {
                await rgAddMembersFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-registration-ctp-winner-request', async (event) => {
                const detail = event.detail || {};
                const ctp = detail.ctp;
                if (!ctp || ctp.id == null || !rgEventId) return;
                const winnerName = String(detail.winnerName || '').trim();
                const winnerMemberId = String(detail.winnerMemberId || '').trim();
                try {
                    const r = await adminApi('/admin/events/' + rgEventId + '/ctps/' + ctp.id, { method: 'PATCH', body: { winner_name: winnerName || null, winner_member_id: winnerMemberId || null } });
                    adminMsg(r.ok ? 'CTP winner set' : 'CTP winner update failed (' + r.status + ')', r.ok);
                    if (r.ok) rgLoadCtps();
                } catch (err) {
                    adminMsg('CTP winner update failed', false);
                }
            });
            window.addEventListener('gvdg:admin-registration-ctp-credit-request', async (event) => {
                const detail = event.detail || {};
                const ctp = detail.ctp;
                if (!ctp || ctp.id == null || !rgEventId) {
                    if (detail.requestId) window.dispatchEvent(new CustomEvent('gvdg:admin-registration-ctp-credit-result', { detail: { ok: false, requestId: detail.requestId } }));
                    return;
                }
                await rgAwardCtpCredit(ctp, detail.winnerMemberId, detail.winnerName, detail.amountValue, { idempotencyKey: detail.idempotencyKey, requestId: detail.requestId });
            });
            window.addEventListener('gvdg:admin-registration-ctp-delete-request', async (event) => {
                const ctp = event.detail && event.detail.ctp;
                if (!ctp || ctp.id == null || !rgEventId) return;
                try {
                    const r = await adminApi('/admin/events/' + rgEventId + '/ctps/' + ctp.id, { method: 'DELETE' });
                    adminMsg(r.ok ? 'CTP deleted' : 'Delete failed (' + r.status + ')', r.ok);
                    if (r.ok) rgLoadCtps();
                } catch (err) {
                    adminMsg('Delete failed', false);
                }
            });
            window.addEventListener('gvdg:admin-course-create-request', async (event) => {
                await adminAddCourseFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-course-edit-request', async (event) => {
                const detail = event.detail || {};
                if (!detail.id || !detail.body) return;
                try {
                    const r = await adminApi('/admin/courses/' + encodeURIComponent(detail.id), { method: 'PATCH', body: detail.body });
                    adminMsg(r.ok ? 'Course updated' : 'Course update failed', r.ok);
                    if (r.ok) adminLoadCourses();
                } catch {
                    adminMsg('Course update failed', false);
                }
            });
            window.addEventListener('gvdg:admin-course-delete-request', async (event) => {
                const detail = event.detail || {};
                if (!detail.id) return;
                try {
                    const r = await adminApi('/admin/courses/' + encodeURIComponent(detail.id), { method: 'DELETE' });
                    const e = r.ok ? {} : await r.json().catch(() => ({}));
                    adminMsg(r.ok ? ('Deleted course' + (detail.name ? ' “' + detail.name + '”' : '')) : (e.error === 'course_in_use' ? 'Cannot delete a course with a live event.' : 'Course delete failed'), r.ok);
                    if (r.ok) adminLoadCourses();
                } catch {
                    adminMsg('Course delete failed', false);
                }
            });
            window.addEventListener('gvdg:admin-nearby-courses-import-request', async (event) => {
                await adminImportNearbyCoursesFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-product-inventory-controls-request', async (event) => {
                await adminLoadProducts(event.detail || {});
            });
            window.addEventListener('gvdg:admin-order-controls-request', async (event) => {
                await adminLoadOrders(event.detail || {});
            });
            window.addEventListener('gvdg:admin-scoring-load-events-request', async () => {
                await scLoadEvents();
            });
            window.addEventListener('gvdg:admin-scoring-select-event-request', async (event) => {
                const tab = currentAdminRoute().tab;
                const next = publishRoute(tab === 'results' ? tab : 'scoring', event.detail || {}, { focusHeading: false });
                await scSelectEventFromReact(next);
            });
            window.addEventListener('gvdg:admin-scoring-start-request', async (event) => {
                await scStartFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-scoring-score-request', async (event) => {
                await scPostScoreFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-scoring-override-request', async (event) => {
                await scApplyOverrideFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-scoring-finalize-request', async () => {
                await scFinalize();
            });
            window.addEventListener('gvdg:admin-scoring-reopen-request', async () => {
                await scReopen();
            });
            window.addEventListener('gvdg:admin-scoring-unlock-request', async () => {
                await scUnlockCards();
            });
            window.addEventListener('gvdg:admin-scoring-cancel-request', async () => {
                await scCancel();
            });
            window.addEventListener('gvdg:admin-scoring-add-player-request', async (event) => {
                await scAddPlayerFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-scoring-move-card-request', async (event) => {
                await scMoveCardFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-scoring-remove-player-request', async (event) => {
                await scRemovePlayerFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-scoring-change-layout-request', async (event) => {
                await scChangeLayoutFromReact(event.detail || {});
            });
            window.addEventListener('gvdg:admin-needs-refresh', () => { refreshAdminNeeds(); });
            window.addEventListener('gvdg:admin-course-context-selected', (event) => {
                publishRoute('layouts', event.detail || {}, { focusHeading: false });
            });
            window.addEventListener('popstate', () => navigationFromUrl());
            window.addEventListener('hashchange', () => navigationFromUrl());
            refreshOrdersBadge();                          // show the new-order count on load
            // Today loads its needs and shelf itself; any other first screen still gets the counts for the nav.
            if (currentAdminRoute().tab !== 'today') { refreshAdminNeeds(); adminLoadShelf(); }
            // Kept current while the admin page is in front. In the background they wait (each needs check lists the
            // applications, and KV allows 1,000 lists a day on the free plan), and catch up on return.
            let lastPoll = Date.now();
            const poll = () => {
                if (document.hidden) return;
                lastPoll = Date.now();
                refreshOrdersBadge();
                refreshAdminNeeds();
                adminLoadShelf();
            };
            setInterval(poll, 60000);
            document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastPoll > 60000) poll(); });
            navigationFromUrl(true);
            if (!['today', 'events'].includes(currentAdminRoute().tab)) adminLoadEvents();
            adminLoadCourses();
            adminLoadLeagues();
        }

        // Kick off the auth gate on load.
        checkAdminSession();

}
