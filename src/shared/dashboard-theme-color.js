export const HEX = /^#[0-9a-fA-F]{6}$/;

export function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(Number(value) || 0)));
}

export function rgb(r, g, b) {
  return { r: clampByte(r), g: clampByte(g), b: clampByte(b) };
}

export function rgbToHex({ r, g, b }) {
  return `#${[r, g, b].map((n) => clampByte(n).toString(16).padStart(2, "0")).join("")}`;
}

export function hexToRgb(hex) {
  if (!HEX.test(String(hex || ""))) return null;
  return rgb(
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  );
}

export function relativeLuminance({ r, g, b }) {
  const linear = (channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(a, b) {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  const hi = Math.max(first, second);
  const lo = Math.min(first, second);
  return (hi + 0.05) / (lo + 0.05);
}

export function contrastGrade(ratio) {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA large";
  return "fail";
}

export function saturation({ r, g, b }) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

function srgbToLinear(channel) {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value) {
  const encoded = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
  return clampByte(encoded * 255);
}

export function rgbToOklch({ r, g, b }) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const b2 = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(a, b2);
  let H = Math.atan2(b2, a) * (180 / Math.PI);
  if (H < 0) H += 360;
  return { l: L, c: C, h: H };
}

export function oklchToRgb({ l, c, h }) {
  const hue = ((h % 360) + 360) % 360 * (Math.PI / 180);
  const a = (c || 0) * Math.cos(hue);
  const b2 = (c || 0) * Math.sin(hue);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b2;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b2;
  const s_ = l - 0.0894841775 * a - 1.2914855480 * b2;
  const l3 = l_ ** 3;
  const m3 = m_ ** 3;
  const s3 = s_ ** 3;
  return rgb(
    linearToSrgb(+4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3),
    linearToSrgb(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3),
    linearToSrgb(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3),
  );
}

export function oklchHex(l, c, h) {
  return rgbToHex(oklchToRgb({ l, c, h }));
}

export function rgbToHsl({ r, g, b }) {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: lightness };
  const delta = max - min;
  const sat = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue = 0;
  if (max === red) hue = (green - blue) / delta + (green < blue ? 6 : 0);
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  return { h: hue / 6, s: sat, l: lightness };
}

function hueToRgb(p, q, t) {
  let tone = t;
  if (tone < 0) tone += 1;
  if (tone > 1) tone -= 1;
  if (tone < 1 / 6) return p + (q - p) * 6 * tone;
  if (tone < 1 / 2) return q;
  if (tone < 2 / 3) return p + (q - p) * (2 / 3 - tone) * 6;
  return p;
}

export function hslToRgb({ h, s, l }) {
  if (s === 0) {
    const value = Math.round(l * 255);
    return rgb(value, value, value);
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return rgb(
    hueToRgb(p, q, h + 1 / 3) * 255,
    hueToRgb(p, q, h) * 255,
    hueToRgb(p, q, h - 1 / 3) * 255,
  );
}

export function mix(a, b, amount) {
  return rgb(
    a.r + (b.r - a.r) * amount,
    a.g + (b.g - a.g) * amount,
    a.b + (b.b - a.b) * amount,
  );
}

export function shiftLightness(color, delta) {
  const lch = rgbToOklch(color);
  return oklchToRgb({ ...lch, l: Math.max(0, Math.min(1, lch.l + delta)) });
}

export function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

export function hueDistance(a, b) {
  const delta = Math.abs(a - b) % 360;
  return delta > 180 ? 360 - delta : delta;
}

export function pullHueToward(hue, target, strength) {
  const diff = ((target - hue + 540) % 360) - 180;
  return (hue + diff * strength + 360) % 360;
}

function channelRange(bucket, channel) {
  let min = 255;
  let max = 0;
  for (const color of bucket) {
    if (color[channel] < min) min = color[channel];
    if (color[channel] > max) max = color[channel];
  }
  return max - min;
}

function widestChannel(bucket) {
  const ranges = {
    r: channelRange(bucket, "r"),
    g: channelRange(bucket, "g"),
    b: channelRange(bucket, "b"),
  };
  if (ranges.g >= ranges.r && ranges.g >= ranges.b) return "g";
  if (ranges.b >= ranges.r && ranges.b >= ranges.g) return "b";
  return "r";
}

function averageColor(bucket) {
  if (!bucket.length) return rgb(0, 0, 0);
  const total = bucket.reduce((sum, color) => ({
    r: sum.r + color.r,
    g: sum.g + color.g,
    b: sum.b + color.b,
  }), { r: 0, g: 0, b: 0 });
  return rgb(total.r / bucket.length, total.g / bucket.length, total.b / bucket.length);
}

export function medianCut(pixels, maxColors = 16) {
  const source = Array.isArray(pixels) ? pixels.filter((color) => color && Number.isFinite(color.r)) : [];
  if (!source.length) return [];
  const buckets = [source.slice()];
  while (buckets.length < maxColors) {
    buckets.sort((left, right) => Math.max(
      channelRange(right, "r"),
      channelRange(right, "g"),
      channelRange(right, "b"),
    ) - Math.max(
      channelRange(left, "r"),
      channelRange(left, "g"),
      channelRange(left, "b"),
    ));
    const bucket = buckets.shift();
    if (!bucket || bucket.length < 2) {
      if (bucket?.length) buckets.unshift(bucket);
      break;
    }
    const channel = widestChannel(bucket);
    bucket.sort((left, right) => left[channel] - right[channel]);
    const mid = Math.floor(bucket.length / 2);
    buckets.push(bucket.slice(0, mid), bucket.slice(mid));
  }
  return buckets.map(averageColor);
}

export function samplePixels(data, width, height, target = 3600) {
  if (!data || !width || !height) return [];
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / target)));
  const pixels = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const index = (y * width + x) * 4;
      if ((data[index + 3] || 0) < 128) continue;
      pixels.push(rgb(data[index], data[index + 1], data[index + 2]));
    }
  }
  return pixels;
}

