import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function adminPageAndControllerSource() {
  return `${readFileSync('admin.html', 'utf8')}\n${readFileSync('admin-page.css', 'utf8')}\n${readFileSync('src/admin-app/admin-controller.js', 'utf8')}\n${readFileSync('src/admin-app/scoring-controller.js', 'utf8')}\n${readFileSync('src/admin-app/scoring-controller-impl.js', 'utf8')}`;
}

test('admin live start area sends normalized scoring config', () => {
  const html = adminPageAndControllerSource();
  const adminController = readFileSync('src/admin-app/admin-controller.js', 'utf8');
  const main = readFileSync('src/admin-app/main.js', 'utf8');
  const panel = readFileSync('src/admin-app/scoring-panel.js', 'utf8');

  assert.match(adminController, /import \{ installScoringController \} from "\.\/scoring-controller\.js"/);
  assert.match(adminController, /installScoringController\(/);

  assert.match(html, /id="adminScoringReactApp"/);
  assert.match(main, /id: "adminScoringReactApp", load: \(\) => import\("\.\/scoring-panel\.js"\)\.then\(\(m\) => m\.AdminScoringPanel\)/);
  assert.match(html, /function setAdminScoringEventsState\(state\) \{[\s\S]*new CustomEvent\('gvdg:admin-scoring-events-state', \{ detail: scEventsState \}\)/);
  assert.match(html, /function setAdminScoringState\(state\) \{[\s\S]*new CustomEvent\('gvdg:admin-scoring-state', \{ detail: scState \}\)/);
  assert.doesNotMatch(html, /publishAdminState\('scoringEvents'|publishAdminState\('scoring'|currentAdminState\('scoringEvents'|currentAdminState\('scoring'/);
  assert.match(panel, /name: "scGroupFormat"/);
  assert.match(panel, /name: "scScoringStyle"/);
  // Format selectors are BUTTON toggles (not dropdowns) — preserve this UI.
  assert.match(panel, /className: "fmt-btn"/);
  assert.match(panel, /className: "putt-stations"/);
  assert.match(panel, /value: "custom"/);
  assert.match(panel, /"Custom"/);
  assert.match(html, /\.putt-stations \{[^}]*grid-column: 1 \/ -1/);
  assert.match(panel, /\{ label: "Singles", value: "singles" \}/);
  assert.match(panel, /\{ label: "Doubles", value: "doubles" \}/);
  assert.match(panel, /\{ label: "Stroke play", value: "stroke" \}/);
  assert.match(panel, /name: "scHandicap"/);
  assert.match(panel, /\{ label: "Off", value: "off" \}/);
  assert.match(panel, /\{ label: "On", value: "on" \}/);
  assert.doesNotMatch(panel, /h\("select", \{[^}]*id: "scGroupFormat"/);
  assert.match(html, /import \{ normalizeConfig as normalizeScoringConfig \} from "\.\/scoring-model\.js"/);
  assert.match(html, /function scCurrentConfig\(config\)/);
  // The round always seeds from BOTH registered players AND manually-added walk-ons (unioned server-side),
  // so there is no manual-roster checkbox and the start body is just the config.
  assert.match(html, /body: \{ liveScoringConfig \}/);
  assert.doesNotMatch(html + panel, /scUseManualPlayers/);
});

test('admin live start stays available when the event is marked live but scoring has not started', () => {
  const html = adminPageAndControllerSource();
  const scRefresh = html.match(/async function scRefresh\(\) \{[\s\S]*?\n\s*async function scLoadTeeSignData/)?.[0];
  assert.match(html, /async function scShowStartControls\(validation\)/);
  assert.match(html, /status: 'start'/);
  assert.ok(scRefresh);
  assert.match(scRefresh, /scShowStartControls\(/);
  assert.match(scRefresh, /Event is marked Live, but scoring has not started yet/);
  assert.doesNotMatch(scRefresh, /status: 'idle'/);
});

test('admin start defaults preserve saved and legacy format fields separately', () => {
  const source = adminPageAndControllerSource();
  const model = readFileSync('src/admin-app/scoring-model.js', 'utf8');
  assert.match(source, /import \{ normalizeConfig as normalizeScoringConfig \} from "\.\/scoring-model\.js"/);
  assert.doesNotMatch(source, /function scNormalizeConfig\(raw, fallbackPlayFormat, fallbackEventFormat\)/);
  assert.match(source, /normalizeScoringConfig\(config \|\| null, null, null\)/);
  assert.match(source, /normalizeScoringConfig\(event && \(event\.liveScoringConfig \|\| event\.live_scoring_config \|\| event\.live_scoring_config_json \|\| null\), event && event\.play_format, event && event\.format\)/);
  assert.match(model, /fallbackPlayFormat === "doubles" \? "doubles" : "singles"/);
  assert.match(model, /fallbackEventFormat === "matchplay" \? "matchplay" : fallbackEventFormat === "putting" \? "putting" : "stroke"/);
  assert.match(source, /scEventConfig\(event\)/);
  assert.match(source, /event && event\.play_format, event && event\.format/);
  assert.match(model, /playFormat: text\(source\.play_format\)/);
  assert.match(model, /eventFormat: text\(source\.format\)/);
  assert.doesNotMatch(source + model, /dataset\.format = e\.play_format \|\| e\.format/);
});

test('admin live grid uses pair target rows and target-id score posts', () => {
  const html = adminPageAndControllerSource();
  const model = readFileSync('src/admin-app/scoring-model.js', 'utf8');
  const scorecard = readFileSync('src/admin-app/scoring-scorecard.js', 'utf8');

  assert.match(model, /export function scoreRows\(snapshot\)/);
  assert.match(model, /target\?\.type === "pair"/);
  assert.match(html, /body\.targetId = row\.targetId/);
  assert.match(scorecard, /const finalHead = isMatchplay\(snap\) \? "Match" : putting \? \(weighted \? "Points" : "Makes"\) : "To Par"/);
  assert.match(model, /target\.members\) \? target\.members\.join\(" \/ "\)/);
  assert.match(scorecard, /data-react-admin-scoring-grid/);
  assert.match(scorecard, /data-react-admin-scoring-board/);
  assert.doesNotMatch(html + scorecard, /admin-state-store|currentAdminState|publishAdminState/);
  assert.doesNotMatch(html, /function scRenderGrid|function scRenderBoard|function scScoreRows|scGrid'\)\.querySelectorAll|document\.createElement\('(?:thead|tbody|tr|td|th|input)'\)/);
});

test('admin scoring tee-sign strip overlays satellite hole maps', () => {
  const html = `${readFileSync('admin.html', 'utf8')}\n${readFileSync('admin-page.css', 'utf8')}`;
  const strip = readFileSync('src/admin-app/scoring-tee-signs.js', 'utf8');
  assert.match(strip, /import \{ HoleMap \} from "\.\.\/shared\/hole-map\.js"/);
  assert.match(strip, /compact: true/);
  assert.match(strip, /playerLocations/);
  assert.match(strip, /layoutId: layout && \(layout.id \|\| layout.layout_id\)/);
  assert.match(html, /\.hole-map-satellite/);
  assert.match(html, /\.hole-map-heat \{/);
  assert.match(html, /\.hole-map-compact/);
  assert.match(html, /\.ts-strip-card \{ flex: 0 0 auto; width: 180px;/);
});
