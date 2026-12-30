import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const appPages = [
  'index.html',
  'events.html',
  'gvdg-members.html',
  'score.html',
  'pro-shop.html',
  'ryder-cup.html',
  'gvdg-blog.html',
  'admin.html',
];

function pngSize(path) {
  const buf = readFileSync(path);
  assert.equal(buf.toString('ascii', 1, 4), 'PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('manifest is installable and launches members', () => {
  const manifest = JSON.parse(readFileSync('site.webmanifest', 'utf8'));
  assert.equal(manifest.name, 'Greenville Disc Golf Club');
  assert.equal(manifest.short_name, 'GVDG Club');
  assert.equal(manifest.start_url, 'gvdg-members.html');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#1A1A2E');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.purpose.includes('any')));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose.includes('any')));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose.includes('maskable')));
  assert.deepEqual(manifest.shortcuts.map((shortcut) => shortcut.url), [
    'gvdg-members.html',
    'score.html',
    'events.html',
    'pro-shop.html',
  ]);
});

test('manifest icons have the declared square dimensions', () => {
  assert.deepEqual(pngSize('img/icons/app-icon-192.png'), { width: 192, height: 192 });
  assert.deepEqual(pngSize('img/icons/app-icon-512.png'), { width: 512, height: 512 });
  assert.deepEqual(pngSize('img/icons/maskable-icon-512.png'), { width: 512, height: 512 });
  assert.deepEqual(pngSize('img/icons/apple-touch-icon.png'), { width: 180, height: 180 });
});

test('app entry pages link manifest, touch icon, theme color, and pwa registrar', () => {
  for (const page of appPages) {
    const html = readFileSync(page, 'utf8');
    assert.match(html, /<meta name="theme-color" content="#1A1A2E">/, page);
    assert.match(html, /<link rel="manifest" href="site\.webmanifest(?:\?v=\d+)?">/, page);
    assert.match(html, /getElementsByTagName\('meta'\)/, page);
    assert.match(html, /<link rel="apple-touch-icon" href="img\/icons\/apple-touch-icon\.png">/, page);
    assert.match(html, /<script src="pwa\.js" defer><\/script>/, page);
  }
});

test('live scoring links back to the members dashboard', () => {
  const html = readFileSync('score.html', 'utf8');
  const css = readFileSync('score-page.css', 'utf8');
  const shellSource = readFileSync('src/score-app/main.js', 'utf8');
  const authSource = readFileSync('src/score-app/auth-flow.js', 'utf8');
  assert.match(html, /<link rel="stylesheet" href="score-page\.css">/);
  assert.match(html, /<script type="module" src="score-app\/score-app\.js\?v=259"><\/script>/);
  assert.match(shellSource, /href: "gvdg-members\.html"/);
  assert.match(shellSource, /"aria-label": "Return to members"/);
  assert.match(shellSource, /showApplyBar/);
  assert.match(shellSource, /No club login yet\?/);
  assert.match(authSource, /Return to members/);
  assert.match(authSource, /href: props\.membersHref \|\| "gvdg-members\.html"/);
  assert.match(css, /\.iconbtn\[hidden\] \{ display: none; \}/);
});

