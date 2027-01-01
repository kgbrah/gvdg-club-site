// Zero-dependency ISO/IEC 18004 Byte-mode QR Code SVG encoder (Versions 1-6, Error Correction Level M).
// Supports up to 106 UTF-8 bytes — plenty for club event check-in URLs (offline-safe, zero external requests).

const VERSIONS = [
  { version: 1, size: 21, totalData: 16, blocks: 1, dataPerBlock: 16, ecPerBlock: 10, align: [], maxBytes: 14 },
  { version: 2, size: 25, totalData: 28, blocks: 1, dataPerBlock: 28, ecPerBlock: 16, align: [6, 18], maxBytes: 26 },
  { version: 3, size: 29, totalData: 44, blocks: 1, dataPerBlock: 44, ecPerBlock: 26, align: [6, 22], maxBytes: 42 },
  { version: 4, size: 33, totalData: 64, blocks: 2, dataPerBlock: 32, ecPerBlock: 18, align: [6, 26], maxBytes: 62 },
  { version: 5, size: 37, totalData: 86, blocks: 2, dataPerBlock: 43, ecPerBlock: 24, align: [6, 30], maxBytes: 84 },
  { version: 6, size: 41, totalData: 108, blocks: 4, dataPerBlock: 27, ecPerBlock: 16, align: [6, 34], maxBytes: 106 },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function polyMul(a, b) {
  const out = new Uint8Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) out[i + j] ^= gfMul(a[i], b[j]);
  }
  return out;
}

function rsGenerator(degree) {
  let g = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) g = polyMul(g, new Uint8Array([1, GF_EXP[i]]));
  return g;
}

function rsRemainder(data, ecCount) {
  const gen = rsGenerator(ecCount);
  const buf = new Uint8Array(data.length + ecCount);
  buf.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = buf[i];
    if (coef === 0) continue;
    for (let j = 1; j < gen.length; j++) buf[i + j] ^= gfMul(gen[j], coef);
  }
  return buf.slice(data.length);
}

function encodeCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const byte of bytes) pushBits(byte, 8);
  const maxBits = spec.totalData * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.totalData);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    data[idx++] = b;
  }
  let padToggle = 0;
  while (idx < spec.totalData) {
    data[idx++] = padToggle ? 0x11 : 0xec;
    padToggle ^= 1;
  }

  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const start = b * spec.dataPerBlock;
    const block = data.slice(start, start + spec.dataPerBlock);
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
  }

  const out = [];
  for (let i = 0; i < spec.dataPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(ecBlocks[b][i]);
  }
  return out;
}

function makeMatrix(size) {
  return Array.from({ length: size }, () => Array(size).fill(null));
}

function drawFinder(modules, reserved, row0, col0, size) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = row0 + dr;
      const c = col0 + dc;
      if (r < 0 || c < 0 || r >= size || c >= size) continue;
      const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const onRing = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
      const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      modules[r][c] = onRing || inCore ? 1 : 0;
      reserved[r][c] = true;
    }
  }
}

function drawAlignment(modules, reserved, cr, cc) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const onEdge = Math.abs(dr) === 2 || Math.abs(dc) === 2;
      const isCenter = dr === 0 && dc === 0;
      modules[cr + dr][cc + dc] = onEdge || isCenter ? 1 : 0;
      reserved[cr + dr][cc + dc] = true;
    }
  }
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

export function qrFormatBits(mask) {
  // EC Level M indicator is 00 (binary).
  const data = ((0b00 << 3) | (mask & 7)) << 10;
  let rem = data;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return (data | rem) ^ 0x5412;
}

function writeFormat(modules, size, mask) {
  const fmt = qrFormatBits(mask);
  const bit = (i) => (fmt >>> i) & 1;
  // Copy 1 around top-left finder (bit 14 MSB -> bit 0 LSB).
  for (let c = 0; c <= 5; c++) modules[8][c] = bit(14 - c);
  modules[8][7] = bit(8);
  modules[8][8] = bit(7);
  modules[7][8] = bit(6);
  for (let r = 5; r >= 0; r--) modules[r][8] = bit(r);
  // Copy 2 split bottom-left column and top-right row.
  for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = bit(14 - i);
  for (let i = 0; i < 8; i++) modules[8][size - 8 + i] = bit(7 - i);
}

