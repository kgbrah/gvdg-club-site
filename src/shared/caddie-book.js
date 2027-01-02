export const CADDIE_TAGS = [
  { id: "ob", label: "OB" },
  { id: "mando", label: "Mando" },
  { id: "drop_zone", label: "Drop zone" },
  { id: "water", label: "Water" },
  { id: "island", label: "Island" },
  { id: "hazard", label: "Hazard" },
  { id: "blind", label: "Blind pin" },
];

export const CADDIE_TAG_IDS = new Set(CADDIE_TAGS.map((tag) => tag.id));
const CADDIE_TAG_LABELS = new Map(CADDIE_TAGS.map((tag) => [tag.id, tag.label]));
const MAX_NOTE_LEN = 280;

export function caddieTagLabel(id) {
  return CADDIE_TAG_LABELS.get(String(id || "")) || String(id || "");
}

export function sanitizeCaddieTags(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const id = String(item || "").trim().toLowerCase();
    if (!CADDIE_TAG_IDS.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function sanitizeCaddieNote(raw) {
  if (typeof raw !== "string") return null;
  const clean = raw.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_LEN);
  return clean || null;
}

export function holeHasCaddieInfo(hole) {
  if (!hole || typeof hole !== "object") return false;
  const tags = sanitizeCaddieTags(hole.caddie_tags ?? hole.caddieTags);
  const note = sanitizeCaddieNote(hole.caddie_note ?? hole.caddieNote);
  return tags.length > 0 || Boolean(note);
}

/**
 * Parse pasted official tee-sign distances into holeNumber -> distanceFt.
 * Supports:
 * - "1: 297\n2: 345" or "Hole 1 - 297 ft"
 * - plain whitespace/comma-separated list "297 345 412 ..." (mapped sequentially to 1..holeCount)
 */
export function parseBulkHoleDistances(text, holeCount = 18) {
  const raw = String(text || "").trim();
  const updates = new Map();
  if (!raw) return { updates, matched: 0 };
  const limit = Math.max(1, Math.min(36, Number(holeCount) || 18));

  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let labeledHits = 0;
  for (const line of lines) {
    const match = /^(?:hole\s*#?\s*|h\s*)?(\d{1,2})\s*[:\-=)\t]\s*(\d{2,4})(?:\s*(?:ft|feet|'))?\b/i.exec(line);
    if (!match) continue;
    const hole = Number(match[1]);
    const ft = Math.round(Number(match[2]));
    if (hole >= 1 && hole <= limit && ft >= 30 && ft <= 2500) {
      updates.set(hole, ft);
      labeledHits += 1;
    }
  }

  if (labeledHits === 0) {
    const nums = raw
      .split(/[\s,;]+/)
      .map((tok) => tok.replace(/(?:ft|feet|')$/i, ""))
      .filter((tok) => /^\d{2,4}$/.test(tok))
      .map(Number)
      .filter((ft) => ft >= 30 && ft <= 2500);
    nums.slice(0, limit).forEach((ft, idx) => {
      updates.set(idx + 1, ft);
    });
  }

  return { updates, matched: updates.size };
}
