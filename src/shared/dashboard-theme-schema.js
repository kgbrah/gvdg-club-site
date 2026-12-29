import { PRESET_THEMES } from "./dashboard-theme-presets.js";

import { HEX, inkReadableOnPaper, migrateSurfaces, surfacesCompatible } from "./dashboard-theme-color.js";

import {
  THEME_MODES,
  TOKEN_KEYS,
  alignAnchors,
  applyAccentContrast,
  applyAdjustments,
  applyFillContrast,
  applyTextContrast,
  normalizeExtractMode,
  paletteFromPixels,
  sanitizeAdjustments,
  sanitizeHexList,
  tokensFromPalette,
} from "./dashboard-theme-palette.js";

export const WALLPAPER_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_WALLPAPER_CHARS = 280_000;

// Glass: how see-through (opacity, %) and how blurred (blur, px) raised surfaces are over the wallpaper.
// Off by default so nobody changes unless they opt in.
export const GLASS_LIMITS = {
  opacity: { min: 0, max: 60, step: 1, default: 0, label: "Glass", unit: "%" },
  blur: { min: 0, max: 24, step: 1, default: 0, label: "Blur", unit: "px" },
};
export const DEFAULT_GLASS = Object.freeze({ opacity: GLASS_LIMITS.opacity.default, blur: GLASS_LIMITS.blur.default });
export const GLASS_PRESETS = {
  off: { label: "Off", opacity: 0, blur: 0 },
  frosted: { label: "Frosted", opacity: 45, blur: 20 },
  clear: { label: "Clear", opacity: 60, blur: 10 },
};
export const GLASS_PRESET_KEYS = Object.keys(GLASS_PRESETS);

export function clampGlassValue(key, value) {
  const limit = GLASS_LIMITS[key];
  const n = Number(value);
  if (!limit || !Number.isFinite(n)) return limit ? limit.default : 0;
  return Math.max(limit.min, Math.min(limit.max, Math.round(n)));
}

export function sanitizeGlass(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_GLASS };
  return { opacity: clampGlassValue("opacity", raw.opacity), blur: clampGlassValue("blur", raw.blur) };
}

export function glassIsOn(glass) {
  const safe = sanitizeGlass(glass);
  return safe.opacity > 0 || safe.blur > 0;
}

// Returns the preset key matching these values, or "custom".
export function glassPresetFor(glass) {
  const safe = sanitizeGlass(glass);
  const hit = GLASS_PRESET_KEYS.find((key) => GLASS_PRESETS[key].opacity === safe.opacity && GLASS_PRESETS[key].blur === safe.blur);
  return hit || "custom";
}

export function glassCssVars(glass) {
  const safe = sanitizeGlass(glass);
  return { "--glass-alpha": `${safe.opacity}%`, "--glass-blur": `${safe.blur}px` };
}

export function buildTheme({
  pixels,
  mode = "dark",
  extractMode = "normal",
  wallpaper = null,
  adjustments,
  sourcePalette,
  preset = null,
  palette: editedPalette,
  glass,
} = {}) {
  const safeMode = THEME_MODES.includes(mode) ? mode : "dark";
  const safeExtract = normalizeExtractMode(extractMode);
  const safeAdjustments = sanitizeAdjustments(adjustments);
  const safePreset = preset && PRESET_THEMES[preset] ? preset : null;
  let source = sanitizeHexList(sourcePalette);
  if (pixels?.length) source = paletteFromPixels(pixels, safeExtract, safeMode);
  else if (safePreset) {
    source = PRESET_THEMES[safePreset].map((hex) => hex.toLowerCase());
  }
  if (source.length && !pixels?.length) source = alignAnchors(source, safeMode);
  if (source.length && source.length < 16) {
    const filled = source.slice();
    while (filled.length < 16) filled.push(filled[filled.length - 1]);
    source = filled;
  }
  if (!source.length) return null;
  const palette = editedPalette?.length === 16 && editedPalette.every((hex) => HEX.test(hex))
    ? editedPalette.map((hex) => hex.toLowerCase())
    : applyAdjustments(source, safeAdjustments);
  const tokens = tokensFromPalette(palette, safeMode);
  if (!tokens) return null;
  return {
    mode: safeMode,
    extractMode: safeExtract,
    preset: safePreset,
    adjustments: safeAdjustments,
    sourcePalette: source,
    palette,
    tokens,
    wallpaper: typeof wallpaper === "string" && WALLPAPER_RE.test(wallpaper) ? wallpaper : null,
    glass: sanitizeGlass(glass),
  };
}

