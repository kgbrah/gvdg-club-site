-- Admin audit trail: records sensitive admin mutations (member edits, PIN/passkey clears,
-- event/result overrides, wallet reversals, sheet reverts, workday changes, live scoring controls).
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  actor_id TEXT NOT NULL,
  actor_name TEXT,
  action TEXT NOT NULL,
  category TEXT NOT NULL,
  target_id TEXT,
  summary TEXT NOT NULL,
  meta_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_log(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_category ON admin_audit_log(category, id DESC);
