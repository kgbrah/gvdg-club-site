import { adminConfirm } from "./admin-dialogs.js";
import { currentAdminRoute } from "./admin-shell-state.js";
import { normalizeConfig as normalizeScoringConfig } from "./scoring-model.js";
import { readMemberToken } from "../shared/member-session.js";

// ============================================================
//  Live Scoring (S2). React owns the visible scorekeeper UI; this
//  bridge loads events/snapshots, handles admin API requests, and
//  publishes state/result events.
// ============================================================
export function installScoringController({
  api,
  adminApi,
  adminMsg,
  authBase,
  publishRoute,
  adminSwitch,
  setRegistrationControlsState,
  reloadEvents,
}) {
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
    if (scEventId) {
      const prevStatus = scSelectedEvent && scSelectedEvent.status;
      scSelectedEvent = scEventById(scEventId) || scSelectedEvent;
      if (scSelectedEvent && scSelectedEvent.status === 'final' && prevStatus !== 'final') {
        await scRefresh();
      }
    }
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
          setRegistrationControlsState({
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
          authBase,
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
    scTeeSignData = { authBase, layouts: [], teeSigns: [], token: readMemberToken() };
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
    return { authBase, layouts: (ld && ld.layouts) || [], teeSigns: (td && td.teeSigns) || [], token };
  }

  function publishScoringLiveState() {
    const live = scSnap && scSnap.status === 'live';
    setAdminScoringState({
      authBase,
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
    try { ws = new WebSocket(authBase.replace(/^http/, 'ws') + '/events/' + scEventId + '/live/ws'); } catch (e) { return; }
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
        reloadEvents();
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
        scLoadEvents(); reloadEvents();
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

  return {
    loadEvents: scLoadEvents,
    selectEvent: scSelectEventFromReact,
    getEvents: scEvents,
    closeWs: scCloseWs,
  };
}
