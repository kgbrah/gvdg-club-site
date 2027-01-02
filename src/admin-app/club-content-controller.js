import { adminConfirm } from "./admin-dialogs.js";

// ---- Club content: courses, events, leagues, fundraisers, meetings ----
export function installClubContentController({
  api,
  adminApi,
  adminMsg,
  adminSwitch,
  reloadScoringEvents,
}) {
  let adminCoursesCache = [];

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
      reloadScoringEvents();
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
  window.addEventListener('gvdg:admin-events-refresh-request', () => {
    adminLoadEvents();
    reloadScoringEvents();
  });

  return {
    getCourses: () => adminCoursesCache,
    loadCourses: adminLoadCourses,
    loadEvents: adminLoadEvents,
    resetEventForm: aeResetForm,
    loadLeagues: adminLoadLeagues,
    loadFundraisers: adminLoadFundraisers,
    loadMeetings: adminLoadMeetings,
  };
}
