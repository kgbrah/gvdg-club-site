import { currentAdminRoute } from "./admin-shell-state.js";

// ---- Registration management (Track G) ----
export function installRegistrationController({
  api,
  adminApi,
  adminMsg,
  dollarsFromCents,
  dollarsToCents,
  publishRoute,
}) {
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
    if (!quiet) window.dispatchEvent(new CustomEvent('gvdg:admin-desk', { detail: { eventId: String(id), status: 'loading', players: [], walkups: [] } }));
    let regs = [];
    let walkups = [];
    let ok = true;
    const [regsData, eventData] = await Promise.all([
      adminApi('/admin/events/' + id + '/registrations').then(async (r) => {
        if (!r.ok) throw new Error('desk_failed');
        return (await r.json()).registrations || [];
      }).catch(() => { ok = false; return []; }),
      api('/events/' + id).then(async (r) => {
        if (!r.ok) return [];
        return ((await r.json()).event || {}).players || [];
      }).catch(() => []),
    ]);
    regs = regsData;
    walkups = Array.isArray(eventData)
      ? eventData.map((row) => ({ id: row.id, name: row.name || 'Player', division: row.division || '' }))
      : [];
    window.dispatchEvent(new CustomEvent('gvdg:admin-desk', { detail: {
      eventId: String(id),
      players: regs.map((row) => ({ checkedIn: Boolean(row.checked_in), id: row.id, name: row.name || 'Player', paid: Boolean(row.paid_entry) })),
      walkups,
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

  window.addEventListener('gvdg:admin-registration-event-select-request', async (event) => {
    const tab = currentAdminRoute().tab;
    const next = publishRoute(tab === 'check-in' ? tab : 'registration', event.detail || {}, { focusHeading: false });
    await rgSelectEventFromReact(next);
  });
  window.addEventListener('gvdg:admin-desk-request', async (event) => {
    const detail = event.detail || {};
    const id = Number(detail.eventId);
    await adminLoadDesk(id, Boolean(detail.quiet));
    if (detail.refreshRoster && id && Number(rgEventId) === id) {
      rgLoadRoster({ quiet: true });
    }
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

  return {
    loadEvents: rgLoadEvents,
    selectEvent: rgSelectEventFromReact,
    setControlsState: setAdminRegistrationControlsState,
  };
}
