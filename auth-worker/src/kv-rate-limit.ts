import type { Env } from "./env.js";

type AtomicCounterStore = {
  increment?: (key: string, windowSec: number) => Promise<number>;
};

/**
 * Rate-limit counter. When `env.RATELIMIT` exposes atomic `increment()` (i.e. `D1KV` when
 * `RATELIMIT_BACKEND = "d1"`), increments in a single SQL upsert with no get-then-put race
 * and zero Workers KV writes. Falls back to `get()`/`put()` on standard KV bindings/mocks.
 */
export async function kvRateLimited(env: Env, key: string, limit: number, windowSec: number): Promise<boolean> {
  const store = env.RATELIMIT as unknown as AtomicCounterStore;
  if (typeof store?.increment === "function") {
    const count = await store.increment(key, windowSec);
    return count > limit;
  }
  const cur = parseInt((await env.RATELIMIT.get(key)) || "0", 10) || 0;
  if (cur >= limit) return true;
  await env.RATELIMIT.put(key, String(cur + 1), { expirationTtl: windowSec });
  return false;
}
