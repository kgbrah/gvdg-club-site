export const CADDIE_TAGS: readonly { id: string; label: string }[];
export const CADDIE_TAG_IDS: Set<string>;
export function caddieTagLabel(id: string): string;
export function sanitizeCaddieTags(raw: unknown): string[];
export function sanitizeCaddieNote(raw: unknown): string | null;
export function holeHasCaddieInfo(hole: unknown): boolean;
export function parseBulkHoleDistances(text: string, holeCount?: number): { updates: Map<number, number>; matched: number };
