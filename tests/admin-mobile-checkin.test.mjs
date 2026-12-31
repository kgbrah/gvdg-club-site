import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("admin phone chrome hides the public hamburger and stacks the dock above Crotts", () => {
  const html = `${readFileSync("admin.html", "utf8")}\n${readFileSync("admin-page.css", "utf8")}`;
  const chrome = readFileSync("src/admin-app/page-chrome.js", "utf8");
  const nav = readFileSync("src/admin-app/navigation.js", "utf8");
  const more = readFileSync("src/admin-app/more-page.js", "utf8");
  const scorecard = readFileSync("src/admin-app/scoring-scorecard.js", "utf8");
  const scoring = readFileSync("src/admin-app/scoring-panel.js", "utf8");
  const crotts = readFileSync("src/shared/crotts-widget.js", "utf8") + "\n" + readFileSync("src/shared/crotts-dialog.js", "utf8");
  const tokens = readFileSync("tokens.css", "utf8");

  assert.match(html, /body\[data-admin-panel="visible"\] \.admin-dock \{/);
  assert.match(html, /z-index: 10050/);
  assert.match(html, /header \.menu-toggle \{ display: none !important; \}/);
  assert.match(html, /header \.nav-account \{ display: none !important;/);
  assert.match(html, /header \.logo-wordmark \{ overflow: visible;/);
  assert.match(html, /footer, \.back-link \{ display: none; \}/);
  assert.match(html, /\.admin-btn \{[^}]*min-height: 44px;/);
  assert.match(html, /\.admin-btn\.danger \{[^}]*min-height: 44px;/);
  assert.match(html, /\.admin-chip \{[^}]*min-height: 44px;/);
  assert.match(html, /\.admin-form input, \.admin-form select, \.admin-form textarea \{[^}]*font-size: 16px;/);
  assert.match(html, /\.admin-today-tiles \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.match(html, /\.admin-dialog-overlay \{[^}]*z-index: 11000;/);
  assert.match(html, /\.admin-roster \{ display: grid;/);
  assert.match(html, /\.admin-roster-card \{/);
  assert.match(html, /\.admin-more-account \{/);
  assert.match(html, /@supports[\s\S]*?body\.player-theme-page \.admin-gate,\s*body\.player-theme-page \.admin-dock \{[\s\S]*?backdrop-filter: blur\(12px\)/);
  assert.doesNotMatch(html, /player-theme-page \.admin-panel,[\s\S]{0,120}player-theme-page \.admin-dock/);

  assert.match(chrome, /CrottsHelpLink/);

  assert.match(chrome, /Member app/);
  assert.match(nav, /createPortal/);
  assert.match(nav, /document\.body/);
  assert.match(nav, /data-admin-dock": dock/);
  assert.match(nav, /"aria-current": selected/);
  assert.match(nav, /"aria-label": "Admin navigation"/);
  assert.match(more, /data-admin-more-account/);
  assert.match(more, /gvdg-members\.html/);
  assert.match(more, /CrottsHelpLink/);
  assert.match(more, /Log out/);
  assert.match(scorecard, /data-admin-hole-pager": "ready"/);
  assert.match(scorecard, /className: "sc-hole-pager"/);
  assert.match(scorecard, /sc-scorecard-desktop/);
  assert.match(scoring, /admin-scoring-card/);
  assert.match(scorecard, /className: "sc-score-input"/);
  assert.match(scorecard, /"aria-label": "Previous hole"/);
  assert.match(scorecard, /fieldActiveHoleIndex/);
  assert.match(scorecard, /data-admin-hole-index/);
  assert.match(html, /sc-scorecard-desktop \{ display: none/);
  assert.match(html, /\.admin-scoring-card \{/);
  assert.match(html, /@media \(max-width: 768px\) \{/);
  assert.match(crotts, /createPortal\(/);
  assert.match(crotts, /dialog#crotts-panel/);
  assert.match(crotts, /calc\(var\(--crotts-keyboard, 0px\)/);
  assert.match(crotts, /props\.className/);
  assert.match(tokens, /body\.admin-page \.pwa-update/);
});

test("admin registration roster is check-in cards instead of an al-holes table", () => {
  const roster = readFileSync("src/admin-app/registration-roster.js", "utf8");
  const rows = readFileSync("src/admin-app/registration-roster-rows.js", "utf8");

  assert.match(roster, /className: "admin-roster"/);
  assert.doesNotMatch(roster, /className: "al-holes"/);
  assert.doesNotMatch(roster, /thead|tbody|<tr|colSpan/);
  assert.match(rows, /className: "admin-roster-card"/);
  assert.match(rows, /"aria-pressed"/);
  assert.match(rows, /Check in/);
  assert.match(rows, /Walk-on/);
  assert.match(rows, /gvdg:admin-registration-roster-patch-request/);
  assert.match(rows, /gvdg:admin-registration-remove-request/);
  assert.match(rows, /gvdg:admin-registration-manual-remove-request/);
  assert.match(rows, /data-admin-registration-id/);
  assert.match(rows, /data-admin-registration-manual-id/);
});
