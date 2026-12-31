// PayPal Checkout (Orders v2) integration for event entry + add-ons. Credential-gated: the Worker only
// activates payments when PAYPAL_CLIENT_ID + PAYPAL_SECRET are configured; otherwise the club uses the
// manual "paid" flag (no payment downtime while waiting for credentials). The secret never leaves the
// Worker; the client-id is public (it goes in the frontend SDK URL). All amounts are computed and the
// capture is verified SERVER-SIDE — the client is never trusted for the amount.

export interface OwedConfig {
  entry_fee_cents?: number | null;
  division_entry_fees?: string | Record<string, number> | null;
  division_caps?: string | Record<string, number> | null;
  ctp_fee_cents?: number | null;
  ace_fee_cents?: number | null;
}

const BLOCKED_FEE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Parse a JSON string or object map of division -> non-negative integer entry fee cents. */
export function parseDivisionEntryFees(raw: unknown): Record<string, number> {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return {};
    try { obj = JSON.parse(raw); } catch { return {}; }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out: Record<string, number> = {};
  for (const [rawKey, rawValue] of Object.entries(obj as Record<string, unknown>)) {
    const key = String(rawKey || "").trim().slice(0, 40);
    if (!key || BLOCKED_FEE_KEYS.has(key.toLowerCase())) continue;
    const cents = typeof rawValue === "number" ? rawValue : typeof rawValue === "string" && rawValue.trim() !== "" ? Number(rawValue) : NaN;
    if (Number.isInteger(cents) && cents >= 0 && cents <= 10_000_000) out[key] = cents;
  }
  return out;
}

/** Resolve the base entry fee for a division (exact or case-insensitive override; falls back to entry_fee_cents). */
export function entryFeeForDivision(cfg: OwedConfig, division?: string | null): number {
  const defaultFee = Number.isInteger(cfg.entry_fee_cents) && (cfg.entry_fee_cents ?? 0) >= 0
    ? Number(cfg.entry_fee_cents)
    : Math.max(0, Number(cfg.entry_fee_cents) || 0);
  const name = String(division || "").trim();
  if (!name) return defaultFee;
  const fees = parseDivisionEntryFees(cfg.division_entry_fees);
  if (Object.prototype.hasOwnProperty.call(fees, name)) return fees[name]!;
  const lower = name.toLowerCase();
  for (const [key, cents] of Object.entries(fees)) {
    if (key.toLowerCase() === lower) return cents;
  }
  return defaultFee;
}

/** Parse a JSON string or object map of division -> positive integer player cap (1..500). */
export function parseDivisionCaps(raw: unknown): Record<string, number> {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return {};
    try { obj = JSON.parse(raw); } catch { return {}; }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out: Record<string, number> = {};
  for (const [rawKey, rawValue] of Object.entries(obj as Record<string, unknown>)) {
    const key = String(rawKey || "").trim().slice(0, 40);
    if (!key || BLOCKED_FEE_KEYS.has(key.toLowerCase())) continue;
    const cap = typeof rawValue === "number" ? rawValue : typeof rawValue === "string" && rawValue.trim() !== "" ? Number(rawValue) : NaN;
    if (Number.isInteger(cap) && cap >= 1 && cap <= 500) out[key] = cap;
  }
  return out;
}

/** Resolve the per-division player cap (exact or case-insensitive match), or null if uncapped. */
export function capForDivision(cfg: { division_caps?: string | Record<string, number> | null } | null | undefined, division?: string | null): number | null {
  const name = String(division || "").trim();
  if (!name || !cfg) return null;
  const caps = parseDivisionCaps(cfg.division_caps);
  if (Object.prototype.hasOwnProperty.call(caps, name)) return caps[name]!;
  const lower = name.toLowerCase();
  for (const [key, cap] of Object.entries(caps)) {
    if (key.toLowerCase() === lower) return cap;
  }
  return null;
}

/** Total a member owes for a registration, in cents: division entry fee (or default) + each opted-in add-on. */
export function computeOwed(cfg: OwedConfig, addons: { ctp?: boolean; ace?: boolean }, division?: string | null): number {
  let total = entryFeeForDivision(cfg, division);
  if (addons && addons.ctp && cfg.ctp_fee_cents) total += cfg.ctp_fee_cents;
  if (addons && addons.ace && cfg.ace_fee_cents) total += cfg.ace_fee_cents;
  return total;
}

