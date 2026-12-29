import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/index.js";
import type { KVLike } from "../src/ratelimit.js";
import { signSession } from "../src/jwt.js";
import { addCredential } from "../src/webauthn.js";
import { putMember } from "../src/roster.js";

const ORIGIN = "https://www.greenvillediscgolf.com";

function kv(): KVLike {
  const store = new Map<string, string>();
  return {
    get: async (key) => store.get(key) ?? null,
    put: async (key, value) => void store.set(key, value),
    delete: async (key) => void store.delete(key),
  };
}

function db(): Env["DB"] {
  const stmt = {
    bind: () => stmt,
    all: async () => ({ results: [], success: true }),
    first: async () => null,
    run: async () => ({ results: [], success: true }),
  };
  return { prepare: () => stmt } as unknown as Env["DB"];
}

function env(): Env {
  return {
    ROSTER: kv() as unknown as Env["ROSTER"],
    RATELIMIT: kv() as unknown as Env["RATELIMIT"],
    DB: db(),
    JWT_SECRET: "unit-test-secret-at-least-32-bytes-long!!",
    ALLOWED_ORIGINS: ORIGIN,
    RP_ID: "greenvillediscgolf.com",
    EXPECTED_ORIGIN: ORIGIN,
    LIVE: undefined as unknown as Env["LIVE"],
    PHOTOS: undefined as unknown as Env["PHOTOS"],
  } as unknown as Env;
}

function request(): Request {
  return new Request("https://auth.example/webauthn/auth/options", {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.20" },
  });
}

describe("POST /webauthn/auth/options", () => {
  it("rate-limits repeated challenge creation from one client IP", async () => {
    const testEnv = env();
    let status = 200;
    for (let i = 0; i < 25; i++) {
      status = (await worker.fetch(request(), testEnv)).status;
      if (status === 429) break;
    }
    expect(status).toBe(429);
  });
});

describe("/me/passkeys management", () => {
  it("lists rpId/userId/metadata, renames, and removes a passkey", async () => {
    const testEnv = env();
    await putMember(testEnv.ROSTER as unknown as KVLike, {
      memberId: "m_pk1",
      name: "Alex Passkey",
      pdgaNo: "12345",
      email: "alex@example.com",
      pinHash: "h",
      pinSalt: "s",
      mustChangePin: false,
      pinVer: 1,
      isAdmin: false,
    });
    await addCredential(testEnv.ROSTER as unknown as KVLike, "m_pk1", {
      id: "dGVzdC1jcmVkLTE",
      publicKey: "cHVi",
      counter: 0,
      transports: ["internal", "hybrid"],
      createdAt: 1700000000000,
    });
    const tok = await signSession({ sub: "m_pk1", mustChangePin: false, pinVer: 1 }, testEnv.JWT_SECRET, 3600);
    const headers = { Origin: ORIGIN, Authorization: `Bearer ${tok}` };

    const listRes = await worker.fetch(new Request("https://auth.example/me/passkeys", { headers }), testEnv);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { rpId: string; userId: string; passkeys: Array<{ id: string; name: string | null; createdAt: number | null }> };
    expect(listed.rpId).toBe("greenvillediscgolf.com");
    expect(listed.userId).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(listed.passkeys).toHaveLength(1);
    expect(listed.passkeys[0]!.id).toBe("dGVzdC1jcmVkLTE");
    expect(listed.passkeys[0]!.createdAt).toBe(1700000000000);

    const badRename = await worker.fetch(new Request("https://auth.example/me/passkeys/dGVzdC1jcmVkLTE", {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   " }),
    }), testEnv);
    expect(badRename.status).toBe(400);

    const renameRes = await worker.fetch(new Request("https://auth.example/me/passkeys/dGVzdC1jcmVkLTE", {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "iPhone 16" }),
    }), testEnv);
    expect(renameRes.status).toBe(200);
    expect((await renameRes.json()) as { name: string }).toMatchObject({ ok: true, name: "iPhone 16" });

    const delRes = await worker.fetch(new Request("https://auth.example/me/passkeys/dGVzdC1jcmVkLTE", {
      method: "DELETE",
      headers,
    }), testEnv);
    expect(delRes.status).toBe(200);

    const afterRes = await worker.fetch(new Request("https://auth.example/me/passkeys", { headers }), testEnv);
    const after = (await afterRes.json()) as { passkeys: unknown[] };
    expect(after.passkeys).toHaveLength(0);
  });
});