// Glass without a custom theme: the palette stays the club default (nothing is painted from `tokens`,
// they only exist so older readers and the server see a well-formed theme). Off clears it entirely.
export function buildGlassOnlyTheme(glass, mode = "dark") {
  const base = buildTheme({ preset: Object.keys(PRESET_THEMES)[0], mode });
  if (!base) return null;
  return { ...base, preset: null, sourcePalette: [], palette: [], wallpaper: null, glass: sanitizeGlass(glass), glassOnly: true };
}

export function themeHasPalette(theme) {
  return Boolean(theme && !theme.glassOnly);
}

export function sanitizeTheme(raw) {
  if (!raw || typeof raw !== "object") return null;
  const mode = THEME_MODES.includes(raw.mode) ? raw.mode : "dark";
  const extractMode = normalizeExtractMode(raw.extractMode);
  const preset = raw.preset && PRESET_THEMES[raw.preset] ? raw.preset : null;
  const adjustments = sanitizeAdjustments(raw.adjustments);
  const palette = sanitizeHexList(raw.palette);
  const sourcePalette = sanitizeHexList(raw.sourcePalette);
  let tokens = {};
  if (raw.tokens && typeof raw.tokens === "object") {
    for (const key of TOKEN_KEYS) {
      const value = String(raw.tokens[key] || "").toLowerCase();
      if (HEX.test(value)) tokens[key] = value;
    }
  }
  if (palette.length >= 8) {
    const rebuilt = tokensFromPalette(palette, mode);
    if (!rebuilt) return null;
    tokens = rebuilt;
  } else {
    if (TOKEN_KEYS.some((key) => !tokens[key])) {
      const rebuilt = tokensFromPalette(palette.length ? palette : Object.values(tokens), mode);
      if (!rebuilt) return null;
      for (const key of TOKEN_KEYS) {
        if (!tokens[key]) tokens[key] = rebuilt[key];
      }
    }
    if (!surfacesCompatible(tokens)) tokens = migrateSurfaces(tokens, mode);
    Object.assign(tokens, applyAccentContrast(applyTextContrast(applyFillContrast(tokens))));
    if (!inkReadableOnPaper(tokens)) {
      tokens = migrateSurfaces(tokens, mode);
      Object.assign(tokens, applyAccentContrast(applyTextContrast(applyFillContrast(tokens))));
    }
  }
  if (!TOKEN_KEYS.every((key) => HEX.test(tokens[key] || ""))) return null;
  const wallpaper = typeof raw.wallpaper === "string" && WALLPAPER_RE.test(raw.wallpaper) && raw.wallpaper.length <= MAX_WALLPAPER_CHARS
    ? raw.wallpaper
    : null;
  const glass = sanitizeGlass(raw.glass);
  // A glass-only theme carries no palette of its own: colors stay the club default, only glass applies.
  const glassOnly = raw.glassOnly === true && !palette.length && !wallpaper && !preset;
  if (glassOnly) return { mode, extractMode, preset, adjustments, sourcePalette: [], palette, tokens, wallpaper, glass, glassOnly: true };
  if (!palette.length && !wallpaper && !preset) return { mode, extractMode, preset, adjustments, sourcePalette, palette, tokens, wallpaper, glass };
  return {
    mode,
    extractMode,
    preset,
    adjustments,
    sourcePalette: sourcePalette.length ? sourcePalette : palette.slice(),
    palette,
    tokens,
    wallpaper,
    glass,
  };
}

// A server that predates glass silently drops the field. When a remote theme has no usable `glass`,
// keep the glass the member already has locally instead of resetting it to Off.
export function sanitizeRemoteTheme(rawRemote, localGlass) {
  const safe = sanitizeTheme(rawRemote);
  if (!safe) return safe;
  const hasGlass = rawRemote && typeof rawRemote === "object" && rawRemote.glass && typeof rawRemote.glass === "object";
  if (!hasGlass && localGlass) safe.glass = sanitizeGlass(localGlass);
  return safe;
}