export function ensureContrast(foreground, background, minimum = 4.5) {
  if (contrastRatio(foreground, background) >= minimum) return foreground;
  const hue = rgbToOklch(foreground);
  const darken = relativeLuminance(background) >= 0.45;
  const tryDirection = (delta) => {
    let l = hue.l;
    for (let guard = 0; guard < 24; guard += 1) {
      l = clamp(l + delta, 0, 1);
      const candidate = oklchToRgb({ ...hue, l });
      if (contrastRatio(candidate, background) >= minimum) return candidate;
    }
    return null;
  };
  return tryDirection(darken ? -0.05 : 0.05)
    || tryDirection(darken ? 0.05 : -0.05)
    || (darken ? rgb(18, 18, 28) : rgb(246, 246, 250));
}

export function surfacesOf(tokens) {
  return ["bg-primary", "bg-secondary", "bg-tertiary"]
    .map((key) => hexToRgb(tokens[key]))
    .filter(Boolean);
}

export function ensureContrastOnSurfaces(foreground, backgrounds, minimum = 4.5) {
  let color = foreground;
  for (let pass = 0; pass < 4; pass += 1) {
    let ok = true;
    for (const background of backgrounds) {
      if (contrastRatio(color, background) < minimum) {
        color = ensureContrast(color, background, minimum);
        ok = false;
      }
    }
    if (ok) return color;
  }
  const paper = backgrounds[0];
  if (!paper) return foreground;
  if (backgrounds.every((background) => contrastRatio(color, background) >= minimum)) return color;
  if (contrastRatio(color, paper) >= minimum) return color;
  if (contrastRatio(foreground, paper) >= minimum) return foreground;
  return ensureContrast(foreground, paper, minimum);
}

export function surfacesCompatible(tokens, minimum = 4.5) {
  const backgrounds = surfacesOf(tokens);
  if (!backgrounds.length) return true;
  const white = rgb(246, 246, 250);
  const black = rgb(18, 18, 28);
  return backgrounds.every((background) => contrastRatio(white, background) >= minimum)
    || backgrounds.every((background) => contrastRatio(black, background) >= minimum);
}

export function migrateSurfaces(tokens, mode) {
  const paper = paperFrom(
    hexToRgb(tokens["bg-primary"]) || (mode === "light" ? rgb(248, 248, 252) : rgb(8, 10, 18)),
    mode,
  );
  const ink = inkFrom(
    hexToRgb(tokens["text-primary"])
      || hexToRgb(tokens["text-secondary"])
      || (mode === "light" ? rgb(18, 18, 28) : rgb(246, 246, 250)),
    paper,
    mode,
  );
  const card = mix(paper, ink, mode === "light" ? 0.06 : 0.1);
  const raised = mix(paper, ink, mode === "light" ? 0.11 : 0.16);
  return {
    ...tokens,
    "bg-primary": rgbToHex(paper),
    "bg-secondary": rgbToHex(card),
    "bg-tertiary": rgbToHex(raised),
    "border-color": rgbToHex(mix(paper, ink, 0.22)),
    "text-primary": rgbToHex(ink),
    "text-secondary": rgbToHex(mix(ink, paper, 0.22)),
    "text-tertiary": rgbToHex(mix(ink, paper, 0.45)),
    "text-muted": rgbToHex(mix(ink, paper, 0.32)),
  };
}

export function inkReadableOnPaper(tokens) {
  const foreground = hexToRgb(tokens?.["text-primary"]);
  const paper = hexToRgb(tokens?.["bg-primary"]);
  return Boolean(foreground && paper && contrastRatio(foreground, paper) >= 4.5);
}

export function paperFrom(background, mode) {
  let color = background;
  if (mode === "light") {
    let guard = 0;
    while (relativeLuminance(color) < 0.85 && guard < 16) {
      color = mix(color, rgb(255, 255, 255), 0.22);
      guard += 1;
    }
    return color;
  }
  let guard = 0;
  while (relativeLuminance(color) > 0.08 && guard < 16) {
    color = mix(color, rgb(10, 10, 16), 0.22);
    guard += 1;
  }
  return color;
}

export function pickBestForeground(candidates, background) {
  let best = candidates.find(Boolean) || rgb(246, 246, 250);
  let bestRatio = 0;
  for (const color of candidates) {
    if (!color) continue;
    const ratio = contrastRatio(color, background);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = color;
    }
  }
  return best;
}

export function inkFrom(foreground, background, mode) {
  let color = foreground;
  if (mode === "light") {
    let guard = 0;
    while (relativeLuminance(color) > 0.28 && contrastRatio(color, background) < 7 && guard < 16) {
      color = mix(color, rgb(16, 16, 24), 0.18);
      guard += 1;
    }
  } else {
    let guard = 0;
    while (relativeLuminance(color) < 0.72 && contrastRatio(color, background) < 7 && guard < 16) {
      color = mix(color, rgb(250, 250, 252), 0.18);
      guard += 1;
    }
  }
  return ensureContrast(color, background, 4.5);
}
