const FORMULA_PREFIX = /^[\t\r ]*[=+\-@]|^[\t\r]/;

/**
 * RFC 4180 CSV cell encoding with spreadsheet formula-injection neutralization.
 */
export function csvSafeCell(value) {
  let text = value == null ? "" : String(value);
  if (FORMULA_PREFIX.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const AUDIT_CSV_HEADERS = [
  "id",
  "created_at",
  "actor_id",
  "actor_name",
  "category",
  "action",
  "target_id",
  "summary",
];

/**
 * Convert admin audit log entries to a formula-safe RFC 4180 CSV string.
 */
export function auditEntriesToCsv(entries) {
  const rows = [AUDIT_CSV_HEADERS];
  for (const row of Array.isArray(entries) ? entries : []) {
    if (!row || typeof row !== "object") continue;
    rows.push([
      row.id ?? "",
      row.createdAt ?? row.created_at ?? "",
      row.actorId ?? row.actor_id ?? "",
      row.actorName ?? row.actor_name ?? "",
      row.category ?? "",
      row.action ?? "",
      row.targetId ?? row.target_id ?? "",
      row.summary ?? "",
    ]);
  }
  return rows.map((cols) => cols.map(csvSafeCell).join(",")).join("\r\n") + "\r\n";
}