function penaltyScore(modules, size) {
  let score = 0;
  const evalRun = (get) => {
    for (let i = 0; i < size; i++) {
      let runVal = get(i, 0);
      let runLen = 1;
      for (let j = 1; j < size; j++) {
        const v = get(i, j);
        if (v === runVal) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runVal = v;
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
  };
  evalRun((r, c) => modules[r][c]);
  evalRun((c, r) => modules[r][c]);

  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) score += 3;
    }
  }

  const checkFinderLike = (line) => {
    for (let i = 0; i <= size - 11; i++) {
      const a = line[i] && !line[i + 1] && line[i + 2] && line[i + 3] && line[i + 4] && !line[i + 5] && line[i + 6] && !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10];
      const b = !line[i] && !line[i + 1] && !line[i + 2] && !line[i + 3] && line[i + 4] && !line[i + 5] && line[i + 6] && line[i + 7] && line[i + 8] && !line[i + 9] && line[i + 10];
      if (a || b) score += 40;
    }
  };
  for (let r = 0; r < size; r++) checkFinderLike(modules[r]);
  for (let c = 0; c < size; c++) {
    const col = [];
    for (let r = 0; r < size; r++) col.push(modules[r][c]);
    checkFinderLike(col);
  }

  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (modules[r][c]) dark++;
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text ?? ""));
  const spec = VERSIONS.find((v) => bytes.length <= v.maxBytes);
  if (!spec) throw new RangeError(`QR input exceeds ${VERSIONS[VERSIONS.length - 1].maxBytes} UTF-8 bytes`);
  const { version, size } = spec;
  const codewords = encodeCodewords(bytes, spec);
  const dataBits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1);
  }

  const base = makeMatrix(size);
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));
  drawFinder(base, reserved, 0, 0, size);
  drawFinder(base, reserved, 0, size - 7, size);
  drawFinder(base, reserved, size - 7, 0, size);

  for (const r of spec.align) {
    for (const c of spec.align) {
      if (reserved[r][c]) continue;
      drawAlignment(base, reserved, r, c);
    }
  }
  for (let i = 8; i < size - 8; i++) {
    base[6][i] = i % 2 === 0 ? 1 : 0;
    base[i][6] = i % 2 === 0 ? 1 : 0;
    reserved[6][i] = true;
    reserved[i][6] = true;
  }
  // Dark module mandated by ISO/IEC 18004.
  base[4 * version + 9][8] = 1;
  reserved[4 * version + 9][8] = true;

  // Reserve format info cells.
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) reserved[8][size - 1 - i] = true;
  for (let i = 0; i < 7; i++) reserved[size - 1 - i][8] = true;

  // Place data bits in bottom-right zigzag columns skipping vertical timing column 6.
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        base[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
      }
    }
    upward = !upward;
  }

  let bestModules = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row, r) => row.map((v, c) => (reserved[r][c] ? v : (v ^ (maskBit(mask, r, c) ? 1 : 0)))));
    writeFormat(candidate, size, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestModules = candidate;
    }
  }
  return { version, size, modules: bestModules };
}

export function qrSvgData(text, { quietZone = 4 } = {}) {
  const { version, size, modules } = encodeQrMatrix(text);
  const q = Math.max(0, Math.floor(Number(quietZone) || 0));
  const total = size + q * 2;
  const segments = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) segments.push(`M${c + q},${r + q}h1v1h-1z`);
    }
  }
  return {
    version,
    size,
    quietZone: q,
    viewBox: `0 0 ${total} ${total}`,
    pathD: segments.join(""),
  };
}

export function eventCheckinUrl(eventId, origin = "https://gvdgclub.com") {
  const cleanOrigin = String(origin || "https://gvdgclub.com").trim().replace(/\/+$/, "");
  const safeOrigin = /^https?:\/\//i.test(cleanOrigin) ? cleanOrigin : "https://gvdgclub.com";
  return `${safeOrigin}/gvdg-members.html#events?event=${encodeURIComponent(String(eventId ?? "").trim())}`;
}
