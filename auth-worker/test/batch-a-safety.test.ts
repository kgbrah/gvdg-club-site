import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/env.js";
import { putMember } from "../src/roster.js";
import { easternCalendarYear } from "../src/membership-year.js";
import { hashPin } from "../src/crypto.js";
import { signSession } from "../src/jwt.js";
import { reverseStoreOrder } from "../src/order-reversal.js";

const SECRET = "unit-test-secret-at-least-32-bytes-long!!";
const ORIGIN = "https://gvdgclub.com";

afterEach(() => vi.unstubAllGlobals());

function makeKV() {
  const m = new Map<string, string>();
  return {
    get: async (k: string) => (m.has(k) ? m.get(k)! : null),
    put: async (k: string, v: string) => void m.set(k, v),
    delete: async (k: string) => void m.delete(k),
    list: async ({ prefix = "" }: { prefix?: string } = {}) => ({
      keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

async function makeFullDb() {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const prepare = (sql: string) => {
    let bound: unknown[] = [];
    const stmt = {
      bind(...args: unknown[]) { bound = args; return stmt; },
      async all() { return { results: sqlite.prepare(sql).all(...(bound as never[])), success: true }; },
      async first() { return sqlite.prepare(sql).get(...(bound as never[])) ?? null; },
      async run() {
        const info = sqlite.prepare(sql).run(...(bound as never[]));
        return { results: [], success: true, meta: { changes: info.changes } };
      },
      _exec: () => {
        const info = sqlite.prepare(sql).run(...(bound as never[]));
        return { results: [], success: true, meta: { changes: info.changes } };
      },
    };
    return stmt;
  };
  return {
    raw: sqlite,
    prepare,
    async batch(stmts: Array<{ _exec?: () => unknown; run: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(s._exec ? s._exec() : await s.run());
      return out;
    },
  };
}

async function setupEnv(extra: Record<string, unknown> = {}) {
  const db = await makeFullDb();
  const roster = makeKV();
  const currentYear = easternCalendarYear();
  await putMember(roster as never, { memberId: "m_admin", name: "Admin", pdgaNo: "1", pinHash: await hashPin("4821"), mustChangePin: false, isAdmin: true, memberThroughYear: currentYear });
  await putMember(roster as never, { memberId: "m_p1", name: "Player One", pdgaNo: "1001", pinHash: await hashPin("4821"), mustChangePin: false, memberThroughYear: currentYear });
  await putMember(roster as never, { memberId: "m_p2", name: "Player Two", pdgaNo: "1002", pinHash: await hashPin("4821"), mustChangePin: false, memberThroughYear: currentYear });
  const env = {
    ROSTER: roster,
    RATELIMIT: makeKV(),
    DB: db,
    JWT_SECRET: SECRET,
    ALLOWED_ORIGINS: ORIGIN,
    SESSION_TTL_SEC: "900",
    ...extra,
  } as unknown as Env;
  const adminToken = await signSession({ sub: "m_admin", mustChangePin: false }, SECRET, 900);
  const p1Token = await signSession({ sub: "m_p1", mustChangePin: false }, SECRET, 900);
  const p2Token = await signSession({ sub: "m_p2", mustChangePin: false }, SECRET, 900);
  return { env, db, adminToken, p1Token, p2Token };
}

function req(path: string, method = "GET", token?: string, body?: unknown) {
  const headers: Record<string, string> = { Origin: ORIGIN };
  if (token) headers.authorization = "Bearer " + token;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request("https://w" + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

describe("Batch A P0 safety, money, and admin data-loss fixes", () => {
  it("C1: blocks destructive route fallthrough on malformed sub-resource deletes", async () => {
    const { env, db, adminToken } = await setupEnv();
    const course = (await (await worker.fetch(req("/admin/courses", "POST", adminToken, { name: "Meadowbrook" }), env)).json()) as { course: { id: number } };
    const layout = (await (await worker.fetch(req("/admin/layouts", "POST", adminToken, { course_id: course.course.id, name: "Main", holes: [{ hole: 1, par: 3 }] }), env)).json()) as { layout: { id: number } };
    const league = (await (await worker.fetch(req("/admin/leagues", "POST", adminToken, { name: "Sunday League" }), env)).json()) as { league: { id: number } };
    const ev = (await (await worker.fetch(req("/admin/events", "POST", adminToken, { name: "Weekly", type: "league_round", course_id: course.course.id, layout_id: layout.layout.id, league_id: league.league.id }), env)).json()) as { event: { id: number } };

    // Malformed sub-resource deletes MUST return 404 and leave parent records intact
    expect((await worker.fetch(req(`/admin/events/${ev.event.id}/ctps/undefined`, "DELETE", adminToken), env)).status).toBe(404);
    expect((await worker.fetch(req(`/admin/courses/${course.course.id}/positions`, "DELETE", adminToken), env)).status).toBe(404);
    expect((await worker.fetch(req(`/admin/leagues/${league.league.id}/nights`, "DELETE", adminToken), env)).status).toBe(404);
    expect((await worker.fetch(req(`/admin/layouts/${layout.layout.id}/extra`, "DELETE", adminToken), env)).status).toBe(404);

    expect(db.raw.prepare("SELECT id FROM events WHERE id = ?").get(ev.event.id)).toBeTruthy();
    expect(db.raw.prepare("SELECT id FROM courses WHERE id = ?").get(course.course.id)).toBeTruthy();
    expect(db.raw.prepare("SELECT id FROM leagues WHERE id = ?").get(league.league.id)).toBeTruthy();
    expect(db.raw.prepare("SELECT id FROM course_layouts WHERE id = ?").get(layout.layout.id)).toBeTruthy();
  });

  it("C1 + H6: guards event delete with paid entries and safely deletes referenced courses/layouts without 500 FK crashes", async () => {
    const { env, db, adminToken, p1Token } = await setupEnv();
    const course = (await (await worker.fetch(req("/admin/courses", "POST", adminToken, { name: "Cove" }), env)).json()) as { course: { id: number } };
    const layout = (await (await worker.fetch(req("/admin/layouts", "POST", adminToken, { course_id: course.course.id, name: "Short", holes: [{ hole: 1, par: 3 }] }), env)).json()) as { layout: { id: number } };
    const ev = (await (await worker.fetch(req("/admin/events", "POST", adminToken, { name: "Paid Event", type: "league_round", course_id: course.course.id, layout_id: layout.layout.id }), env)).json()) as { event: { id: number } };
    await worker.fetch(req(`/admin/events/${ev.event.id}/config`, "PUT", adminToken, { registration_open: true, entry_fee_cents: 1000 }), env);
    const reg = (await (await worker.fetch(req(`/events/${ev.event.id}/register`, "POST", p1Token, {}), env)).json()) as { registration: { id: number } };
    await worker.fetch(req(`/admin/events/${ev.event.id}/registrations/${reg.registration.id}`, "PATCH", adminToken, { paid_entry: true }), env);

    // Event with paid registration blocked unless ?force=1
    const blocked = await worker.fetch(req(`/admin/events/${ev.event.id}`, "DELETE", adminToken), env);
    expect(blocked.status).toBe(409);
    expect((await blocked.json() as { error: string }).error).toBe("event_has_data");

    // Course delete detaches events & layouts instead of crashing with 500 FK violation
    const delCourse = await worker.fetch(req(`/admin/courses/${course.course.id}`, "DELETE", adminToken), env);
    expect(delCourse.status).toBe(200);
    const evAfter = db.raw.prepare("SELECT course_id, layout_id FROM events WHERE id = ?").get(ev.event.id) as { course_id: number | null; layout_id: number | null };
    expect(evAfter).toEqual({ course_id: null, layout_id: null });

    // Force delete succeeds
    const forced = await worker.fetch(req(`/admin/events/${ev.event.id}?force=1`, "DELETE", adminToken), env);
    expect(forced.status).toBe(200);
  });

  it("C2: unmarking paid clears payment_ref so re-checkout works, and new registration does not reuse deleted reg wallet debit", async () => {
    const { env, db, adminToken, p1Token } = await setupEnv();
    const ev = (await (await worker.fetch(req("/admin/events", "POST", adminToken, { name: "Wallet Event", type: "league_round" }), env)).json()) as { event: { id: number } };
    await worker.fetch(req(`/admin/events/${ev.event.id}/config`, "PUT", adminToken, { registration_open: true, entry_fee_cents: 1000 }), env);
    // Give player $30 store credit
    db.raw.prepare("INSERT INTO wallet_transactions (member_id, member_name, amount_cents, transaction_type, source) VALUES ('m_p1', 'Player One', 3000, 'credit', 'admin')").run();

    const reg1 = (await (await worker.fetch(req(`/events/${ev.event.id}/register`, "POST", p1Token, {}), env)).json()) as { registration: { id: number } };
    const pay1 = await worker.fetch(req(`/events/${ev.event.id}/pay/wallet`, "POST", p1Token, {}), env);
    expect(pay1.status).toBe(201);

    // Admin deletes reg1 and player registers again (reg2) -> must NOT get free re-entry from reg1's debit
    await worker.fetch(req(`/admin/events/${ev.event.id}/registrations/${reg1.registration.id}`, "DELETE", adminToken), env);
    const reg2 = (await (await worker.fetch(req(`/events/${ev.event.id}/register`, "POST", p1Token, {}), env)).json()) as { registration: { id: number } };
    expect(reg2.registration.id).not.toBe(reg1.registration.id);
    const pay2 = await worker.fetch(req(`/events/${ev.event.id}/pay/wallet`, "POST", p1Token, {}), env);
    expect(pay2.status).toBe(201);

    // Admin unmarks reg2 unpaid -> payment_ref must be cleared so PayPal/wallet checkout is not bricked with 409 capture_in_progress
    await worker.fetch(req(`/admin/events/${ev.event.id}/registrations/${reg2.registration.id}`, "PATCH", adminToken, { paid_entry: false }), env);
    const rowAfterUnpay = db.raw.prepare("SELECT paid_entry, payment_ref FROM registrations WHERE id = ?").get(reg2.registration.id) as { paid_entry: number; payment_ref: string | null };
    expect(rowAfterUnpay).toEqual({ paid_entry: 0, payment_ref: null });
  });

  it("C3: Zelle spot hold prevents PayPal oversell after player marks Zelle sent, and ORDER_ALREADY_CAPTURED reconciles cleanly", async () => {
    const { env, db, adminToken, p1Token, p2Token } = await setupEnv({
      PAYPAL_CLIENT_ID: "cid",
      PAYPAL_SECRET: "sec",
      PAYPAL_API_BASE: "https://pp.test",
    });
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: { method?: string }) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) return Response.json({ access_token: "tok" });
      if (url.endsWith("/v2/checkout/orders")) return Response.json({ id: "ORD-RETRY" });
      if (url.endsWith("/ORD-RETRY/capture")) {
        return new Response(JSON.stringify({ name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }] }), { status: 422 });
      }
      if (url.endsWith("/ORD-RETRY") && init?.method === "GET") {
        return Response.json({
          status: "COMPLETED",
          purchase_units: [{ payments: { captures: [{ id: "CAP-1", status: "COMPLETED", amount: { currency_code: "USD", value: "25.00" } }] } }],
        });
      }
      return new Response(null, { status: 404 });
    }));

    const ev = (await (await worker.fetch(req("/admin/events", "POST", adminToken, { name: "Cap 1 Open", type: "tournament" }), env)).json()) as { event: { id: number } };
    await worker.fetch(req(`/admin/events/${ev.event.id}/config`, "PUT", adminToken, { registration_open: true, entry_fee_cents: 2500 }), env);
    db.raw.prepare("UPDATE event_config SET pdga_event_id = 99999, player_cap = 1, zelle_to = 'td@gvdg.test' WHERE event_id = ?").run(ev.event.id);

    // P1 registers, selects Zelle, marks Zelle sent -> holds the 1 spot!
    const r1 = await worker.fetch(req(`/events/${ev.event.id}/register`, "POST", p1Token, { division: "MPO" }), env);
    expect(r1.status).toBe(201);
    const z1 = await worker.fetch(req(`/events/${ev.event.id}/pay/zelle`, "POST", p1Token, {}), env);
    expect(z1.status).toBe(200);
    const zs = await worker.fetch(req(`/events/${ev.event.id}/pay/zelle/sent`, "POST", p1Token, {}), env);
    expect(zs.status).toBe(200);

    // P2 tries to register -> must go to waitlist because P1's Zelle holds the 1 spot!
    const r2 = (await (await worker.fetch(req(`/events/${ev.event.id}/register`, "POST", p2Token, { division: "MPO" }), env)).json()) as { registration: { waitlisted: number } };
    expect(r2.registration.waitlisted).toBe(1);

    // Now bump cap to 2 and test PayPal capture retry reconciling ORDER_ALREADY_CAPTURED via GET /orders/:id
    db.raw.prepare("UPDATE event_config SET player_cap = 2 WHERE event_id = ?").run(ev.event.id);
    db.raw.prepare("UPDATE registrations SET waitlisted = 0 WHERE event_id = ? AND member_id = 'm_p2'").run(ev.event.id);
    const ord = (await (await worker.fetch(req(`/events/${ev.event.id}/pay/create-order`, "POST", p2Token, {}), env)).json()) as { orderId: string };
    expect(ord.orderId).toBe("ORD-RETRY");
    const cap = await worker.fetch(req(`/events/${ev.event.id}/pay/capture`, "POST", p2Token, { orderId: "ORD-RETRY" }), env);
    expect(cap.status).toBe(200);
    expect(((await cap.json()) as { registration: { paid_entry: number } }).registration.paid_entry).toBe(1);
  });

  it("H5 + H7: order reversal retry completes refund/restock if already cancelled, and PATCH clears nullable fields", async () => {
    const { env, db, adminToken } = await setupEnv();
    const prod = (await (await worker.fetch(req("/admin/shop/products", "POST", adminToken, {
      name: "Destroyer", brand: "Innova", color: "Blue", weight_g: 175, price_cents: 2000, stock_qty: 2, description: "Stable",
    }), env)).json()) as { product: { id: number } };

    // H7: clearing nullable fields on PATCH works, while empty name is rejected with 400
    expect((await worker.fetch(req(`/admin/shop/products/${prod.product.id}`, "PATCH", adminToken, { name: "" }), env)).status).toBe(400);
    const cleared = (await (await worker.fetch(req(`/admin/shop/products/${prod.product.id}`, "PATCH", adminToken, { brand: null, color: null, weight_g: null, description: null }), env)).json()) as { product: Record<string, unknown> };
    expect(cleared.product.brand).toBeNull();
    expect(cleared.product.color).toBeNull();
    expect(cleared.product.weight_g).toBeNull();
    expect(cleared.product.description).toBeNull();

    // H5: Simulate a partial reversal where status='cancelled' already persisted, but restock & refund did NOT run yet
    const orderRow = db.raw.prepare(
      "INSERT INTO store_orders (member_id, member_name, total_cents, payment_method, status) VALUES ('m_p1', 'Player One', 2000, 'store_credit', 'cancelled') RETURNING id",
    ).get() as { id: number };
    db.raw.prepare(
      "INSERT INTO store_order_items (order_id, product_id, name_snapshot, price_cents, quantity) VALUES (?, ?, 'Destroyer', 2000, 1)",
    ).run(orderRow.id, prod.product.id);

    const rev = await reverseStoreOrder(env, orderRow.id, { by: "m_admin" });
    expect(rev.reversed).toBe(true);
    expect(rev.restocked).toBe(1);
    expect(rev.refund).toBe("store_credit");
    const stockAfter = db.raw.prepare("SELECT stock_qty FROM store_products WHERE id = ?").get(prod.product.id) as { stock_qty: number };
    expect(stockAfter.stock_qty).toBe(3);
    const bal = db.raw.prepare("SELECT SUM(amount_cents) AS s FROM wallet_transactions WHERE member_id = 'm_p1'").get() as { s: number };
    expect(bal.s).toBe(2000);

    // Calling again is a true no-op (no double restock or double refund)
    const rev2 = await reverseStoreOrder(env, orderRow.id, { by: "m_admin" });
    expect(rev2.reversed).toBe(false);
    expect(rev2.restocked).toBe(0);
    const bal2 = db.raw.prepare("SELECT SUM(amount_cents) AS s FROM wallet_transactions WHERE member_id = 'm_p1'").get() as { s: number };
    expect(bal2.s).toBe(2000);
  });
});
