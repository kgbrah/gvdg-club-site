import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function adminHtmlSource() {
  return readFileSync('admin.html', 'utf8');
}

function adminControllerSource() {
  return readFileSync('src/admin-app/admin-controller.js', 'utf8');
}

function adminPageAndControllerSource() {
  return `${adminHtmlSource()}\n${adminControllerSource()}`;
}

test('admin controller bridge is bundled instead of inline in admin.html', () => {
  const html = adminHtmlSource();
  const controller = adminControllerSource();
  const main = readFileSync('src/admin-app/main.js', 'utf8');

  assert.match(html, /id="crottsReactApp"/);
  assert.match(html, /<script type="module" src="admin-app\/admin-app\.js"><\/script>/);
  assert.doesNotMatch(html, /function api\(|function initAdmin\(|checkAdminSession\(\)/);
  assert.doesNotMatch(html, /<script>\s*\/\/ ============================================================/);
  assert.match(controller, /export function startAdminController\(\)/);
  assert.match(controller, /function api\(/);
  assert.match(controller, /function initAdmin\(\)/);
  assert.match(controller, /checkAdminSession\(\)/);
  assert.doesNotMatch(`${main}\n${controller}`, /admin-state-store/);
  assert.match(main, /import \{ flushSync \} from "react-dom"/);
  assert.match(main, /import \{ startAdminController \} from "\.\/admin-controller\.js"/);
  assert.match(main, /flushSync\(\(\) => createRoot\(pageChromeMount\)\.render\(h\(AdminPageChrome\)\)\)/);
  assert.match(main, /startAdminController\(\)/);
});

test('admin page chrome is rendered by the admin React bundle', () => {
  const html = adminPageAndControllerSource();
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const chrome = readFileSync('src/admin-app/page-chrome.js', 'utf8');

  assert.match(html, /id="adminReactPageChromeApp"/);
  assert.match(html, /<script type="module" src="admin-app\/admin-app\.js"><\/script>/);
  assert.doesNotMatch(html, /<header>[\s\S]*class="menu-toggle"/);
  assert.doesNotMatch(html, /class="theme-icon"|const themeToggle|const menuToggle|themeIcon\.textContent|document\.querySelector\('\.menu-toggle'\)|document\.querySelector\('header'\)|document\.querySelectorAll\('\.logout-link'\)/);
  assert.match(main, /import \{ AdminPageChrome \} from "\.\/page-chrome\.js"/);
  assert.match(main, /const pageChromeMount = document\.getElementById\("adminReactPageChromeApp"\)/);
  assert.match(main, /createRoot\(pageChromeMount\)\.render\(h\(AdminPageChrome\)\)/);
  assert.match(chrome, /export function AdminPageChrome/);
  assert.match(chrome, /data-react-admin-chrome/);
  assert.match(chrome, /Member app/);
  assert.match(chrome, /CrottsHelpLink/);
  const more = readFileSync("src/admin-app/more-page.js", "utf8");
  assert.match(more, /PlayerThemeToggle/);
  const themeChrome = readFileSync('src/shared/player-theme-chrome.js', 'utf8');
  assert.match(themeChrome, /aria-pressed/);
  assert.match(themeChrome, /localStorage\.getItem\("theme"\)/);
  assert.match(themeChrome, /localStorage\.setItem\("theme", theme\)/);
  assert.match(more, /clearMemberSession/);
  assert.doesNotMatch(chrome, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🌙|☀️/);
});

test('admin order badge updates through React instead of DOM text mutation', () => {
  const html = adminPageAndControllerSource();
  const shopController = readFileSync('src/admin-app/shop-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const nav = readFileSync('src/admin-app/navigation.js', 'utf8');
  const badge = readFileSync('src/admin-app/orders-badge.js', 'utf8');
  const shellState = readFileSync('src/admin-app/admin-shell-state.js', 'utf8');
  const setBadge = shopController.match(/function setOrdersBadge\(n\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminNavigationReactApp"/);
  assert.match(html, /import \{ installShopController \} from "\.\/shop-controller\.js"/);
  assert.match(html, /installShopController\(/);
  assert.doesNotMatch(html, /id="ordersBadgeReactApp"/);
  assert.doesNotMatch(html, /id="ordersBadge" class="orders-badge" hidden/);
  assert.ok(setBadge);
  assert.match(setBadge, /publishAdminOrdersBadgeCount\(n\)/);
  assert.match(shellState, /export function publishAdminOrdersBadgeCount\(count\)/);
  assert.match(shellState, /gvdg:admin-orders-badge/);
  assert.doesNotMatch(`${html}\n${shopController}\n${badge}`, /__gvdgAdminOrdersBadgeCount/);
  assert.doesNotMatch(setBadge, /textContent|hidden|getElementById/);
  assert.match(shopController, /async function refreshOrdersBadge\(\) \{[\s\S]*if \(!r\.ok\) \{ setOrdersBadge\(0\); return; \}[\s\S]*catch \(e\) \{ setOrdersBadge\(0\); \}/);
  assert.doesNotMatch(main, /ordersBadgeMount|ordersBadgeReactApp/);
  assert.match(nav, /import \{ AdminOrdersBadge \} from "\.\/orders-badge\.js"/);
  assert.match(readFileSync("src/admin-app/today-dashboard.js", "utf8"), /requestTab\("orders", \{ filter: "new" \}\)/);
  assert.match(nav, /h\(AdminOrdersBadge, \{ key: "badge" \}\)/);
  assert.match(badge, /export function AdminOrdersBadge/);
  assert.match(badge, /gvdg:admin-orders-badge/);
  assert.match(badge, /currentAdminOrdersBadgeCount/);
  assert.match(badge, /setCount\(currentAdminOrdersBadgeCount\(\)\)/);
  assert.match(badge, /className: "orders-badge"/);
  assert.match(badge, /if \(count <= 0\) return null/);
  assert.doesNotMatch(badge, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🌙|☀️/);
});

test('admin controller does not keep a legacy DOM element factory', () => {
  const html = [
    adminPageAndControllerSource(),
    readFileSync('src/admin-app/club-content-controller.js', 'utf8'),
    readFileSync('src/admin-app/members-controller.js', 'utf8'),
    readFileSync('src/admin-app/registration-controller.js', 'utf8'),
    readFileSync('src/admin-app/scoring-controller.js', 'utf8'),
    readFileSync('src/admin-app/shop-controller.js', 'utf8'),
  ].join('\n');

  assert.doesNotMatch(html, /const elx =|function elx|createElement\/textContent|copied verbatim/);
  assert.doesNotMatch(html, /teeSignNode|DOMParser|import \{ teeSignSvg \} from '\.\/src\/shared\/tee-sign-model\.js'/);
  assert.doesNotMatch(html, /document\.createElement|appendChild|replaceChildren|textContent\s*=|classList|querySelector/);
});

test('admin auth gate is rendered by React from auth state events', () => {
  const html = adminPageAndControllerSource();
  const shopController = readFileSync('src/admin-app/shop-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const gate = readFileSync('src/admin-app/auth-gate.js', 'utf8');
  const shellState = readFileSync('src/admin-app/admin-shell-state.js', 'utf8');
  const showPanel = html.match(/function showAdminPanel\(\) \{[\s\S]*?\n        \}/)?.[0];
  const showGate = html.match(/function showGate\(message, withMembersLink\) \{[\s\S]*?\n        \}/)?.[0];

  assert.match(html, /id="adminAuthGateReactApp"/);
  assert.doesNotMatch(html, /id="adminStatus"|id="adminGate"/);
  assert.match(html, /publishAdminActiveTab, publishAdminAuthGateState, publishAdminMessageState \} from "\.\/admin-shell-state\.js"/);
  assert.match(shopController, /publishAdminOrdersBadgeCount \} from "\.\/admin-shell-state\.js"/);
  assert.match(html, /function setAdminAuthGateState\(state\) \{[\s\S]*publishAdminAuthGateState\(state\)/);
  assert.doesNotMatch(`${html}\n${gate}`, /__gvdgAdminAuthGateState/);
  assert.ok(showPanel);
  assert.match(showPanel, /setAdminAuthGateState\(\{ status: 'panel' \}\)/);
  assert.doesNotMatch(showPanel, /adminPanel|style\.display|adminStatus|adminGate|hidden/);
  assert.ok(showGate);
  assert.match(showGate, /setAdminAuthGateState\(\{ status: 'gate', message, withMembersLink: Boolean\(withMembersLink\) \}\)/);
  assert.doesNotMatch(showGate, /adminPanel|style\.display|replaceChildren|appendChild|textContent|hidden|adminStatus|adminGate/);
  assert.match(main, /import \{ AdminAuthGate \} from "\.\/auth-gate\.js"/);
  assert.match(main, /const authGateMount = document\.getElementById\("adminAuthGateReactApp"\)/);
  assert.match(main, /createRoot\(authGateMount\)\.render\(h\(AdminAuthGate\)\)/);
  assert.match(gate, /export function AdminAuthGate/);
  assert.match(gate, /data-react-admin-auth-gate/);
  assert.match(gate, /gvdg:admin-auth-gate/);
  assert.match(gate, /currentAdminAuthGateState/);
  assert.match(shellState, /let adminAuthGateState = DEFAULT_AUTH_GATE_STATE/);
  assert.match(shellState, /export function publishAdminAuthGateState\(state\)/);
  assert.match(shellState, /gvdg:admin-auth-gate/);
  assert.match(gate, /setState\(currentState\(\)\)/);
  assert.match(gate, /LockKeyhole/);
  assert.match(gate, /role: "status"/);
  assert.match(gate, /href: "gvdg-members\.html"/);
  assert.match(gate, /if \(state\.status === "panel"\) return null/);
  assert.doesNotMatch(gate, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️/);
});

test('admin pane visibility is controlled by React state and body attributes', () => {
  const html = adminPageAndControllerSource();
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const controller = readFileSync('src/admin-app/pane-visibility.js', 'utf8');
  const shellState = readFileSync('src/admin-app/admin-shell-state.js', 'utf8');
  const showPanel = html.match(/function showAdminPanel\(\) \{[\s\S]*?\n        \}/)?.[0];
  const showGate = html.match(/function showGate\(message, withMembersLink\) \{[\s\S]*?\n        \}/)?.[0];
  const adminSwitch = html.match(/function adminSwitch\(tab, detail = \{\}, options = \{\}\) \{[\s\S]*?\n        \}/)?.[0];

  assert.match(html, /data-admin-panel="hidden"/);
  assert.match(html, /data-admin-tab="today"/);
  assert.match(html, /id="adminPaneVisibilityReactApp"/);
  assert.match(html, /\.admin-panel \{ display: none;/);
  assert.match(html, /body\[data-admin-panel="visible"\] #adminPanel \{ display: block; \}/);
  assert.match(html, /body\[data-admin-tab="today"\] #apane-today/);
  assert.match(html, /body\[data-admin-tab="events"\] #apane-events/);
  assert.match(html, /body\[data-admin-tab="data-archive"\] #apane-data-archive \{ display: block; \}/);
  assert.doesNotMatch(html, /id="adminPanel" class="admin-panel" style=/);
  assert.doesNotMatch(html, /class="admin-pane active"/);
  assert.doesNotMatch(html, /\.admin-pane\.active/);
  assert.ok(showPanel);
  assert.doesNotMatch(showPanel, /adminPanel|style\.display|\$\('adminPanel'\)/);
  assert.ok(showGate);
  assert.doesNotMatch(showGate, /adminPanel|style\.display|\$\('adminPanel'\)/);
  assert.ok(adminSwitch);
  assert.match(adminSwitch, /publishRoute\(tab, detail, options\)/);
  assert.match(shellState, /export function publishAdminActiveTab\(tab, detail = \{\}\)/);
  assert.match(shellState, /gvdg:admin-active-tab/);
  assert.doesNotMatch(`${html}\n${controller}`, /__gvdgAdmin(AuthGateState|ActiveTab)/);
  assert.doesNotMatch(adminSwitch, /querySelectorAll|classList|admin-pane/);
  assert.match(main, /import \{ AdminPaneVisibility \} from "\.\/pane-visibility\.js"/);
  assert.match(main, /const paneVisibilityMount = document\.getElementById\("adminPaneVisibilityReactApp"\)/);
  assert.match(main, /createRoot\(paneVisibilityMount\)\.render\(h\(AdminPaneVisibility\)\)/);
  assert.match(controller, /export function AdminPaneVisibility/);
  assert.match(controller, /destination\("admin", tab\)/);
  assert.match(controller, /currentAdminAuthGateState/);
  assert.match(controller, /currentAdminActiveTab/);
  assert.match(controller, /gvdg:admin-auth-gate/);
  assert.match(controller, /gvdg:admin-active-tab/);
  assert.match(controller, /document\.body\.dataset\.adminPanel = panel/);
  assert.match(controller, /document\.body\.dataset\.adminTab = tab/);
  assert.doesNotMatch(controller, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|style\.display|☰|✕|🔒|🌙|☀️/);
});

test('admin navigation is rendered by React and drives pane switching through events', () => {
  const html = adminPageAndControllerSource();
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const nav = readFileSync('src/admin-app/navigation.js', 'utf8');
  const shellState = readFileSync('src/admin-app/admin-shell-state.js', 'utf8');
  const adminSwitch = html.match(/function adminSwitch\(tab, detail = \{\}, options = \{\}\) \{[\s\S]*?\n        \}/)?.[0];
  const initAdmin = html.match(/function initAdmin\(\) \{[\s\S]*?navigationFromUrl\(true\);[\s\S]*?adminLoadCourses\(\);\n            adminLoadLeagues\(\);\n        \}/)?.[0];

  assert.match(html, /id="adminNavigationReactApp"/);
  assert.doesNotMatch(html, /<nav class="admin-sidebar"|<div class="admin-mobile-nav" role="group"/);
  assert.doesNotMatch(html, /document\.querySelectorAll\('\.admin-tab'\)|document\.querySelectorAll\('\.admin-mnav'\)/);
  assert.ok(adminSwitch);
  assert.match(adminSwitch, /publishRoute\(tab, detail, options\)/);
  assert.match(shellState, /gvdg:admin-active-tab/);
  assert.doesNotMatch(adminSwitch, /querySelectorAll|classList|\.admin-pane|\.admin-tab|\.admin-mnav/);
  assert.ok(initAdmin);
  assert.match(initAdmin, /window\.addEventListener\('gvdg:admin-tab-request'/);
  assert.match(initAdmin, /adminSwitch\(tab, event\.detail \|\| \{\}\)\.catch/);
  assert.match(main, /import \{ AdminNavigation \} from "\.\/navigation\.js"/);
  assert.match(main, /const navigationMount = document\.getElementById\("adminNavigationReactApp"\)/);
  assert.match(main, /createRoot\(navigationMount\)\.render\(h\(AdminNavigation\)\)/);
  assert.match(nav, /ADMIN_DESTINATIONS, ADMIN_PRIMARY/);
  assert.match(nav, /function PrimaryNav/);
  assert.match(nav, /export function AdminNavigation/);
  assert.match(nav, /"admin-dock" : "admin-sidebar"/);

  assert.match(nav, /aria-current/);
  assert.match(nav, /gvdg:admin-tab-request/);
  assert.match(nav, /gvdg:admin-active-tab/);
  assert.match(nav, /currentAdminRoute/);
  assert.doesNotMatch(nav, /__gvdgAdminActiveTab/);
  assert.match(nav, /setRoute\(currentAdminRoute\(\)\)/);
  assert.match(nav, /group: active.group/);
  assert.doesNotMatch(nav, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|classList|textContent\s*=|☰|✕|🔒|🌙|☀️/);
});

test('admin message surface is rendered by React from adminMsg events', () => {
  const html = adminPageAndControllerSource();
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const message = readFileSync('src/admin-app/message.js', 'utf8');
  const shellState = readFileSync('src/admin-app/admin-shell-state.js', 'utf8');
  const adminMsg = html.match(/function adminMsg\(text, ok\) \{[\s\S]*?\n        \}/)?.[0];

  assert.match(html, /id="adminMessageReactApp"/);
  assert.doesNotMatch(html, /id="adminMsg"/);
  assert.match(html, /\.admin-msg\.err \{ color: var\(--over\); \}/);
  assert.match(html, /function setAdminMessageState\(state\) \{[\s\S]*publishAdminMessageState\(state\)/);
  assert.match(shellState, /export function publishAdminMessageState\(state\)/);
  assert.match(shellState, /gvdg:admin-message/);
  assert.doesNotMatch(`${html}\n${message}`, /__gvdgAdminMessageState/);
  assert.ok(adminMsg);
  assert.match(adminMsg, /const message = text \|\| ''/);
  assert.match(adminMsg, /setAdminMessageState\(\{ text: message, ok: message \? ok === true : null \}\)/);
  assert.doesNotMatch(adminMsg, /textContent|className|getElementById|\$\('adminMsg'\)/);
  assert.match(main, /import \{ AdminMessage \} from "\.\/message\.js"/);
  assert.match(main, /const messageMount = document\.getElementById\("adminMessageReactApp"\)/);
  assert.match(main, /createRoot\(messageMount\)\.render\(h\(AdminMessage\)\)/);
  assert.match(message, /export function AdminMessage/);
  assert.match(message, /data-react-admin-message/);
  assert.match(message, /gvdg:admin-message/);
  assert.match(message, /currentAdminMessageState/);
  assert.match(message, /setMessage\(normalizeMessage\(currentMessage\(\)\)\)/);
  assert.match(message, /role = hasText \? \(message\.ok \? "status" : "alert"\) : undefined/);
  assert.match(message, /className: `admin-msg\$\{statusClass\}`/);
  assert.doesNotMatch(message, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️/);
});

test('admin confirmations render through a shared React dialog service', () => {
  const html = adminHtmlSource();
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const dialogs = readFileSync('src/admin-app/admin-dialogs.js', 'utf8');
  const sources = [
    'src/admin-app/admin-controller.js',
    'src/admin-app/club-content-controller.js',
    'src/admin-app/club-content-lists.js',
    'src/admin-app/data-archive-destinations-list.js',
    'src/admin-app/events-list.js',
    'src/admin-app/layouts-sections.js',
    'src/admin-app/members-controller.js',
    'src/admin-app/members-list.js',
    'src/admin-app/orders-list.js',
    'src/admin-app/products-list.js',
    'src/admin-app/registration-actions.js',
    'src/admin-app/registration-controller.js',
    'src/admin-app/registration-roster-rows.js',
    'src/admin-app/registration-widgets.js',
    'src/admin-app/scoring-controller.js',
    'src/admin-app/shop-controller.js',
    'src/admin-app/tee-sign-review.js',
  ].map((path) => readFileSync(path, 'utf8')).join('\n');

  assert.match(html, /id="adminDialogsReactApp"/);
  assert.match(html, /\.admin-dialog-overlay/);
  assert.match(main, /import \{ AdminDialogs \} from "\.\/admin-dialogs\.js"/);
  assert.match(main, /const dialogsMount = document\.getElementById\("adminDialogsReactApp"\)/);
  assert.match(main, /createRoot\(dialogsMount\)\.render\(h\(AdminDialogs\)\)/);
  assert.match(dialogs, /export function adminConfirm\(options\)/);
  assert.match(dialogs, /export function AdminDialogs\(\)/);
  assert.match(dialogs, /useAccessibleDialog/);
  assert.match(dialogs, /createPortal/);
  assert.match(dialogs, /role: "dialog"/);
  assert.match(dialogs, /aria-modal/);
  assert.match(dialogs, /subscribers/);
  assert.match(dialogs, /queue/);
  assert.match(dialogs, /onClose: \(\) => settle\(dialog && dialog.acknowledge \? true : false\)/);
  assert.match(dialogs, /onClick: \(\) => settle\(false\)/);
  assert.match(sources, /adminConfirm\(\{/);
  assert.doesNotMatch(sources, /\b(?:window\.)?confirm\(/);
  assert.doesNotMatch(dialogs, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️/);
});

test('admin events list is rendered by React from direct loader events', () => {
  const html = adminPageAndControllerSource();
  const clubContentController = readFileSync('src/admin-app/club-content-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const eventsList = readFileSync('src/admin-app/events-list.js', 'utf8');
  const importCandidates = readFileSync('src/admin-app/import-candidates-list.js', 'utf8');
  const adminLoadEvents = clubContentController.match(/async function adminLoadEvents\(\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminEventsListReactApp"/);
  assert.match(html, /import \{ installClubContentController \} from "\.\/club-content-controller\.js"/);
  assert.match(html, /installClubContentController\(/);
  assert.doesNotMatch(html, /id="adminEventsList"/);
  assert.doesNotMatch(`${html}\n${clubContentController}`, /function setAdminEventsListState|publishAdminState\('eventsList'/);
  assert.ok(adminLoadEvents);
  assert.match(adminLoadEvents, /gvdg:admin-events-list', \{ detail: \{ status: 'loading', events: \[\] \} \}/);
  assert.match(adminLoadEvents, /gvdg:admin-events-list', \{ detail: \{ status, events \} \}/);
  assert.doesNotMatch(adminLoadEvents, /adminEventsList|textContent|appendChild|document\.createElement|elx\('div', 'admin-evrow'\)|addEventListener/);
  assert.match(clubContentController, /gvdg:admin-event-edit-request/);
  assert.match(clubContentController, /aeEditEvent\(ev\)/);
  assert.match(clubContentController, /gvdg:admin-event-status-request/);
  assert.match(clubContentController, /adminApi\('\/admin\/events\/' \+ ev\.id, \{ method: 'PATCH', body: \{ status \} \}\)/);
  assert.match(clubContentController, /gvdg:admin-event-delete-request/);
  assert.match(clubContentController, /adminApi\('\/admin\/events\/' \+ ev\.id, \{ method: 'DELETE' \}\)/);
  assert.match(clubContentController, /adminLoadEvents\(\)/);
  assert.match(main, /import \{ AdminEventsList \} from "\.\/events-list\.js"/);
  assert.match(main, /import \{ AdminImportCandidatesList \} from "\.\/import-candidates-list\.js"/);
  assert.match(main, /const eventsListMount = document\.getElementById\("adminEventsListReactApp"\)/);
  assert.match(main, /createRoot\(eventsListMount\)\.render\(h\(AdminEventsList\)\)/);
  assert.match(main, /const importCandidatesMount = document\.getElementById\("adminImportCandidatesReactApp"\)/);
  assert.match(main, /createRoot\(importCandidatesMount\)\.render\(h\(AdminImportCandidatesList\)\)/);
  assert.match(eventsList, /export function AdminEventsList/);
  assert.match(eventsList, /data-react-admin-events-list/);
  assert.match(eventsList, /gvdg:admin-events-list/);
  assert.match(eventsList, /gvdg:admin-event-edit-request/);
  assert.match(eventsList, /gvdg:admin-event-status-request/);
  assert.match(eventsList, /gvdg:admin-event-delete-request/);
  assert.doesNotMatch(eventsList, /currentAdminState\("eventsList"|admin-state-store|currentState\(\)/);
  assert.match(eventsList, /EVENT_STATUSES = \["scheduled", "live", "final", "cancelled"\]/);
  assert.match(eventsList, /MANUAL_STATUSES = \["scheduled", "final", "cancelled"\]/);
  assert.match(eventsList, /function statusOptions\(current\)/);
  assert.match(eventsList, /disabled: true, hidden: true/);
  assert.match(eventsList, /className: "admin-evrow admin-event-card"/);
  assert.match(eventsList, /className: `admin-badge \$\{event\.status\}`/);
  assert.match(eventsList, /role: "status"/);
  assert.doesNotMatch(eventsList, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️/);
  assert.match(importCandidates, /export function AdminImportCandidatesList/);
  assert.match(importCandidates, /gvdg:admin-import-candidates/);
  assert.match(importCandidates, /data-react-admin-import-candidates/);
});

test('admin courses list and event form course options share React state', () => {
  const html = adminPageAndControllerSource();
  const clubContentController = readFileSync('src/admin-app/club-content-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const coursesList = readFileSync('src/admin-app/courses-list.js', 'utf8');
  const adminLoadCourses = clubContentController.match(/async function adminLoadCourses\(\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminCoursesListReactApp"/);
  assert.doesNotMatch(html, /id="adminCoursesList"/);
  assert.match(clubContentController, /function setAdminCoursesListState\(state\) \{[\s\S]*new CustomEvent\('gvdg:admin-courses-list', \{ detail: state \}\)/);
  assert.doesNotMatch(`${html}\n${clubContentController}`, /publishAdminState\('coursesList'/);
  assert.ok(adminLoadCourses);
  assert.match(adminLoadCourses, /adminCoursesCache = courses/);
  assert.match(adminLoadCourses, /setAdminCoursesListState\(\{ status: 'ready', courses \}\)/);
  assert.doesNotMatch(adminLoadCourses, /aeCourse|alCourse|lsel|document\.createElement|appendChild|textContent|adminCoursesList|list\.textContent|list\.appendChild|elx\('div', 'admin-cand'/);
  assert.match(main, /import \{ AdminCoursesList \} from "\.\/courses-list\.js"/);
  assert.match(main, /const coursesListMount = document\.getElementById\("adminCoursesListReactApp"\)/);
  assert.match(main, /createRoot\(coursesListMount\)\.render\(h\(AdminCoursesList\)\)/);
  assert.match(coursesList, /export function AdminCoursesList/);
  assert.match(coursesList, /data-react-admin-courses-list/);
  assert.match(coursesList, /React\.useLayoutEffect/);
  assert.match(coursesList, /gvdg:admin-courses-list/);
  assert.doesNotMatch(coursesList, /currentAdminState\("coursesList"|admin-state-store|function currentState|setState\(normalizeState\(currentState\(\)\)\)/);
  assert.match(coursesList, /className: "admin-cand"/);
  assert.doesNotMatch(coursesList, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️/);
});

test('admin club content lists are rendered by React from direct loader events', () => {
  const html = adminPageAndControllerSource();
  const clubContentController = readFileSync('src/admin-app/club-content-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const lists = readFileSync('src/admin-app/club-content-lists.js', 'utf8');
  const adminLoadLeagues = clubContentController.match(/async function adminLoadLeagues\(\) \{[\s\S]*?\n  \}/)?.[0];
  const adminLoadFundraisers = clubContentController.match(/async function adminLoadFundraisers\(\) \{[\s\S]*?\n  \}/)?.[0];
  const adminLoadMeetings = clubContentController.match(/async function adminLoadMeetings\(\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminLeaguesListReactApp"/);
  assert.match(html, /id="adminFundraisersListReactApp"/);
  assert.match(html, /id="adminMeetingsListReactApp"/);
  assert.doesNotMatch(html, /id="adminLeaguesList"|id="adminFundraisersList"|id="adminMeetingsList"/);
  assert.doesNotMatch(`${html}\n${clubContentController}`, /function setAdmin(?:Leagues|Fundraisers|Meetings)ListState|publishAdminState\('(?:leaguesList|fundraisersList|meetingsList)'/);
  assert.ok(adminLoadLeagues);
  assert.match(adminLoadLeagues, /gvdg:admin-leagues-list', \{ detail: \{ leagues \} \}/);
  assert.doesNotMatch(adminLoadLeagues, /aeLeague|document\.createElement|appendChild|textContent|adminLeaguesList|list\.textContent|list\.appendChild|elx\('div', 'admin-evrow'\)|addEventListener/);
  assert.ok(adminLoadFundraisers);
  assert.match(adminLoadFundraisers, /gvdg:admin-fundraisers-list', \{ detail: \{ fundraisers: items \} \}/);
  assert.doesNotMatch(adminLoadFundraisers, /adminFundraisersList|textContent|appendChild|document\.createElement|elx\('div', 'admin-evrow'\)|addEventListener/);
  assert.ok(adminLoadMeetings);
  assert.match(adminLoadMeetings, /gvdg:admin-meetings-list', \{ detail: \{ meetings: items \} \}/);
  assert.doesNotMatch(adminLoadMeetings, /adminMeetingsList|textContent|appendChild|document\.createElement|elx\('div', 'admin-evrow'\)|addEventListener/);
  assert.match(clubContentController, /gvdg:admin-league-delete-request/);
  assert.match(clubContentController, /adminApi\('\/admin\/leagues\/' \+ league\.id, \{ method: 'DELETE' \}\)/);
  assert.match(clubContentController, /gvdg:admin-fundraiser-status-request/);
  assert.match(clubContentController, /adminApi\('\/admin\/fundraisers\/' \+ fundraiser\.id, \{ method: 'PATCH', body: \{ status \} \}\)/);
  assert.match(clubContentController, /gvdg:admin-fundraiser-delete-request/);
  assert.match(clubContentController, /adminApi\('\/admin\/fundraisers\/' \+ fundraiser\.id, \{ method: 'DELETE' \}\)/);
  assert.match(clubContentController, /gvdg:admin-meeting-delete-request/);
  assert.match(clubContentController, /adminApi\('\/admin\/meetings\/' \+ meeting\.id, \{ method: 'DELETE' \}\)/);
  assert.match(main, /import \{ AdminFundraisersList, AdminLeaguesList, AdminMeetingsList \} from "\.\/club-content-lists\.js"/);
  assert.match(main, /const leaguesListMount = document\.getElementById\("adminLeaguesListReactApp"\)/);
  assert.match(main, /createRoot\(leaguesListMount\)\.render\(h\(AdminLeaguesList\)\)/);
  assert.match(main, /const fundraisersListMount = document\.getElementById\("adminFundraisersListReactApp"\)/);
  assert.match(main, /createRoot\(fundraisersListMount\)\.render\(h\(AdminFundraisersList\)\)/);
  assert.match(main, /const meetingsListMount = document\.getElementById\("adminMeetingsListReactApp"\)/);
  assert.match(main, /createRoot\(meetingsListMount\)\.render\(h\(AdminMeetingsList\)\)/);
  assert.match(lists, /export function AdminLeaguesList/);
  assert.match(lists, /export function AdminFundraisersList/);
  assert.match(lists, /export function AdminMeetingsList/);
  assert.match(lists, /gvdg:admin-leagues-list/);
  assert.match(lists, /gvdg:admin-fundraisers-list/);
  assert.match(lists, /gvdg:admin-meetings-list/);
  assert.match(lists, /gvdg:admin-league-delete-request/);
  assert.match(lists, /gvdg:admin-fundraiser-status-request/);
  assert.match(lists, /gvdg:admin-fundraiser-delete-request/);
  assert.match(lists, /gvdg:admin-meeting-delete-request/);
  assert.doesNotMatch(lists, /currentAdminState|admin-state-store|stateFrom\(/);
  assert.match(lists, /data-react-admin-club-list/);
  assert.match(lists, /className: "admin-evrow"/);
  assert.match(lists, /className: "ev-name"/);
  assert.match(lists, /role: "status"/);
  assert.doesNotMatch(lists, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️/);
});

test('admin members list is rendered by React from direct loader events', () => {
  const html = adminPageAndControllerSource();
  const membersController = readFileSync('src/admin-app/members-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const memberForm = readFileSync('src/admin-app/member-form.js', 'utf8');
  const membersList = readFileSync('src/admin-app/members-list.js', 'utf8');
  const adminLoadMembers = membersController.match(/async function adminLoadMembers\(\) \{[\s\S]*?\n  \}/)?.[0];
  const adminCreateMember = membersController.match(/async function adminCreateMemberFromReact\(detail\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminMemberFormReactApp"/);
  assert.match(html, /id="adminMemberApplicationsReactApp"/);
  assert.match(html, /id="adminMembersListReactApp"/);
  assert.match(html, /import \{ installMembersController \} from "\.\/members-controller\.js"/);
  assert.match(html, /installMembersController\([\s\S]*getCurrentMemberId: \(\) => ME_ID/);
  assert.doesNotMatch(html, /id="adminMemberForm"|id="amName"|id="amPdga"|id="amUdisc"|id="amAdmin"/);
  assert.doesNotMatch(html, /id="adminMembersList"/);
  assert.doesNotMatch(`${html}\n${membersController}`, /async function adminAddMember\(e\)/);
  assert.match(html, /\.admin-member-form-admin-toggle \{/);
  assert.doesNotMatch(`${html}\n${membersController}`, /function setAdminMembersListState|publishAdminState\('membersList'/);
  assert.ok(adminLoadMembers);
  assert.match(adminLoadMembers, /const currentMemberId = getCurrentMemberId \? getCurrentMemberId\(\) : null;/);
  assert.match(adminLoadMembers, /gvdg:admin-members-list', \{ detail: \{ status: 'loading', members: \[\], currentMemberId \} \}/);
  assert.match(adminLoadMembers, /gvdg:admin-members-list', \{ detail: \{ status: 'ready', members, currentMemberId \} \}/);
  assert.doesNotMatch(adminLoadMembers, /adminMembersList|list\.textContent|list\.appendChild|elx\('div', 'admin-evrow'\)|addEventListener|document\.createElement/);
  assert.ok(adminCreateMember);
  assert.match(adminCreateMember, /adminApi\('\/admin\/members', \{ method: 'POST', body \}\)/);
  assert.match(adminCreateMember, /gvdg:admin-member-create-result/);
  assert.match(adminCreateMember, /showTempPin\(j\.member, j\.tempPin\)/);
  assert.match(adminCreateMember, /adminLoadMembers\(\)/);
  assert.doesNotMatch(adminCreateMember, /amName|amPdga|amUdisc|amAdmin|\$\('adminMemberForm'\)\.reset/);
  assert.match(membersController, /gvdg:admin-member-create-request/);
  assert.doesNotMatch(`${html}\n${membersController}`, /\$\('adminMemberForm'\)\.addEventListener/);
  assert.match(membersController, /gvdg:admin-member-reset-pin-request/);
  assert.match(membersController, /adminApi\('\/admin\/members\/reset-pin', \{ method: 'POST', body: \{ identifier, memberId \} \}\)/);
  assert.match(membersController, /gvdg:admin-member-edit-request/);
  assert.match(membersController, /showTempPin\(j\.member, j\.tempPin\)/);
  assert.match(membersController, /gvdg:admin-member-role-request/);
  assert.match(membersController, /adminApi\('\/admin\/members\/set-role', \{ method: 'POST', body: \{ memberId: member\.memberId, isAdmin: promoting \} \}\)/);
  assert.match(main, /import \{ AdminMemberForm \} from "\.\/member-form\.js"/);
  assert.match(main, /import \{ AdminMembersList, AdminMemberTempPin, AdminMembershipApplications \} from "\.\/members-list\.js"/);
  assert.match(main, /const memberFormMount = document\.getElementById\("adminMemberFormReactApp"\)/);
  assert.match(main, /createRoot\(memberFormMount\)\.render\(h\(AdminMemberForm\)\)/);
  assert.match(main, /const membersListMount = document\.getElementById\("adminMembersListReactApp"\)/);
  assert.match(main, /createRoot\(membersListMount\)\.render\(h\(AdminMembersList\)\)/);
  assert.match(main, /const memberTempPinMount = document\.getElementById\("adminMemberTempPinReactApp"\)/);
  assert.match(main, /createRoot\(memberTempPinMount\)\.render\(h\(AdminMemberTempPin\)\)/);
  assert.match(main, /createRoot\(membershipApplicationsMount\)\.render\(h\(AdminMembershipApplications\)\)/);
  assert.match(membersList, /export function AdminMembershipApplications/);
  assert.match(membersList, /gvdg:admin-membership-applications/);
  assert.match(membersController, /gvdg:admin-membership-approve-request/);
  assert.match(membersController, /adminApi\('\/admin\/members\/applications\/' \+ encodeURIComponent\(id\) \+ '\/approve'/);
  assert.match(memberForm, /export function AdminMemberForm/);
  assert.match(memberForm, /data-react-admin-member-form/);
  assert.match(memberForm, /gvdg:admin-member-create-request/);
  assert.match(memberForm, /gvdg:admin-member-create-result/);
  assert.match(memberForm, /id: "amName"/);
  assert.match(memberForm, /id: "amPdga"/);
  assert.match(memberForm, /id: "amUdisc"/);
  assert.match(memberForm, /id: "amAdmin"/);
  assert.match(memberForm, /className: "admin-member-form-admin-toggle"/);
  assert.match(memberForm, /busy \? "Creating…" : "Create & issue temp PIN"/);
  assert.doesNotMatch(memberForm, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱|—/);
  assert.match(membersList, /export function AdminMembersList/);
  assert.match(membersList, /gvdg:admin-members-list/);
  assert.match(membersList, /gvdg:admin-member-reset-pin-request/);
  assert.match(membersList, /gvdg:admin-member-tier-request/);
  assert.doesNotMatch(membersList, /currentAdminState\("membersList"|function currentState\(\)/);
  assert.match(membersList, /data-react-admin-members-list/);
  assert.match(membersList, /className: "admin-evrow"/);
  assert.match(membersList, /className: "ev-name"/);
  assert.match(membersList, /role: "status"/);
  assert.doesNotMatch(membersList, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱/);
});

test('admin wallet recent list is fetched by React after admin auth and wallet tab activation', () => {
  const html = adminPageAndControllerSource();
  const shopController = readFileSync('src/admin-app/shop-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const adminApi = readFileSync('src/admin-app/admin-api.js', 'utf8');
  const walletForm = readFileSync('src/admin-app/wallet-form.js', 'utf8');
  const walletRecent = readFileSync('src/admin-app/wallet-recent-list.js', 'utf8');
  const adminPostWalletAdjustment = shopController.match(/async function adminPostWalletAdjustmentFromReact\(detail\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminWalletFormReactApp"/);
  assert.match(html, /id="adminWalletRecentReactApp"/);
  assert.doesNotMatch(html, /id="adminWalletForm"|id="waMemberId"|id="waAmount"|id="waNote"/);
  assert.doesNotMatch(html, /id="adminWalletRecent"/);
  assert.doesNotMatch(`${html}\n${shopController}`, /function walletRow\(tx\)|async function adminPostWalletAdjustment\(e\)/);
  assert.match(html, /\.admin-wallet-form-wide \{/);
  assert.doesNotMatch(`${html}\n${shopController}`, /function setAdminWalletRecentState|async function adminLoadWalletRecent|gvdg:admin-wallet-recent/);
  assert.ok(adminPostWalletAdjustment);
  assert.match(adminPostWalletAdjustment, /adminApi\('\/admin\/wallets\/credit', \{ method: 'POST', body \}\)/);
  assert.match(adminPostWalletAdjustment, /gvdg:admin-wallet-adjustment-result/);
  assert.doesNotMatch(adminPostWalletAdjustment, /adminLoadWalletRecent\(\)/);
  assert.match(shopController, /gvdg:admin-wallet-adjustment-request/);
  assert.doesNotMatch(`${html}\n${shopController}`, /if \(tab === 'wallets'\) adminLoadWalletRecent\(\)/);
  assert.doesNotMatch(`${html}\n${shopController}`, /\$\('adminWalletForm'\)\.addEventListener/);
  assert.match(adminApi, /export async function adminJson\(path, options\)/);
  assert.match(adminApi, /resolveApiBase\(\{ datasetKeys: \["authBase"\] \}\)/);
  assert.match(adminApi, /headers\.Authorization = `Bearer \$\{token\}`/);
  assert.match(main, /import \{ AdminWalletAdjustmentForm \} from "\.\/wallet-form\.js"/);
  assert.match(main, /import \{ AdminWalletRecentList \} from "\.\/wallet-recent-list\.js"/);
  assert.match(main, /const walletFormMount = document\.getElementById\("adminWalletFormReactApp"\)/);
  assert.match(main, /createRoot\(walletFormMount\)\.render\(h\(AdminWalletAdjustmentForm\)\)/);
  assert.match(main, /const walletRecentMount = document\.getElementById\("adminWalletRecentReactApp"\)/);
  assert.match(main, /createRoot\(walletRecentMount\)\.render\(h\(AdminWalletRecentList\)\)/);
  assert.match(walletForm, /export function AdminWalletAdjustmentForm/);
  assert.match(walletForm, /data-react-admin-wallet-form/);
  assert.match(walletForm, /gvdg:admin-wallet-adjustment-request/);
  assert.match(walletForm, /gvdg:admin-wallet-adjustment-result/);
  assert.match(walletForm, /id: "waMemberId"/);
  assert.match(walletForm, /id: "waAmount"/);
  assert.match(walletForm, /id: "waNote"/);
  assert.match(walletForm, /className: "admin-wallet-form-wide"/);
  assert.match(walletForm, /busy \? "Posting…" : "Post wallet adjustment"/);
  assert.doesNotMatch(walletForm, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱|—/);
  assert.match(walletRecent, /export function AdminWalletRecentList/);
  assert.match(walletRecent, /import \{ adminJson \} from "\.\/admin-api\.js"/);
  assert.match(walletRecent, /currentAdminAuthGateState\(\)\.status === "panel"/);
  assert.match(walletRecent, /activeTab === "wallets"/);
  assert.match(walletRecent, /adminJson\("\/admin\/wallets\/recent"/);
  assert.match(walletRecent, /gvdg:admin-wallet-adjustment-result/);
  assert.match(walletRecent, /state\.status === "idle" \|\| state\.status === "loading"/);
  assert.doesNotMatch(walletRecent, /currentAdminState\("walletRecent"|gvdg:admin-wallet-recent/);
  assert.match(walletRecent, /data-react-admin-wallet-recent/);
  assert.match(walletRecent, /className: "wallet-ledger"/);
  assert.match(walletRecent, /className: "wallet-row"/);
  assert.match(walletRecent, /className: "shop-admin-meta wallet-row-full"/);
  // Each entry opens that member's wallet history (owner: "Let's extend the drill down to the ledger too").
  assert.match(walletRecent, /"aria-expanded": open \? "true" : "false"/);
  assert.match(walletRecent, /h\(WalletLedger, \{ member, names/);
  assert.match(walletRecent, /"credit"/);
  assert.match(walletRecent, /"debit"/);
  assert.match(walletRecent, /role: "status"/);
  assert.match(walletRecent, /role: "alert"/);
  assert.doesNotMatch(walletRecent, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱/);
});

test('admin registration CTP, credit, and ace pot widgets are rendered by React from direct loader events', () => {
  const html = adminPageAndControllerSource();
  const registrationController = readFileSync('src/admin-app/registration-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const panel = readFileSync('src/admin-app/registration-panel.js', 'utf8');
  const widgets = readFileSync('src/admin-app/registration-widgets.js', 'utf8');
  const rgLoadCtps = registrationController.match(/async function rgLoadCtps\(\) \{[\s\S]*?\n  \}/)?.[0];
  const rgLoadCredits = registrationController.match(/async function rgLoadCredits\(\) \{[\s\S]*?\n  \}/)?.[0];
  const rgLoadAcePot = registrationController.match(/async function rgLoadAcePot\(\) \{[\s\S]*?\n  \}/)?.[0];
  const rgAwardCtpCredit = registrationController.match(/async function rgAwardCtpCredit\(ctp, memberIdValue, winnerNameValue, amountValue(?:, opts = \{\})?\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminRegistrationReactApp"/);
  assert.match(html, /import \{ installRegistrationController \} from "\.\/registration-controller\.js"/);
  assert.match(html, /installRegistrationController\(/);
  assert.doesNotMatch(html, /id="adminRegistrationCtpsReactApp"/);
  assert.doesNotMatch(html, /id="adminRegistrationCreditsReactApp"/);
  assert.doesNotMatch(html, /id="adminRegistrationAcePotReactApp"/);
  assert.doesNotMatch(html, /id="rgCtpList"|id="rgCreditList"|id="rgAceInfo"/);
  assert.match(registrationController, /function setAdminRegistrationCtpsState\(state\) \{[\s\S]*new CustomEvent\('gvdg:admin-registration-ctps-list', \{ detail: state \}\)/);
  assert.match(registrationController, /function setAdminRegistrationCreditsState\(state\) \{[\s\S]*new CustomEvent\('gvdg:admin-registration-credits-list', \{ detail: state \}\)/);
  assert.match(registrationController, /function setAdminRegistrationAcePotState\(state\) \{[\s\S]*new CustomEvent\('gvdg:admin-registration-ace-pot', \{ detail: state \}\)/);
  assert.doesNotMatch(`${html}\n${registrationController}`, /publishAdminState\('registrationCtps'|publishAdminState\('registrationCredits'|publishAdminState\('registrationAcePot'/);
  assert.ok(rgLoadCtps);
  assert.match(rgLoadCtps, /setAdminRegistrationCtpsState\(\{ status: 'loading', ctps: \[\] \}\)/);
  assert.match(rgLoadCtps, /setAdminRegistrationCtpsState\(\{ status: 'error', ctps: \[\] \}\)/);
  assert.match(rgLoadCtps, /setAdminRegistrationCtpsState\(\{ status: 'ready', ctps \}\)/);
  assert.doesNotMatch(rgLoadCtps, /rgCtpList|replaceChildren|appendChild|document\.createElement|elx\('div', 'admin-evrow'\)|addEventListener|textContent/);
  assert.ok(rgLoadCredits);
  assert.match(rgLoadCredits, /setAdminRegistrationCreditsState\(\{ status: 'loading', payouts: \[\] \}\)/);
  assert.match(rgLoadCredits, /setAdminRegistrationCreditsState\(\{ status: 'error', payouts: \[\] \}\)/);
  assert.match(rgLoadCredits, /setAdminRegistrationCreditsState\(\{ status: 'ready', payouts \}\)/);
  assert.doesNotMatch(rgLoadCredits, /rgCreditList|replaceChildren|appendChild|walletRow|document\.createElement|querySelector|classList|textContent\s*=/);
  assert.ok(rgLoadAcePot);
  assert.match(rgLoadAcePot, /setAdminRegistrationAcePotState\(\{ status: 'loading', acePot: null \}\)/);
  assert.match(rgLoadAcePot, /setAdminRegistrationAcePotState\(\{ status: 'error', acePot: null \}\)/);
  assert.match(rgLoadAcePot, /setAdminRegistrationAcePotState\(\{ status: 'ready', acePot: pot \}\)/);
  assert.doesNotMatch(rgLoadAcePot, /rgAceInfo|textContent|appendChild|document\.createElement/);
  assert.ok(rgAwardCtpCredit);
  assert.match(rgAwardCtpCredit, /String\(memberIdValue \|\| ''\)\.trim\(\)/);
  assert.match(rgAwardCtpCredit, /String\(winnerNameValue \|\| ''\)\.trim\(\)/);
  assert.match(rgAwardCtpCredit, /dollarsToCents\(amountValue\)/);
  assert.doesNotMatch(rgAwardCtpCredit, /memberInput|nameInput|amountInput|\.value/);
  assert.match(registrationController, /gvdg:admin-registration-ctp-winner-request/);
  assert.match(registrationController, /adminApi\('\/admin\/events\/' \+ rgEventId \+ '\/ctps\/' \+ ctp\.id, \{ method: 'PATCH', body: \{ winner_name: winnerName \|\| null, winner_member_id: winnerMemberId \|\| null \} \}\)/);
  assert.match(registrationController, /gvdg:admin-registration-ctp-credit-request/);
  assert.match(registrationController, /rgAwardCtpCredit\(ctp, detail\.winnerMemberId, detail\.winnerName, detail\.amountValue(?:, \{ idempotencyKey: detail\.idempotencyKey, requestId: detail\.requestId \})?\)/);
  assert.match(registrationController, /gvdg:admin-registration-ctp-delete-request/);
  assert.match(registrationController, /adminApi\('\/admin\/events\/' \+ rgEventId \+ '\/ctps\/' \+ ctp\.id, \{ method: 'DELETE' \}\)/);
  assert.match(main, /import \{ AdminRegistrationPanel \} from "\.\/registration-panel\.js"/);
  assert.match(main, /const registrationMount = document\.getElementById\("adminRegistrationReactApp"\)/);
  assert.match(main, /createRoot\(registrationMount\)\.render\(h\(AdminRegistrationPanel\)\)/);
  assert.match(panel, /import \{ AdminRegistrationAcePot, AdminRegistrationCreditsList, AdminRegistrationCtpsList \} from "\.\/registration-widgets\.js"/);
  assert.match(panel, /h\(AdminRegistrationCtpsList/);
  assert.match(panel, /h\(AdminRegistrationCreditsList/);
  assert.match(panel, /h\(AdminRegistrationAcePot/);
  assert.match(widgets, /export function AdminRegistrationCtpsList/);
  assert.match(widgets, /export function AdminRegistrationCreditsList/);
  assert.match(widgets, /export function AdminRegistrationAcePot/);
  assert.match(widgets, /gvdg:admin-registration-ctps-list/);
  assert.match(widgets, /gvdg:admin-registration-credits-list/);
  assert.match(widgets, /gvdg:admin-registration-ace-pot/);
  assert.match(widgets, /gvdg:admin-registration-ctp-winner-request/);
  assert.match(widgets, /gvdg:admin-registration-ctp-credit-request/);
  assert.match(widgets, /gvdg:admin-registration-ctp-delete-request/);
  assert.doesNotMatch(widgets, /currentAdminState\("registrationCtps"|currentAdminState\("registrationCredits"|currentAdminState\("registrationAcePot"|admin-state-store|function current(?:Ctps|Credits|AcePot)State/);
  assert.match(widgets, /data-react-admin-registration-ctps/);
  assert.match(widgets, /data-react-admin-registration-credits/);
  assert.match(widgets, /data-react-admin-registration-ace-pot/);
  assert.match(widgets, /className: "admin-evrow"/);
  assert.match(widgets, /className: "wallet-ledger"/);
  assert.match(widgets, /role: "status"/);
  assert.match(widgets, /role: "alert"/);
  assert.doesNotMatch(widgets, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🌙|☀️|🏆|⚠|⏱/);
});

test('admin product inventory list is rendered by React from direct loader events', () => {
  const html = adminPageAndControllerSource();
  const shopController = readFileSync('src/admin-app/shop-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const productForm = readFileSync('src/admin-app/product-form.js', 'utf8');
  const productsList = readFileSync('src/admin-app/products-list.js', 'utf8');
  const shopControls = readFileSync('src/admin-app/shop-controls.js', 'utf8');
  const adminLoadProducts = shopController.match(/async function adminLoadProducts\(detail\) \{[\s\S]*?\n  \}/)?.[0];
  const adminCreateProduct = shopController.match(/async function adminCreateProductFromReact\(detail\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminProductFormReactApp"/);
  assert.match(html, /id="adminProductInventoryControlsReactApp"/);
  assert.match(html, /id="adminProductsListReactApp"/);
  assert.doesNotMatch(html, /id="adminProductForm"/);
  assert.doesNotMatch(html, /id="adminProductsList"/);
  assert.doesNotMatch(`${html}\n${shopController}`, /id="psImagePreview"|id="psInvSort"|id="psInvStatus"|function adminAddProduct|function onProductImageFile|function resizeImageToDataUrl|productImageDataUrl|adminProductImagePreviewReactApp|gvdg:admin-product-image-preview/);
  assert.match(html, /\.shop-admin-thumb\.fallback/);
  assert.match(shopController, /function setAdminProductsListState\(state\) \{[\s\S]*new CustomEvent\('gvdg:admin-products-list', \{ detail: state \}\)/);
  assert.doesNotMatch(`${html}\n${shopController}`, /publishAdminState\('productsList'/);
  assert.ok(adminLoadProducts);
  assert.match(adminLoadProducts, /adminProductInventoryControlsState\(detail\)/);
  assert.match(adminLoadProducts, /setAdminProductsListState\(\{ status: 'loading', products: \[\], inventoryStatus:/);
  assert.match(adminLoadProducts, /setAdminProductsListState\(\{ status: 'ready', products, inventoryStatus: status, lowStock, sort \}\)/);
  assert.match(adminLoadProducts, /adminApi\('\/admin\/shop\/products\?' \+ params\.toString\(\)\)/);
  assert.doesNotMatch(adminLoadProducts, /\$\('psInvSort'\)|\$\('psInvStatus'\)|adminProductsList|replaceChildren|appendChild|productThumb|shop-admin-row|document\.createElement|querySelector|classList|textContent\s*=/);
  assert.doesNotMatch(`${html}\n${shopController}`, /function productThumb|function productIsActive/);
  assert.ok(adminCreateProduct);
  assert.match(adminCreateProduct, /adminApi\('\/admin\/shop\/products', \{ method: 'POST', body \}\)/);
  assert.match(adminCreateProduct, /gvdg:admin-product-create-result/);
  assert.match(adminCreateProduct, /adminLoadProducts\(\)/);
  assert.match(shopController, /gvdg:admin-product-create-request/);
  assert.match(shopController, /gvdg:admin-product-photo-ready/);
  assert.match(shopController, /gvdg:admin-product-photo-error/);
  assert.match(shopController, /gvdg:admin-product-inventory-controls-request/);
  assert.match(shopController, /adminLoadProducts\(event\.detail \|\| \{\}\)/);
  assert.doesNotMatch(`${html}\n${shopController}`, /\$\('adminProductForm'\)\.addEventListener|\$\('psImageFile'\)\.addEventListener|\$\('psImage'\)\.addEventListener|\$\('psInvSort'\)\.addEventListener|\$\('psInvStatus'\)\.addEventListener/);
  assert.match(shopController, /gvdg:admin-product-save-request/);
  assert.match(shopController, /adminApi\('\/admin\/shop\/products\/' \+ product\.id, \{ method: 'PATCH', body: \{ price_cents: dollarsToCents\(detail\.priceValue\), stock_qty: Number\.isFinite\(parsedStock\) \? parsedStock : 0, active: detail\.active === true \} \}\)/);
  assert.match(shopController, /gvdg:admin-product-delete-request/);
  assert.match(shopController, /adminApi\('\/admin\/shop\/products\/' \+ product\.id, \{ method: 'DELETE' \}\)/);
  assert.match(main, /import \{ AdminProductForm \} from "\.\/product-form\.js"/);
  assert.match(main, /import \{ AdminProductsList \} from "\.\/products-list\.js"/);
  assert.match(main, /import \{ AdminOrderControls, AdminProductInventoryControls \} from "\.\/shop-controls\.js"/);
  assert.match(main, /const productsListMount = document\.getElementById\("adminProductsListReactApp"\)/);
  assert.match(main, /createRoot\(productsListMount\)\.render\(h\(AdminProductsList\)\)/);
  assert.match(main, /const productFormMount = document\.getElementById\("adminProductFormReactApp"\)/);
  assert.match(main, /createRoot\(productFormMount\)\.render\(h\(AdminProductForm\)\)/);
  assert.match(main, /const productInventoryControlsMount = document\.getElementById\("adminProductInventoryControlsReactApp"\)/);
  assert.match(main, /createRoot\(productInventoryControlsMount\)\.render\(h\(AdminProductInventoryControls\)\)/);
  assert.match(productForm, /export function AdminProductForm/);
  assert.match(productForm, /data-react-admin-product-form/);
  assert.match(productForm, /gvdg:admin-product-create-request/);
  assert.match(productForm, /gvdg:admin-product-create-result/);
  assert.match(productForm, /gvdg:admin-product-photo-ready/);
  assert.match(productForm, /gvdg:admin-product-photo-error/);
  assert.match(productForm, /data-react-admin-product-image-preview/);
  assert.match(productForm, /function resizeImageToDataUrl/);
  assert.match(productForm, /document\.createElement\("canvas"\)/);
  assert.match(productForm, /alt: "Selected product preview"/);
  assert.match(productForm, /className: "admin-product-image-preview"/);
  assert.match(productForm, /className: "admin-product-form-wide"/);
  assert.doesNotMatch(productForm, /innerHTML|insertAdjacentHTML|replaceChildren|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱|—/);
  assert.match(productsList, /export function AdminProductsList/);
  assert.doesNotMatch(productsList, /AdminProductImagePreview|gvdg:admin-product-image-preview|__gvdgAdminProductImagePreviewState/);
  assert.match(productsList, /gvdg:admin-products-list/);
  assert.match(productsList, /gvdg:admin-product-save-request/);
  assert.match(productsList, /gvdg:admin-product-delete-request/);
  assert.doesNotMatch(productsList, /currentAdminState\("productsList"|admin-state-store|function currentState/);
  assert.match(productsList, /data-react-admin-products-list/);
  assert.match(productsList, /className: "shop-admin-list shop-counter"/);
  assert.match(productsList, /className: open \? "shop-tile on" : "shop-tile"/);
  assert.match(productsList, /className: "shop-admin-thumb"/);
  assert.match(productsList, /className: "shop-admin-thumb fallback"/);
  assert.match(productsList, /className: "shop-admin-controls"/);
  assert.match(productsList, /role: "status"/);
  assert.doesNotMatch(productsList, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱/);
  assert.match(shopControls, /export function AdminProductInventoryControls/);
  assert.match(shopControls, /gvdg:admin-product-inventory-controls-request/);
  assert.match(shopControls, /let productControlsStateSnapshot = \{\}/);
  assert.doesNotMatch(shopControls, /window\.__gvdgAdminProductInventoryControlsState/);
  assert.match(shopController, /let adminProductInventoryControlsSnapshot = \{\}/);
  assert.doesNotMatch(`${html}\n${shopController}`, /window\.__gvdgAdminProductInventoryControlsState/);
  assert.match(shopControls, /data-react-admin-product-inventory-controls/);
});

test('admin orders list is rendered by React from direct loader events', () => {
  const html = adminPageAndControllerSource();
  const shopController = readFileSync('src/admin-app/shop-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const ordersList = readFileSync('src/admin-app/orders-list.js', 'utf8');
  const shopControls = readFileSync('src/admin-app/shop-controls.js', 'utf8');
  const adminLoadOrders = shopController.match(/async function adminLoadOrders\(detail\) \{[\s\S]*?\n  \}/)?.[0];
  const saveOrder = shopController.match(/async function saveOrder\(id, body\) \{[\s\S]*?\n  \}/)?.[0];
  const cancelOrder = shopController.match(/async function cancelOrder\(id, status\) \{[\s\S]*?\n  \}/)?.[0];
  const deleteOrder = shopController.match(/async function deleteOrder\(id\) \{[\s\S]*?\n  \}/)?.[0];

  assert.match(html, /id="adminOrderControlsReactApp"/);
  assert.match(html, /id="adminOrdersListReactApp"/);
  assert.doesNotMatch(html, /id="adminOrdersList"/);
  assert.doesNotMatch(html, /id="ordStatusFilter"|id="ordRefresh"/);
  assert.doesNotMatch(`${html}\n${shopController}`, /function orderCard|const ORDER_STATUS_LABELS|const ORDER_UNFULFILLED/);
  assert.match(shopController, /function setAdminOrdersListState\(state\) \{[\s\S]*new CustomEvent\('gvdg:admin-orders-list', \{ detail: state \}\)/);
  assert.doesNotMatch(`${html}\n${shopController}`, /publishAdminState\('ordersList'/);
  assert.ok(adminLoadOrders);
  assert.match(adminLoadOrders, /adminOrderControlsState\(detail\)/);
  assert.match(adminLoadOrders, /setAdminOrdersListState\(\{ status: 'loading', orders: \[\], filterStatus: status \}\)/);
  assert.match(adminLoadOrders, /setAdminOrdersListState\(\{ status: 'error', orders: \[\], filterStatus: status \}\)/);
  assert.match(adminLoadOrders, /setAdminOrdersListState\(\{ status: 'ready', orders, filterStatus: status \}\)/);
  assert.match(adminLoadOrders, /adminApi\('\/admin\/orders' \+ \(status && status !== 'unfulfilled' \? '\?status=' \+ encodeURIComponent\(status\) : ''\)\)/);
  assert.match(adminLoadOrders, /setOrdersBadge\(unfulfilled\)/);
  assert.doesNotMatch(adminLoadOrders, /\$\('ordStatusFilter'\)|\$\('ordRefresh'\)|\$\('adminOrdersList'\)|replaceChildren|appendChild|orderCard|document\.createElement|querySelector|classList|textContent\s*=|addEventListener/);
  assert.ok(saveOrder);
  assert.match(saveOrder, /adminApi\('\/admin\/orders\/' \+ id, \{ method: 'PATCH', body \}\)/);
  assert.match(saveOrder, /adminLoadOrders\(\);[\s\S]*return true/);
  assert.match(saveOrder, /return false/);
  assert.ok(cancelOrder);
  assert.match(cancelOrder, /if \(status === 'cancelled'\) return false/);
  assert.match(cancelOrder, /return saveOrder\(id, \{ status: 'cancelled' \}\)/);
  assert.doesNotMatch(cancelOrder, /confirm/);
  assert.ok(deleteOrder);
  assert.match(deleteOrder, /adminApi\('\/admin\/orders\/' \+ id, \{ method: 'DELETE' \}\)/);
  assert.match(deleteOrder, /adminLoadOrders\(\);[\s\S]*return true/);
  assert.match(deleteOrder, /return false/);
  assert.doesNotMatch(deleteOrder, /confirm/);
  assert.match(shopController, /gvdg:admin-order-controls-request/);
  assert.match(shopController, /adminLoadOrders\(event\.detail \|\| \{\}\)/);
  assert.match(shopController, /gvdg:admin-order-save-request/);
  assert.match(shopController, /if \('trackingCarrier' in detail\) body\.tracking_carrier = String\(detail\.trackingCarrier \|\| ''\)\.trim\(\) \|\| null/);
  assert.match(shopController, /if \('trackingNumber' in detail\) body\.tracking_number = String\(detail\.trackingNumber \|\| ''\)\.trim\(\) \|\| null/);
  assert.match(shopController, /gvdg:admin-order-cancel-request/);
  assert.match(shopController, /cancelOrder\(order\.id, order\.status\)/);
  assert.match(shopController, /gvdg:admin-order-delete-request/);
  assert.match(shopController, /deleteOrder\(order\.id\)/);
  assert.match(shopController, /gvdg:admin-order-action-result/);
  assert.doesNotMatch(`${html}\n${shopController}`, /\$\('ordStatusFilter'\)\.addEventListener|\$\('ordRefresh'\)\.addEventListener/);
  assert.match(main, /import \{ AdminOrdersList \} from "\.\/orders-list\.js"/);
  assert.match(main, /import \{ AdminOrderControls, AdminProductInventoryControls \} from "\.\/shop-controls\.js"/);
  assert.match(main, /const orderControlsMount = document\.getElementById\("adminOrderControlsReactApp"\)/);
  assert.match(main, /createRoot\(orderControlsMount\)\.render\(h\(AdminOrderControls\)\)/);
  assert.match(main, /const ordersListMount = document\.getElementById\("adminOrdersListReactApp"\)/);
  assert.match(main, /createRoot\(ordersListMount\)\.render\(h\(AdminOrdersList\)\)/);
  assert.match(ordersList, /export function AdminOrdersList/);
  assert.match(ordersList, /gvdg:admin-orders-list/);
  assert.match(ordersList, /gvdg:admin-order-save-request/);
  assert.match(ordersList, /gvdg:admin-order-cancel-request/);
  assert.match(ordersList, /gvdg:admin-order-delete-request/);
  assert.match(ordersList, /gvdg:admin-order-action-result/);
  assert.doesNotMatch(ordersList, /currentAdminState\("ordersList"|admin-state-store|function currentState/);
  assert.match(ordersList, /data-react-admin-orders-list/);
  assert.match(ordersList, /className: "orders-list"/);
  assert.match(ordersList, /className: "order-head"/);
  assert.match(ordersList, /className: "order-items"/);
  assert.match(ordersList, /className: "order-controls"/);
  assert.match(ordersList, /className: "order-actions"/);
  assert.match(ordersList, /role: "status"/);
  assert.match(ordersList, /role: "alert"/);
  assert.doesNotMatch(ordersList, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱/);
  assert.match(shopControls, /export function AdminOrderControls/);
  assert.match(shopControls, /gvdg:admin-order-controls-request/);
  assert.match(shopControls, /let orderControlsStateSnapshot = \{\}/);
  assert.doesNotMatch(shopControls, /window\.__gvdgAdminOrderControlsState/);
  assert.match(shopController, /let adminOrderControlsSnapshot = \{\}/);
  assert.doesNotMatch(`${html}\n${shopController}`, /window\.__gvdgAdminOrderControlsState/);
  assert.match(shopControls, /data-react-admin-order-controls/);
});

test('admin data archive destination list is fetched by React after admin auth and data archive tab activation', () => {
  const html = adminPageAndControllerSource();
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const dataArchiveController = readFileSync('src/admin-app/data-archive-controller.js', 'utf8');
  const destinationForm = readFileSync('src/admin-app/data-archive-destination-form.js', 'utf8');
  const destinationsList = readFileSync('src/admin-app/data-archive-destinations-list.js', 'utf8');
  const destinationsStore = readFileSync('src/admin-app/data-archive-destinations-store.js', 'utf8');
  const adminSaveDataArchiveEndpoint = dataArchiveController.match(/export async function adminSaveDataArchiveEndpointFromReact\(detail, \{ adminApi, adminMsg \}\) \{[\s\S]*?export async function adminRunArchiveExport/)?.[0];
  const editDataArchiveDestination = dataArchiveController.match(/export function editDataArchiveDestination\(destination, \{ adminMsg \}\) \{[\s\S]*?\n\}/)?.[0];

  assert.match(html, /id="adminDataArchiveDestinationFormReactApp"/);
  assert.match(html, /id="adminDataArchiveDestinationsReactApp"/);
  assert.doesNotMatch(html, /id="dxEndpointForm"|id="dxEndpointId"|id="dxEndpointLabel"|id="dxEndpointUrl"|id="dxAuthHeader"|id="dxAuthPrefix"|id="dxAuthToken"|id="dxAuthTokenClear"|id="dxEndpointActive"|id="dxEndpointSave"|id="dxEndpointCancel"/);
  assert.doesNotMatch(html, /id="dxDestinationsList"/);
  assert.doesNotMatch(html, /function resetDataArchiveEndpointForm|async function adminSaveDataArchiveEndpoint\(e\)/);
  assert.doesNotMatch(html, /adminLoadDataArchiveDestinations|setAdminDataArchiveDestinationsState|gvdg:admin-data-archive-destinations-list|publishAdminState\('dataArchiveDestinations'/);
  assert.ok(editDataArchiveDestination);
  assert.match(editDataArchiveDestination, /setDataArchiveEndpointForm\(destination\)/);
  assert.match(dataArchiveController, /function setDataArchiveEndpointForm\(destination\) \{[\s\S]*gvdg:admin-data-archive-destination-form-edit/);
  assert.ok(adminSaveDataArchiveEndpoint);
  assert.match(adminSaveDataArchiveEndpoint, /adminApi\(path, \{ method, body \}\)/);
  assert.match(adminSaveDataArchiveEndpoint, /gvdg:admin-data-archive-destination-save-result/);
  assert.match(adminSaveDataArchiveEndpoint, /dispatchAdminEvent\('gvdg:admin-data-archive-destination-save-result', \{ ok: false, requestId, message \}\)/);
  assert.doesNotMatch(adminSaveDataArchiveEndpoint, /adminLoadDataArchiveDestinations\(\)/);
  assert.doesNotMatch(adminSaveDataArchiveEndpoint, /dxEndpointLabel|dxEndpointUrl|dxAuthHeader|dxAuthPrefix|dxAuthToken|dxAuthTokenClear|dxEndpointActive|\$\('dxEndpoint/);
  assert.doesNotMatch(html, /\$\('dxEndpointForm'\)\.addEventListener|\$\('dxEndpointCancel'\)\.addEventListener/);
  assert.match(html, /import \{ installDataArchiveController \} from "\.\/data-archive-controller\.js"/);
  assert.match(html, /installDataArchiveController\(adminControllerDeps\)/);
  assert.match(dataArchiveController, /gvdg:admin-data-archive-destination-edit-request/);
  assert.match(dataArchiveController, /editDataArchiveDestination\(destination, deps\)/);
  assert.match(dataArchiveController, /gvdg:admin-data-archive-destination-save-request/);
  assert.match(dataArchiveController, /adminSaveDataArchiveEndpointFromReact\(event\.detail \|\| \{\}, deps\)/);
  assert.match(dataArchiveController, /gvdg:admin-data-archive-destination-activate-request/);
  assert.match(dataArchiveController, /adminApi\('\/admin\/export\/endpoints\/' \+ destination\.id \+ '\/activate', \{ method: 'POST' \}\)/);
  assert.match(dataArchiveController, /gvdg:admin-data-archive-destination-activate-result/);
  assert.match(dataArchiveController, /gvdg:admin-data-archive-destination-delete-request/);
  assert.match(dataArchiveController, /adminApi\('\/admin\/export\/endpoints\/' \+ destination\.id, \{ method: 'DELETE' \}\)/);
  assert.match(dataArchiveController, /gvdg:admin-data-archive-destination-delete-result/);
  assert.match(main, /import \{ AdminDataArchiveDestinationForm \} from "\.\/data-archive-destination-form\.js"/);
  assert.match(main, /import \{ AdminDataArchiveDestinationsList, AdminDataArchiveExportResult \} from "\.\/data-archive-destinations-list\.js"/);
  assert.match(main, /const dataArchiveDestinationFormMount = document\.getElementById\("adminDataArchiveDestinationFormReactApp"\)/);
  assert.match(main, /createRoot\(dataArchiveDestinationFormMount\)\.render\(h\(AdminDataArchiveDestinationForm\)\)/);
  assert.match(main, /const dataArchiveDestinationsMount = document\.getElementById\("adminDataArchiveDestinationsReactApp"\)/);
  assert.match(main, /createRoot\(dataArchiveDestinationsMount\)\.render\(h\(AdminDataArchiveDestinationsList\)\)/);
  assert.match(destinationForm, /export function AdminDataArchiveDestinationForm/);
  assert.match(destinationForm, /formRef = React\.useRef\(null\)/);
  assert.match(destinationForm, /const \[notice, setNotice\] = React\.useState\(""\)/);
  assert.match(destinationForm, /data-react-admin-data-archive-destination-form/);
  assert.match(destinationForm, /gvdg:admin-data-archive-destination-form-edit/);
  assert.match(destinationForm, /gvdg:admin-data-archive-destination-save-request/);
  assert.match(destinationForm, /gvdg:admin-data-archive-destination-save-result/);
  assert.match(destinationForm, /scrollIntoView\(\{ block: "start" \}\)/);
  assert.match(destinationForm, /className: "admin-form admin-data-archive-destination-form"/);
  assert.match(destinationForm, /className: "al-note err"/);
  assert.match(destinationForm, /role: "alert"/);
  assert.match(destinationForm, /id: "dxEndpointLabel"/);
  assert.match(destinationForm, /id: "dxEndpointUrl"/);
  assert.match(destinationForm, /id: "dxAuthHeader"/);
  assert.match(destinationForm, /id: "dxAuthPrefix"/);
  assert.match(destinationForm, /id: "dxAuthToken"/);
  assert.match(destinationForm, /id: "dxAuthTokenClear"/);
  assert.match(destinationForm, /id: "dxEndpointActive"/);
  assert.match(destinationForm, /hasAuthToken === true \|\| destination\.has_auth_token === true/);
  assert.match(destinationForm, /form\.hasAuthToken \? "Leave blank to keep existing token" : "Add a token \(optional\)"/);
  assert.match(destinationForm, /busy \? "Saving…" : form\.id \? "Save destination" : "Add destination"/);
  assert.match(destinationForm, /className: "register-addon admin-data-archive-destination-toggle"/);
  assert.match(destinationForm, /className: "admin-form-actions"/);
  assert.match(html, /\.admin-data-archive-destination-form \{ scroll-margin-top: 5\.5rem; \}/);
  assert.match(html, /\.admin-form \.admin-data-archive-destination-toggle \{/);
  assert.doesNotMatch(destinationForm, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱|—/);
  assert.match(destinationsList, /export function AdminDataArchiveDestinationsList/);
  assert.match(destinationsList, /useDataArchiveDestinationsState/);
  assert.match(destinationsList, /gvdg:admin-data-archive-destination-edit-request/);
  assert.match(destinationsList, /gvdg:admin-data-archive-destination-activate-request/);
  assert.match(destinationsList, /gvdg:admin-data-archive-destination-delete-request/);
  assert.doesNotMatch(destinationsList, /currentAdminState\("dataArchiveDestinations"|gvdg:admin-data-archive-destinations-list/);
  assert.match(destinationsList, /data-react-admin-data-archive-destinations/);
  assert.match(destinationsList, /className: "admin-evrow"/);
  assert.match(destinationsList, /className: "ev-name"/);
  assert.match(destinationsList, /className: "shop-admin-controls"/);
  assert.match(destinationsList, /className: "admin-msg ok"/);
  assert.match(destinationsList, /role: "status"/);
  assert.match(destinationsList, /role: "alert"/);
  assert.doesNotMatch(destinationsList, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🔒|🌙|☀️|🏆|⚠|⏱/);
  assert.match(destinationsStore, /export function useDataArchiveDestinationsState/);
  assert.match(destinationsStore, /adminJson\("\/admin\/export\/endpoints"/);
  assert.match(destinationsStore, /gvdg:admin-auth-gate/);
  assert.match(destinationsStore, /gvdg:admin-active-tab/);
  assert.match(destinationsStore, /gvdg:admin-data-archive-destination-save-result/);
  assert.match(destinationsStore, /gvdg:admin-data-archive-destination-activate-result/);
  assert.match(destinationsStore, /gvdg:admin-data-archive-destination-delete-result/);
});