test('shared service worker caches app install assets and member fallback', () => {
  const sw = readFileSync('sw.js', 'utf8');
  const cacheVersion = sw.match(/const CACHE = "gvdg-club-v(\d+)"/);
  assert.ok(cacheVersion, 'service worker cache version is present');
  assert.ok(Number(cacheVersion[1]) >= 102, 'Rebuilt player-record bundles require v102 or newer');
  assert.match(sw, /addEventListener\("push"/);
  assert.match(sw, /addEventListener\("notificationclick"/);
  assert.match(sw, /function adminNotificationUrl/);
  assert.match(sw, /\/admin\.html/);
  assert.match(sw, /const OFFLINE_PAGE = "gvdg-members\.html"/);
  assert.match(sw, /const STATIC_DESTINATIONS = new Set/);
  assert.match(sw, /if \(!staticAsset\(req, url\)\) return/);
  assert.match(sw, /function isCodeAsset/);
  assert.match(sw, /webmanifest/);
  assert.match(sw, /cache: "reload"/);
  assert.match(sw, /isCodeAsset\(req, url\)/);
  for (const asset of [
    'site.webmanifest',
    'pwa.js',
    'members-base.css',
    'members-sections.css',
    'score-page.css',
    'members-app/members-app.js',
    'score-app/score-app.js',
    'img/icons/app-icon-192.png',
    'img/icons/app-icon-512.png',
    'img/icons/maskable-icon-512.png',
    'img/icons/apple-touch-icon.png',
  ]) {
    assert.ok(sw.includes(`"${asset}"`), asset);
  }
  const assetsList = sw.slice(sw.indexOf('const ASSETS = ['), sw.indexOf('];', sw.indexOf('const ASSETS = [')));
  for (const lazyAsset of [
    'home-app/home-app.js',
    'admin-app/admin-app.js',
    'public-app/public-app.js',
    'tee-sign-preview-app/tee-sign-preview-app.js',
  ]) {
    assert.ok(!assetsList.includes(`"${lazyAsset}"`), `${lazyAsset} should be cached lazily, not precached on install`);
  }
  assert.doesNotMatch(sw, /"nav\.js"/);
  assert.doesNotMatch(sw, /"crotts\.js"/);
  assert.match(sw, /gvdg-maps-v2/);
  assert.match(sw, /type\.startsWith\("image\/"\)/);
  assert.doesNotMatch(sw, /gvdg-maps-v1/);
  assert.doesNotMatch(sw, /"matchplay-colors\.js"/);
  const pwa = readFileSync('pwa.js', 'utf8');
  assert.match(pwa, /serviceWorker\.register\('sw\.js', \{ scope: '\.\/', updateViaCache: 'none' \}\)/);
  assert.match(pwa, /beforeinstallprompt/);
  assert.match(pwa, /gvdg:pwa-install-available/);
  assert.match(pwa, /gvdg:pwa-install-prompt/);
  assert.match(pwa, /gvdg:pwa-install-manual/);
  assert.match(pwa, /updateViaCache/);
  assert.match(pwa, /SKIP_WAITING/);
  assert.match(pwa, /pwa-update/);
  assert.match(pwa, /gvdg-build/);
  assert.match(pwa, /controllerchange/);
  assert.match(pwa, /visibilitychange/);
  assert.match(sw, /SKIP_WAITING/);
  const tokens = readFileSync('tokens.css', 'utf8');
  assert.match(tokens, /body\.player-theme-page/);
  assert.match(tokens, /body\.player-theme-active/);
  assert.match(tokens, /body\.player-theme-page header/);
  assert.match(tokens, /body\.player-theme-page \.nav-links/);
  assert.match(tokens, /body\.player-theme-page \.theme-toggle/);
  assert.match(tokens, /body\.player-theme-page \.menu-toggle/);
  assert.match(tokens, /\.pwa-update \{/);
});

test('admin order badge clears stale counts when refresh fails closed', () => {
  const html = readFileSync('admin.html', 'utf8');
  const controller = readFileSync('src/admin-app/admin-controller.js', 'utf8');
  const shopController = readFileSync('src/admin-app/shop-controller.js', 'utf8');
  const shellState = readFileSync('src/admin-app/admin-shell-state.js', 'utf8');
  assert.match(controller, /import \{ installShopController \} from "\.\/shop-controller\.js"/);
  assert.match(controller, /installShopController\(/);
  assert.match(controller, /refreshOrdersBadge\(\)/);
  assert.match(shopController, /function setOrdersBadge\(n\) \{[\s\S]*publishAdminOrdersBadgeCount\(n\)/);
  assert.match(shellState, /export function publishAdminOrdersBadgeCount\(count\)[\s\S]*gvdg:admin-orders-badge/);
  assert.doesNotMatch(`${controller}\n${shopController}`, /__gvdgAdminOrdersBadgeCount/);
  assert.match(shopController, /async function refreshOrdersBadge\(\) \{[\s\S]*if \(!r\.ok\) \{ setOrdersBadge\(0\); return; \}[\s\S]*catch \(e\) \{[\s\S]*setOrdersBadge\(0\);/);
  assert.doesNotMatch(html, /id="ordersBadge" class="orders-badge" hidden/);
});

test('the stats overview tiles sit on the page, not on a square glass slab', () => {
  const tokens = readFileSync('tokens.css', 'utf8');
  // Each tile is its own rounded card; glass on the grid that holds them drew a sharp-cornered panel behind them.
  assert.doesNotMatch(tokens, /\.member-stats \.doubles-quick-stats\b/);
});

test('the service worker leaves the same-origin API (gvdgclub.com/api/*) to the network', () => {
  const sw = readFileSync('sw.js', 'utf8');
  const handler = sw.slice(sw.indexOf('self.addEventListener("fetch"'));
  const passThrough = handler.indexOf('if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;');
  assert.ok(passThrough > 0, 'API requests pass through');
  // Before anything that could cache a response or answer with the offline page.
  assert.ok(passThrough < handler.indexOf('req.mode === "navigate"'));
  assert.ok(passThrough < handler.indexOf('if (!staticAsset(req, url)) return;'));
});