/** PayPal REST API base. `override` (PAYPAL_API_BASE) is for local testing against a mock. */
export function paypalBase(env?: string, override?: string): string {
  if (override) return override.replace(/\/+$/, "");
  return env === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
}

export interface PayPalCreds {
  clientId: string;
  secret: string;
  base: string;
}

async function accessToken(c: PayPalCreds): Promise<string> {
  const res = await fetch(c.base + "/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(c.clientId + ":" + c.secret), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error("paypal_auth_" + res.status);
  return ((await res.json()) as { access_token: string }).access_token;
}

/** Create an order for `amountCents` (USD). Returns the PayPal order id for the frontend to approve. */
export async function createOrder(c: PayPalCreds, amountCents: number, description: string): Promise<string> {
  const token = await accessToken(c);
  const res = await fetch(c.base + "/v2/checkout/orders", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ intent: "CAPTURE", purchase_units: [{ amount: { currency_code: "USD", value: (amountCents / 100).toFixed(2) }, description }] }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error("paypal_create_" + res.status);
  return ((await res.json()) as { id: string }).id;
}

export class PayPalHttpError extends Error {
  readonly status: number;
  readonly issue: string | null;
  constructor(message: string, status: number, issue: string | null = null) {
    super(message);
    this.status = status;
    this.issue = issue;
  }
}

function parseOrderPayload(d: {
  status?: string;
  purchase_units?: { payments?: { captures?: { id?: string; status?: string; amount?: { value?: string; currency_code?: string } }[] } }[];
}): CaptureResult {
  const cap = d.purchase_units?.[0]?.payments?.captures?.[0];
  return {
    status: d.status ?? "",
    captureStatus: cap?.status ?? "",
    captureId: cap?.id ?? "",
    currency: cap?.amount?.currency_code ?? "",
    amountCents: Math.round(parseFloat(cap?.amount?.value || "0") * 100),
  };
}

/** Inspect an existing PayPal order (used to reconcile ORDER_ALREADY_CAPTURED retries safely). */
export async function getOrder(c: PayPalCreds, orderId: string): Promise<CaptureResult> {
  const token = await accessToken(c);
  const res = await fetch(c.base + "/v2/checkout/orders/" + encodeURIComponent(orderId), {
    method: "GET",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new PayPalHttpError("paypal_get_" + res.status, res.status);
  const d = (await res.json()) as Parameters<typeof parseOrderPayload>[0];
  return parseOrderPayload(d);
}

/** Capture an approved order. Returns the order status, the per-capture status (a COMPLETED order can
 *  still hold a PENDING eCheck capture), the currency, and the captured amount (cents). The caller must
 *  require order + capture both COMPLETED and the expected currency before treating it as paid. */
export async function captureOrder(
  c: PayPalCreds,
  orderId: string,
): Promise<CaptureResult> {
  const token = await accessToken(c);
  const res = await fetch(c.base + "/v2/checkout/orders/" + encodeURIComponent(orderId) + "/capture", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    let issue: string | null = null;
    try {
      const errBody = (await res.json()) as { details?: { issue?: string }[]; name?: string };
      issue = errBody.details?.[0]?.issue ?? errBody.name ?? null;
    } catch { /* non-JSON error body */ }
    if (issue === "ORDER_ALREADY_CAPTURED") {
      return getOrder(c, orderId);
    }
    throw new PayPalHttpError("paypal_capture_" + res.status, res.status, issue);
  }
  const d = (await res.json()) as Parameters<typeof parseOrderPayload>[0];
  return parseOrderPayload(d);
}

/** The settled-funds shape returned by {@link captureOrder}. */
export type CaptureResult = { status: string; captureStatus: string; currency: string; amountCents: number; captureId?: string };

/** The single source of truth for "is this PayPal capture safe to treat as paid?" — used by BOTH the
 *  pro-shop and event-registration money paths so they cannot drift. Requires the order AND the capture
 *  to be COMPLETED (a COMPLETED order can still carry a PENDING eCheck/bank capture — unsettled funds),
 *  the currency to be USD, and the captured amount to cover what is owed. */
export function isCaptureSettled(cap: CaptureResult, owedCents: number): boolean {
  return (
    cap.status === "COMPLETED" &&
    cap.captureStatus === "COMPLETED" &&
    cap.currency === "USD" &&
    cap.amountCents >= owedCents
  );
}
