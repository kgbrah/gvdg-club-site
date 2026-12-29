import { clearMemberSession, writeMemberSession } from "../shared/member-session.js";
import { readOpenPlayName, writeOpenPlaySession } from "./open-play-session.js";
import { notifyScoreAuthChanged } from "../shared/player-theme-session.js";

export function createScoreAuthController(ctx) {
    const {
        MODE,
        GUEST_TOKEN,
        offlineReturn,
        wakeLock,
        api,
        boot,
        renderAuthFlow,
    } = ctx;

    // ---------- passkey login + forced PIN change (mirrors the members page) ----------
    function passkeysSupported() { return typeof window.PublicKeyCredential !== 'undefined'; }
    function b64urlToBuf(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); const pad = '='.repeat((4 - (s.length % 4)) % 4); const bin = atob(s + pad); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }
    function bufToB64url(buf) { const u = new Uint8Array(buf); let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

    // Pre-fetch a passkey challenge while the login screen is up so the tap can call
    // navigator.credentials.get() with NO network in between (Safari/WebKit reject the prompt otherwise).
    let passkeyPrefetch = null;
    const PASSKEY_REFRESH_MS = 170000;

    async function prefetchPasskey() {
        if (!passkeysSupported()) return;
        if (passkeyPrefetch && Date.now() - passkeyPrefetch.ts < PASSKEY_REFRESH_MS) return;
        try { const r = await api('/webauthn/auth/options', { method: 'POST', auth: false, guest: false }); if (r.ok && r.data) passkeyPrefetch = { options: r.data.options, flowId: r.data.flowId, ts: Date.now() }; } catch (e) {}
    }

    async function loginWithPasskey() {
        if (!passkeysSupported()) return { ok: false, message: "Passkeys aren't supported on this device." };
        try {
            let options, flowId; const pf = passkeyPrefetch; passkeyPrefetch = null; // single use, no await before get()
            if (pf && Date.now() - pf.ts < 290000) { options = pf.options; flowId = pf.flowId; }
            else { const r = await api('/webauthn/auth/options', { method: 'POST', auth: false, guest: false }); if (!r.ok || !r.data) throw new Error('options'); options = r.data.options; flowId = r.data.flowId; }
            options.challenge = b64urlToBuf(options.challenge);
            if (options.allowCredentials) options.allowCredentials = options.allowCredentials.map(function (c) { return Object.assign({}, c, { id: b64urlToBuf(c.id) }); });
            const a = await navigator.credentials.get({ publicKey: options });
            const body = { flowId, response: { id: a.id, rawId: bufToB64url(a.rawId), type: a.type, response: { clientDataJSON: bufToB64url(a.response.clientDataJSON), authenticatorData: bufToB64url(a.response.authenticatorData), signature: bufToB64url(a.response.signature), userHandle: a.response.userHandle ? bufToB64url(a.response.userHandle) : undefined }, clientExtensionResults: a.getClientExtensionResults ? a.getClientExtensionResults() : {} } };
            const v = await api('/webauthn/auth/verify', { method: 'POST', auth: false, guest: false, body });
            if (v.status === 200 && v.data && v.data.token) { afterAuth(v.data); return { ok: true }; }
            return { ok: false, message: 'Passkey sign-in failed. Use your PIN instead.' };
        } catch (e) {
            return { ok: false, message: (e && e.name === 'NotAllowedError') ? 'Passkey sign-in cancelled.' : 'Passkey sign-in failed. Use your PIN instead.' };
        } finally { prefetchPasskey(); }
    }

    // After any successful auth (PIN or passkey): store the token, then force the PIN change if the
    // account still requires it — the must-change-PIN gate rejects EVERY protected route (incl. joining
    // a card), so without this a temp-PIN member logs in but gets bounced right back to the login screen.
    function returnAfterLogin() {
        if (offlineReturn) location.replace('score.html?offline=' + offlineReturn);
        else boot();
    }

    function afterAuth(data) {
        writeMemberSession({ token: data.token, name: data.name || undefined });
        notifyScoreAuthChanged();
        if (data.mustChangePin) renderSetPin();
        else returnAfterLogin();
    }

    async function saveNewPin(newPin) {
        const r = await api('/set-pin', { method: 'POST', guest: false, body: { newPin: newPin } });
        if (r.status === 200 && r.data && r.data.token) {
            writeMemberSession({ token: r.data.token });
            notifyScoreAuthChanged();
            returnAfterLogin();
            return { ok: true };
        }
        if (r.status === 401) { renderLogin('Please sign in again.'); return { ok: true }; }
        return { ok: false, message: 'Could not update PIN - try again.' };
    }

    function renderSetPin(message) {
        renderAuthFlow({
            mode: 'setPin',
            message: message,
            onSetPin: saveNewPin
        });
    }

    async function loginWithPin(payload) {
        const r = await api('/login', { method: 'POST', auth: false, guest: false, body: { identifier: payload.identifier, pin: payload.pin } });
        if (r.ok && r.data && r.data.token) { afterAuth(r.data); return { ok: true }; }
        if (r.status === 423) return { ok: false, message: 'Too many attempts - try again in a few minutes.' };
        return { ok: false, message: r.status === 401 ? "That ID/PIN didn't match." : 'Sign-in failed - try again.' };
    }

    function renderLogin(message) {
        wakeLock.stop();
        const supported = passkeysSupported();
        renderAuthFlow({
            guestAvailable: !!GUEST_TOKEN,
            membersHref: 'gvdg-members.html',
            message: message,
            mode: 'login',
            onGuestContinue: function () { clearMemberSession(); notifyScoreAuthChanged(); boot(); },
            onLogin: loginWithPin,
            onOpenPlay: MODE === 'event' || offlineReturn ? null : function () { renderOpenPlay(); },
            onPasskeyLogin: supported ? loginWithPasskey : null,
            openPlayAvailable: MODE !== 'event' && !offlineReturn,
            passkeysSupported: supported
        });
        if (supported) {
            prefetchPasskey(); // warm the Worker + hold a challenge so the tap has no network before get()
        }
    }

    function renderOpenPlay(after) {
        wakeLock.stop();
        renderAuthFlow({
            defaultName: readOpenPlayName(),
            message: MODE === 'round' ? 'Enter the name that should appear on this card.' : 'Your name on the card. No club PIN needed.',
            mode: 'openPlay',
            onSignIn: function () { renderLogin(); },
            onStart: function (payload) { return startOpenPlay(payload.name, after); }
        });
    }

    async function startOpenPlay(name, after) {
        const r = await api('/rounds/open-play', { method: 'POST', auth: false, guest: false, body: { name: name } });
        if (!r.ok || !r.data || !r.data.token) {
            return { ok: false, message: r.status === 429 ? 'Too many tries — wait a minute and try again.' : 'Could not start a guest card. Check the connection and try again.' };
        }
        writeOpenPlaySession({ token: r.data.token, name: r.data.name || name, offlineToken: r.data.offlineToken });
        if (typeof after === 'function') after();
        else boot();
        return { ok: true };
    }

    return {
        renderLogin,
        renderOpenPlay,
        renderSetPin,
    };
}
