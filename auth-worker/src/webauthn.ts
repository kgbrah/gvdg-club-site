// Passkeys / WebAuthn for the GVDG member auth Worker (opt-in second login method).
// The relying-party crypto lives in @simplewebauthn/server (vetted, WebCrypto-based,
// edge-compatible). This module adds: KV storage for credentials + one-time challenges,
// and the four endpoint handlers. Credentials persist in the ROSTER KV; challenges are
// ephemeral in the RATELIMIT KV (single-use, short TTL — replay protection).

import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import type { KVLike } from "./ratelimit.js";
import { getMember } from "./roster.js";
import type { SessionClaims } from "./jwt.js";
import { memberSessionBody } from "./member-routes.js";

export interface StoredCredential {
  id: string; // base64url credential ID
  publicKey: string; // base64url COSE public key
  counter: number;
  transports?: string[];
  name?: string;
  createdAt?: number;
  lastUsedAt?: number;
}

export interface WebAuthnEnv {
  ROSTER: KVLike;
  RATELIMIT: KVLike;
  RP_ID?: string;
  RP_NAME?: string;
  EXPECTED_ORIGIN?: string;
}

const CREDS = (m: string) => `wa:creds:${m}`;
const CHAL = (k: string) => `wa:chal:${k}`;
export const MAX_PASSKEYS_PER_MEMBER = 10;

// --- storage helpers (pure KV logic, unit-tested) -----------------------------
export async function getCredentials(kv: KVLike, memberId: string): Promise<StoredCredential[]> {
  const raw = await kv.get(CREDS(memberId));
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as StoredCredential[]) : [];
  } catch {
    return [];
  }
}

export async function addCredential(kv: KVLike, memberId: string, cred: StoredCredential): Promise<{ ok: boolean; error?: string }> {
  const list = await getCredentials(kv, memberId);
  if (list.some((c) => c.id === cred.id)) return { ok: true }; // never duplicate a credential id
  if (list.length >= MAX_PASSKEYS_PER_MEMBER) return { ok: false, error: "too_many_passkeys" };
  list.push(cred);
  await kv.put(CREDS(memberId), JSON.stringify(list));
  return { ok: true };
}

export async function removeCredential(kv: KVLike, memberId: string, id: string): Promise<boolean> {
  const list = await getCredentials(kv, memberId);
  const next = list.filter((c) => c.id !== id);
  if (next.length === list.length) return false;
  if (next.length === 0) await kv.delete(CREDS(memberId));
  else await kv.put(CREDS(memberId), JSON.stringify(next));
  return true;
}

export async function renameCredential(kv: KVLike, memberId: string, id: string, rawName: string): Promise<{ ok: boolean; name?: string; error?: string }> {
  const name = rawName.trim().slice(0, 60);
  if (!name) return { ok: false, error: "invalid_name" };
  const list = await getCredentials(kv, memberId);
  const c = list.find((x) => x.id === id);
  if (!c) return { ok: false, error: "not_found" };
  c.name = name;
  await kv.put(CREDS(memberId), JSON.stringify(list));
  return { ok: true, name };
}

const LAST_USED_TOUCH_MS = 60 * 60 * 1000;

export async function updateCredentialCounter(kv: KVLike, memberId: string, id: string, counter: number): Promise<void> {
  const list = await getCredentials(kv, memberId);
  const c = list.find((x) => x.id === id);
  if (!c) return;
  const now = Date.now();
  const counterChanged = c.counter !== counter;
  const staleUsage = !c.lastUsedAt || now - c.lastUsedAt >= LAST_USED_TOUCH_MS;
  if (!counterChanged && !staleUsage) return;
  c.counter = counter;
  c.lastUsedAt = now;
  await kv.put(CREDS(memberId), JSON.stringify(list));
}

export async function putChallenge(kv: KVLike, key: string, challenge: string, ttlSec = 300): Promise<void> {
  await kv.put(CHAL(key), challenge, { expirationTtl: ttlSec });
}

/** Read and immediately delete a challenge — single use, to prevent replay. */
export async function takeChallenge(kv: KVLike, key: string): Promise<string | null> {
  const v = await kv.get(CHAL(key));
  if (v != null) await kv.delete(CHAL(key));
  return v;
}

export function getWebAuthnRpId(env: WebAuthnEnv): string {
  return cfg(env).rpID;
}

export function encodePasskeyUserId(memberId: string): string {
  return isoBase64URL.fromUTF8String(memberId);
}

// --- config -------------------------------------------------------------------
function cfg(env: WebAuthnEnv) {
  const rawOrigins = (env.EXPECTED_ORIGIN || "https://www.greenvillediscgolf.com")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    rpID: env.RP_ID || "greenvillediscgolf.com",
    rpName: env.RP_NAME || "GVDG Club",
    origins: rawOrigins.length === 1 ? rawOrigins[0]! : rawOrigins,
  };
}

export interface HandlerResult {
  status: number;
  data: unknown;
}

