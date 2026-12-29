import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Env } from "./env.js";
import {
  authenticationOptions,
  authenticationVerify,
  encodePasskeyUserId,
  getCredentials,
  getWebAuthnRpId,
  registrationOptions,
  registrationVerify,
  removeCredential,
  renameCredential,
} from "./webauthn.js";
import { signSession } from "./jwt.js";
import { requireAuth, ttl } from "./authz.js";
import { clientIp, json, readJson } from "./http.js";
import { kvRateLimited } from "./kv-rate-limit.js";

const WEBAUTHN_AUTH_OPTIONS_IP_LIMIT = 20;

export async function handleWebAuthnRoute(
  request: Request,
  env: Env,
  origin: string | null,
  pathname: string,
  method: string,
): Promise<Response | null> {
  if (pathname === "/me/passkeys" && method === "GET") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    const creds = await getCredentials(env.ROSTER, claims.sub);
    return json({
      rpId: getWebAuthnRpId(env),
      userId: encodePasskeyUserId(claims.sub),
      passkeys: creds.map((c) => ({
        id: c.id,
        transports: c.transports ?? [],
        name: c.name ?? null,
        createdAt: c.createdAt ?? null,
        lastUsedAt: c.lastUsedAt ?? null,
      })),
    }, 200, origin);
  }
  const passkeyRoute = /^\/me\/passkeys\/([^/]+)$/.exec(pathname);
  if (passkeyRoute && method === "PATCH") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    let id = "";
    try { id = decodeURIComponent(passkeyRoute[1]!); } catch { return json({ error: "invalid_id" }, 400, origin); }
    const body = await readJson(request);
    if (!body || typeof body.name !== "string") return json({ error: "invalid_name" }, 400, origin);
    const res = await renameCredential(env.ROSTER, claims.sub, id, body.name);
    if (!res.ok) return json({ error: res.error || "invalid_name" }, res.error === "not_found" ? 404 : 400, origin);
    return json({ ok: true, id, name: res.name }, 200, origin);
  }
  if (passkeyRoute && method === "DELETE") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    let id = "";
    try { id = decodeURIComponent(passkeyRoute[1]!); } catch { return json({ error: "invalid_id" }, 400, origin); }
    const removed = await removeCredential(env.ROSTER, claims.sub, id);
    if (!removed) return json({ error: "not_found" }, 404, origin);
    return json({ ok: true, id }, 200, origin);
  }
  if (pathname === "/webauthn/register/options" && method === "POST") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    const { status, data } = await registrationOptions(env, claims.sub);
    return json(data, status, origin);
  }
  if (pathname === "/webauthn/register/verify" && method === "POST") {
    const claims = await requireAuth(request, env);
    if (!claims) return json({ error: "unauthorized" }, 401, origin);
    const body = await readJson(request);
    if (!body) return json({ error: "invalid_request" }, 400, origin);
    const { status, data } = await registrationVerify(env, claims.sub, body as unknown as RegistrationResponseJSON);
    return json(data, status, origin);
  }
  if (pathname === "/webauthn/auth/options" && method === "POST") {
    if (await kvRateLimited(env, "webauthn:auth_options:" + clientIp(request), WEBAUTHN_AUTH_OPTIONS_IP_LIMIT, 60)) {
      return json({ error: "rate_limited" }, 429, origin);
    }
    const { status, data } = await authenticationOptions(env);
    return json(data, status, origin);
  }
  if (pathname === "/webauthn/auth/verify" && method === "POST") {
    const body = await readJson(request);
    if (!body) return json({ error: "invalid_request" }, 400, origin);
    const signToken = (claims: { sub: string; mustChangePin: boolean; pinVer?: number }) =>
      signSession(claims, env.JWT_SECRET, ttl(env));
    const { status, data } = await authenticationVerify(
      env,
      body as { flowId?: unknown; response?: AuthenticationResponseJSON },
      signToken,
    );
    return json(data, status, origin);
  }
  return null;
}
