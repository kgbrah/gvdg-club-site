import { contrastRatio, hexToRgb, rgb, rgbToHex } from "./dashboard-theme-color.js";

import { TOKEN_KEYS } from "./dashboard-theme-palette.js";

import { glassCssVars, glassIsOn, sanitizeTheme } from "./dashboard-theme-schema.js";

export const THEME_STORAGE_PREFIX = "gvdg_dashboard_theme:";

export function themeStorageKey(memberId) {
  return `${THEME_STORAGE_PREFIX}${memberId || "anon"}`;
}

export function readStoredTheme(storage, memberId) {
  try {
    const raw = storage?.getItem?.(themeStorageKey(memberId));
    return raw ? sanitizeTheme(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeStoredTheme(storage, memberId, theme) {
  const safe = sanitizeTheme(theme);
  const key = themeStorageKey(memberId);
  try {
    if (!safe) {
      storage?.removeItem?.(key);
      return null;
    }
    storage?.setItem?.(key, JSON.stringify(safe));
  } catch {
    // Quota / private-mode failures must not block painting or remote persist.
  }
  return safe;
}

export function clearStoredTheme(storage, memberId) {
  try {
    storage?.removeItem?.(themeStorageKey(memberId));
  } catch {
    // ignore
  }
}

// Glass needs the wallpaper to show through, so its scrim is lighter than the default one.
function wallpaperImage(theme, glass = false) {
  if (!theme?.wallpaper) return "";
  const dark = theme.mode === "dark";
  // Glass off keeps main's scrim, tinted with the theme background. Glass on uses a NEUTRAL, light scrim
  // (ink in dark, white in light) so the photo stays vivid and in its own colours around and behind the panels;
  // readability is handled by the panel fill alpha and blur, not by darkening the page.
  const bg = glass ? (dark ? rgb(10, 12, 18) : rgb(255, 255, 255)) : (hexToRgb(theme.tokens["bg-primary"]) || (dark ? rgb(8, 10, 18) : rgb(248, 248, 252)));
  const start = dark ? (glass ? 0.4 : 0.68) : (glass ? 0.32 : 0.86);
  const end = dark ? (glass ? 0.58 : 0.78) : (glass ? 0.55 : 0.93);
  const scrim = `linear-gradient(rgba(${bg.r}, ${bg.g}, ${bg.b}, ${start}), rgba(${bg.r}, ${bg.g}, ${bg.b}, ${end}))`;
  return `${scrim}, url("${theme.wallpaper}")`;
}

function themePage(root) {
  const body = root?.ownerDocument?.body;
  return body && body !== root ? body : null;
}

// Member/scorer top bar and dock follow a custom theme: map its tokens onto the --member-chrome-* variables.
const CHROME_VARS = ["--member-round-title", "--member-round-bg", "--member-round-edge", "--member-round-scrim", "--member-round-hover", "--member-round-ink", "--member-round-subtle", "--member-round-live", "--member-round-cta", "--member-round-cta-ink",
  "--member-chrome-bg", "--member-chrome-line", "--member-chrome-hover", "--member-chrome-ink", "--member-chrome-focus"];
function paintChromeOn(el, theme) {
  const t = theme.tokens;
  el.style.setProperty("--member-chrome-bg", t["bg-secondary"] || t["bg-primary"]);
  el.style.setProperty("--member-chrome-line", t["border-color"]);
  el.style.setProperty("--member-chrome-hover", t["bg-tertiary"]);
  el.style.setProperty("--member-chrome-ink", t["text-primary"]);
  el.style.setProperty("--member-chrome-focus", t.primary);
  // The "Start/Continue a round" hero: a primary-tinted theme surface, theme text, CTA in the primary colour.
  const bg = `color-mix(in srgb, ${t["bg-secondary"]} 82%, ${t.primary})`;
  const cta = hexToRgb(t.primary);
  const ctaInk = ["#0a0f1c", "#ffffff"].reduce((best, c) => (contrastRatio(cta || { r: 128, g: 128, b: 128 }, hexToRgb(c)) > contrastRatio(cta || { r: 128, g: 128, b: 128 }, hexToRgb(best)) ? c : best));
  el.style.setProperty("--member-round-title", t["text-primary"]);
  el.style.setProperty("--member-round-bg", bg);
  el.style.setProperty("--member-round-scrim", `color-mix(in srgb, ${bg} 93%, transparent)`);
  el.style.setProperty("--member-round-edge", `color-mix(in srgb, ${bg} 55%, transparent)`);
  el.style.setProperty("--member-round-hover", t.primary);
  el.style.setProperty("--member-round-ink", t["text-primary"]);
  el.style.setProperty("--member-round-subtle", t["text-secondary"]);
  el.style.setProperty("--member-round-live", t.primary);
  el.style.setProperty("--member-round-cta", t.primary);
  el.style.setProperty("--member-round-cta-ink", ctaInk);
}

function clearThemeOn(el) {
  if (!el?.style) return;
  for (const key of TOKEN_KEYS) el.style.removeProperty(`--${key}`);
  el.style.removeProperty("--player-theme-image");
  el.style.removeProperty("--player-theme-footer");
  el.style.removeProperty("--player-theme-link");
  el.style.removeProperty("--player-theme-image-glass");
  el.style.removeProperty("--glass-alpha");
  el.style.removeProperty("--glass-blur");
  for (const name of CHROME_VARS) el.style.removeProperty(name);
  el.classList?.remove?.("player-theme-active", "player-theme-page", "player-theme-glass");
}

// Over see-through glass the secondary/muted text steps move a little further from the surface (towards white
// in dark, ink in light), so small grey labels keep WCAG AA over a bright photo. Hue and primary text are the theme's.
function glassTextToken(theme, key) {
  const value = theme.tokens[key];
  const from = hexToRgb(value);
  if (!from || !glassIsOn(theme.glass)) return value;
  const to = theme.mode === "dark" ? { r: 255, g: 255, b: 255 } : { r: 10, g: 12, b: 18 };
  const mix = (a, b) => Math.round(a + (b - a) * 0.4);
  return rgbToHex({ r: mix(from.r, to.r), g: mix(from.g, to.g), b: mix(from.b, to.b) });
}

function paintGlassOn(el, theme) {
  const vars = glassCssVars(theme.glass);
  for (const [name, value] of Object.entries(vars)) el.style.setProperty(name, value);
  const image = glassIsOn(theme.glass) ? wallpaperImage(theme, true) : "";
  if (image) el.style.setProperty("--player-theme-image-glass", image);
  else el.style.removeProperty("--player-theme-image-glass");
  if (glassIsOn(theme.glass)) el.classList?.add?.("player-theme-glass");
  else el.classList?.remove?.("player-theme-glass");
}

function paintThemeOn(el, theme) {
  if (!el?.style) return;
  paintGlassOn(el, theme);
  paintChromeOn(el, theme);
  for (const key of TOKEN_KEYS) el.style.setProperty(`--${key}`, theme.tokens[key]);
  for (const key of ["text-secondary", "text-muted"]) el.style.setProperty(`--${key}`, glassTextToken(theme, key));
  const image = wallpaperImage(theme);
  if (image) {
    el.style.setProperty("--player-theme-image", image);
    el.classList?.add?.("player-theme-active");
  } else {
    el.style.removeProperty("--player-theme-image");
    el.classList?.remove?.("player-theme-active");
  }
}

function paintPageOn(el, theme) {
  if (!el?.style) return;
  paintGlassOn(el, theme);
  paintChromeOn(el, theme);
  el.style.setProperty("--bg-primary", theme.tokens["bg-primary"]);
  el.style.setProperty("--text-primary", theme.tokens["text-primary"]);
  el.style.setProperty("--player-theme-footer", glassTextToken(theme, "text-muted"));
  el.style.setProperty("--player-theme-link", theme.tokens.primary);
  const image = wallpaperImage(theme);
  if (image) {
    el.style.setProperty("--player-theme-image", image);
    el.classList?.add?.("player-theme-active");
  } else {
    el.style.removeProperty("--player-theme-image");
    el.classList?.remove?.("player-theme-active");
  }
  el.classList?.add?.("player-theme-page");
}

export function applyDashboardTheme(theme, root) {
  if (!root || !root.style) return;
  const page = themePage(root);
  if (!theme) {
    clearThemeOn(root);
    clearThemeOn(page);
    return;
  }
  const safe = sanitizeTheme(theme);
  if (!safe) return;
  if (safe.glassOnly) {
    // Club default colors and forest wallpaper stay; only the glass variables and class are set.
    clearThemeOn(root);
    clearThemeOn(page);
    paintGlassOn(root, safe);
    if (page) paintGlassOn(page, safe);
    return;
  }
  paintThemeOn(root, safe);
  if (page) paintPageOn(page, safe);
  else root.classList?.add?.("player-theme-page");
}