// --- endpoint handlers --------------------------------------------------------
/** Options for registering a NEW passkey (member must already be logged in). */
export async function registrationOptions(env: WebAuthnEnv, memberId: string): Promise<HandlerResult> {
  const member = await getMember(env.ROSTER, memberId);
  if (!member) return { status: 401, data: { error: "unauthorized" } };
  const { rpID, rpName } = cfg(env);
  const existing = await getCredentials(env.ROSTER, memberId);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: new TextEncoder().encode(memberId),
    userName: member.pdgaNo || member.udisc || member.email || member.name,
    userDisplayName: member.name,
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports as never })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
  });
  await putChallenge(env.RATELIMIT, `reg:${memberId}`, options.challenge);
  return { status: 200, data: options };
}

export async function registrationVerify(
  env: WebAuthnEnv,
  memberId: string,
  body: RegistrationResponseJSON,
): Promise<HandlerResult> {
  const member = await getMember(env.ROSTER, memberId);
  if (!member) return { status: 401, data: { error: "unauthorized" } };
  const expectedChallenge = await takeChallenge(env.RATELIMIT, `reg:${memberId}`);
  if (!expectedChallenge) return { status: 400, data: { error: "no_challenge" } };
  const { rpID, origins } = cfg(env);

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body,
      expectedChallenge,
      expectedOrigin: origins,
      expectedRPID: rpID,
      requireUserVerification: false,
    });
  } catch {
    return { status: 400, data: { error: "verification_failed" } };
  }
  if (!verification.verified || !verification.registrationInfo) {
    return { status: 400, data: { verified: false } };
  }
  const { credential } = verification.registrationInfo;
  const added = await addCredential(env.ROSTER, memberId, {
    id: credential.id,
    publicKey: isoBase64URL.fromBuffer(credential.publicKey),
    counter: credential.counter,
    transports: body.response.transports,
    createdAt: Date.now(),
  });
  if (!added.ok) return { status: 400, data: { error: added.error || "too_many_passkeys" } };
  return { status: 200, data: { verified: true } };
}

/** Options for a usernameless passkey login. Returns a flowId tying the challenge. */
export async function authenticationOptions(env: WebAuthnEnv): Promise<HandlerResult> {
  const { rpID } = cfg(env);
  const options = await generateAuthenticationOptions({ rpID, userVerification: "preferred" });
  const flowId = isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(16)));
  await putChallenge(env.RATELIMIT, `auth:${flowId}`, options.challenge);
  return { status: 200, data: { options, flowId } };
}

export async function authenticationVerify(
  env: WebAuthnEnv,
  body: { flowId?: unknown; response?: AuthenticationResponseJSON },
  signToken: (claims: SessionClaims) => Promise<string>,
): Promise<HandlerResult> {
  const flowId = typeof body?.flowId === "string" ? body.flowId : "";
  const response = body?.response;
  if (!flowId || !response) return { status: 400, data: { error: "invalid_request" } };

  const expectedChallenge = await takeChallenge(env.RATELIMIT, `auth:${flowId}`);
  if (!expectedChallenge) return { status: 400, data: { error: "no_challenge" } };

  const userHandle = response.response?.userHandle;
  if (!userHandle) return { status: 400, data: { error: "no_user_handle" } };
  let memberId = "";
  try {
    memberId = isoBase64URL.toUTF8String(userHandle);
  } catch {
    return { status: 400, data: { error: "invalid_user_handle" } };
  }
  if (!memberId) return { status: 400, data: { error: "invalid_user_handle" } };

  const member = await getMember(env.ROSTER, memberId);
  if (!member || member.held === true) return { status: 401, data: { error: "unknown_credential" } };
  const stored = (await getCredentials(env.ROSTER, memberId)).find((c) => c.id === response.id);
  if (!stored) return { status: 401, data: { error: "unknown_credential" } };

  const { rpID, origins } = cfg(env);
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origins,
      expectedRPID: rpID,
      requireUserVerification: false,
      credential: {
        id: stored.id,
        publicKey: isoBase64URL.toBuffer(stored.publicKey),
        counter: stored.counter,
        transports: stored.transports as never,
      },
    });
  } catch {
    return { status: 400, data: { error: "verification_failed" } };
  }
  if (!verification.verified) return { status: 401, data: { verified: false } };

  await updateCredentialCounter(env.ROSTER, memberId, stored.id, verification.authenticationInfo.newCounter);
  // Stamp the member's PIN version like a PIN sign-in does: without it every passkey session read as revoked to
  // requireAuth (pinVer 0 vs the member's >= 1 after their first PIN change), so listing, notifications and every
  // other member route answered "not signed in" while /me still showed them signed in.
  const token = await signToken({ sub: member.memberId, mustChangePin: member.mustChangePin, pinVer: member.pinVer ?? 0 });
  return {
    status: 200,
    data: {
      token,
      ...memberSessionBody(member),
    },
  };
}
