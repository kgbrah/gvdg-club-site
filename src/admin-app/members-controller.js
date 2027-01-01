import { adminShowPin } from "./admin-dialogs.js";
import { buildOnboardingShare } from "./onboarding-share.js";

// --- Members: onboard / issue temporary PINs ---
export function installMembersController({ adminApi, adminMsg, getCurrentMemberId }) {
  function showTempPin(member, tempPin) {
    const state = { member: member || null, tempPin: tempPin || '' };
    window.dispatchEvent(new CustomEvent('gvdg:admin-member-temp-pin', { detail: state }));
    const pin = String(tempPin || '').trim();
    if (!pin) return;
    const share = buildOnboardingShare(member, pin);
    const idNote = share.signInId ? ' Sign-in ID: ' + share.signInId + '.' : '';
    adminShowPin({
      title: 'Temporary PIN for ' + share.name,
      pin: pin,
      copyText: share.inviteText,
      share,
      message: 'Give this PIN to the member.' + idNote + ' They will set a new one when they sign in. Their old PIN no longer works.',
    });
  }

  let adminMembersQuietRefresh = false;

  async function adminLoadMembers() {
    const quiet = adminMembersQuietRefresh;
    adminMembersQuietRefresh = false;
    const currentMemberId = getCurrentMemberId ? getCurrentMemberId() : null;
    if (!quiet) {
      window.dispatchEvent(new CustomEvent('gvdg:admin-members-list', { detail: { status: 'loading', members: [], currentMemberId } }));
    }
    // Members and applications load side by side (one after the other made the Members tab slow).
    const applications = adminLoadMembershipApplications(quiet);
    let members = [];
    try { const r = await adminApi('/admin/members'); if (r.ok) members = (await r.json()).members || []; } catch (e) {}
    window.dispatchEvent(new CustomEvent('gvdg:admin-members-list', { detail: { status: 'ready', members, currentMemberId } }));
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
    } else {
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
  window.addEventListener('gvdg:admin-members-renew-batch-request', async (event) => {
    const rawIds = event.detail && Array.isArray(event.detail.memberIds) ? event.detail.memberIds : [];
    const seen = new Set();
    const ids = [];
    for (const raw of rawIds) {
      const id = String(raw || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    if (!ids.length) {
      window.dispatchEvent(new CustomEvent('gvdg:admin-members-renew-batch-result', { detail: { ok: false, renewedCount: 0, skippedCount: 0 } }));
      return;
    }
    let totalRenewed = 0;
    let totalSkipped = 0;
    let ok = true;
    try {
      for (let i = 0; i < ids.length; i += 25) {
        const chunk = ids.slice(i, i + 25);
        const r = await adminApi('/admin/members/renew-batch', { method: 'POST', body: { memberIds: chunk } });
        if (!r.ok) {
          ok = false;
          adminMsg('Batch renew failed (' + r.status + ')', false);
          break;
        }
        const j = await r.json().catch(() => ({}));
        totalRenewed += Number(j.renewedCount ?? (Array.isArray(j.renewed) ? j.renewed.length : 0));
        totalSkipped += Array.isArray(j.skipped) ? j.skipped.length : 0;
      }
      if (ok) {
        const label = totalRenewed === 1 ? 'member' : 'members';
        adminMsg(
          'Renewed ' + totalRenewed + ' ' + label + (totalSkipped ? ' (' + totalSkipped + ' skipped)' : ''),
          true,
        );
      }
      if (totalRenewed > 0 || ok) adminLoadMembers();
    } catch (err) {
      ok = false;
      adminMsg('Batch renew failed', false);
    } finally {
      window.dispatchEvent(new CustomEvent('gvdg:admin-members-renew-batch-result', {
        detail: { ok, renewedCount: totalRenewed, skippedCount: totalSkipped },
      }));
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

  return { loadMembers: adminLoadMembers };
}
