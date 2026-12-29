-- Audit safety, payment hardening, D1 member preferences, sheet import rollback, and atomic rate limits.

-- Prevent duplicate capture references across registrations (partial unique index ignores NULLs).
CREATE UNIQUE INDEX IF NOT EXISTS idx_registrations_payment_ref
  ON registrations(payment_ref)
  WHERE payment_ref IS NOT NULL;

-- Persist server-quoted PayPal order amount and order ID at create-order so capture verifies the exact quoted total.
ALTER TABLE registrations ADD COLUMN quoted_total_cents INTEGER;
ALTER TABLE registrations ADD COLUMN paypal_order_id TEXT;

-- Persist PayPal capture ID on store orders to support reconciliation and refunds.
ALTER TABLE store_orders ADD COLUMN paypal_capture_id TEXT;

-- Move high-frequency member preferences (dashboard theme, disc color) off Workers KV Free tier into D1.
CREATE TABLE IF NOT EXISTS member_preferences (
  member_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (member_id, kind)
);

-- Snapshots for Google Sheets bulk imports so admins can undo/revert a bad import batch.
CREATE TABLE IF NOT EXISTS sheet_import_batches (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  summary TEXT,
  snapshot_json TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now')),
  reverted_at TEXT,
  reverted_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_sheet_import_batches_applied ON sheet_import_batches(applied_at DESC);

-- Atomic D1 rate-limit & lockout buckets (eliminates KV get-then-put race conditions and KV write quota pressure).
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_expires ON rate_limits(expires_at);
