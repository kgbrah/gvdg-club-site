import { adminRequest } from "./admin-api.js";
import { currentAdminRoute, publishAdminActiveTab, publishAdminAuthGateState, publishAdminMessageState } from "./admin-shell-state.js";
import { publishAdminNeeds } from "./admin-needs.js";
import { installClubContentController } from "./club-content-controller.js";
import { installCourseLayoutsController } from "./course-layouts-controller.js";
import { installDataArchiveController } from "./data-archive-controller.js";
import { installImportController } from "./import-controller.js";
import { installMembersController } from "./members-controller.js";
import { installRegistrationController } from "./registration-controller.js";
import { installScoringController } from "./scoring-controller.js";
import { installShopController } from "./shop-controller.js";
import { installTeeSignReviewController } from "./tee-sign-review-controller.js";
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

        let getAdminCoursesCache = () => [];
        let adminLoadCourses = async () => {};
        let adminLoadEvents = async () => {};
        let aeResetForm = () => {};
        let adminLoadLeagues = async () => {};
        let adminLoadFundraisers = async () => {};
        let adminLoadMeetings = async () => {};
        let loadTeeSignReview = async () => {};
        let loadCourseLayouts = async () => {};
        let scLoadEvents = async () => {};
        let scSelectEventFromReact = async () => {};
        let scEvents = () => [];
        let scCloseWs = () => {};
        let rgLoadEvents = async () => {};
        let rgSelectEventFromReact = async () => {};
        let setAdminRegistrationControlsState = () => {};
        let adminLoadMembers = async () => {};
        let adminLoadProducts = async () => {};
        let getProductInventoryControlsSnapshot = () => ({});
        let adminLoadShelf = async () => {};
        let adminLoadOrders = async () => {};
        let refreshOrdersBadge = async () => {};

        let lastEventId = null;
        let lastCourseId = null;
        let navTicket = 0;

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
                if (!detail || (!detail.eventId && !detail.preserveForm)) aeResetForm();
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
            if (pane === 'shop') adminLoadProducts(route.filter === 'stock' ? { status: 'active', sort: 'stock_asc', lowStock: true } : { ...getProductInventoryControlsSnapshot(), lowStock: false });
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

        function initAdmin() {
            if (adminInited) { adminLoadEvents(); adminLoadCourses(); adminLoadLeagues(); return; }
            adminInited = true;
            const adminControllerDeps = { adminApi, adminMsg };
            loadCourseLayouts = installCourseLayoutsController({ api, ...adminControllerDeps }).loadCourseLayouts;
            installDataArchiveController(adminControllerDeps);
            installImportController(adminControllerDeps);
            ({
                getCourses: getAdminCoursesCache,
                loadCourses: adminLoadCourses,
                loadEvents: adminLoadEvents,
                resetEventForm: aeResetForm,
                loadLeagues: adminLoadLeagues,
                loadFundraisers: adminLoadFundraisers,
                loadMeetings: adminLoadMeetings,
            } = installClubContentController({
                api,
                ...adminControllerDeps,
                adminSwitch,
                reloadScoringEvents: () => scLoadEvents(),
            }));
            loadTeeSignReview = installTeeSignReviewController({
                adminApi,
                adminMsg,
                api,
                authBase: AUTH_BASE,
                getCourses: () => getAdminCoursesCache(),
                ensureCoursesLoaded: () => adminLoadCourses(),
            }).loadReview;
            ({
                loadEvents: rgLoadEvents,
                selectEvent: rgSelectEventFromReact,
                setControlsState: setAdminRegistrationControlsState,
            } = installRegistrationController({
                api,
                ...adminControllerDeps,
                dollarsFromCents,
                dollarsToCents,
                publishRoute,
            }));
            ({
                loadEvents: scLoadEvents,
                selectEvent: scSelectEventFromReact,
                getEvents: scEvents,
                closeWs: scCloseWs,
            } = installScoringController({
                api,
                ...adminControllerDeps,
                authBase: AUTH_BASE,
                publishRoute,
                adminSwitch,
                setRegistrationControlsState: (state) => setAdminRegistrationControlsState(state),
                reloadEvents: () => adminLoadEvents(),
            }));
            ({
                loadMembers: adminLoadMembers,
            } = installMembersController({
                ...adminControllerDeps,
                getCurrentMemberId: () => ME_ID,
            }));
            ({
                loadProducts: adminLoadProducts,
                getProductInventoryControlsSnapshot,
                loadShelf: adminLoadShelf,
                loadOrders: adminLoadOrders,
                refreshOrdersBadge,
            } = installShopController({
                ...adminControllerDeps,
                dollarsFromCents,
                dollarsToCents,
            }));
            window.addEventListener('gvdg:admin-tab-request', (event) => {
                const tab = event.detail && event.detail.tab;
                if (tab) adminSwitch(tab, event.detail || {}).catch(() => {});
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
