import { computePlaysLikeFt } from "./hole-elevation.js";
import { headingDeg } from "./hole-map-model.js";

const METERS_TO_FT = 3.28084;

function normalizeMoldKey(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

// Flight numbers: [speed, glide, turn, fade] for common disc golf molds.
export const DISC_FLIGHT_DB = Object.freeze({
  // Innova
  aviar: [2, 3, 0, 1],
  aviar3: [3, 2, 0, 2],
  pig: [4, 1, 0, 3],
  rhyno: [2, 1, 0, 3],
  toro: [4, 2, 1, 3],
  invader: [3, 2, 0, 1],
  wombat3: [5, 6, -1, 0],
  roc: [4, 4, 0, 3],
  roc3: [5, 4, 0, 3],
  mako3: [5, 5, 0, 0],
  gator3: [5, 2, 0, 3],
  leopard: [6, 5, -2, 1],
  leopard3: [7, 5, -2, 1],
  teebird: [7, 5, 0, 2],
  teebird3: [8, 4, 0, 2],
  eagle: [7, 4, -1, 3],
  valkyrie: [9, 4, -2, 2],
  sidewinder: [9, 5, -3, 1],
  thunderbird: [9, 5, 0, 2],
  firebird: [9, 3, 0, 4],
  beast: [10, 5, -2, 2],
  orc: [10, 4, -1, 3],
  wraith: [11, 5, -1, 3],
  mamba: [11, 6, -5, 1],
  destroyer: [12, 5, -1, 3],
  tern: [12, 6, -3, 2],
  boss: [13, 5, -1, 3],
  shryke: [13, 6, -2, 2],
  katana: [13, 5, -3, 3],
  corvette: [14, 6, -1, 2],
  // Discraft
  luna: [3, 3, 0, 3],
  zone: [4, 3, 0, 3],
  zoneos: [4, 2, 1, 5],
  challenger: [2, 3, 0, 2],
  fierce: [3, 4, -2, 0],
  bangergt: [2, 3, 0, 1],
  magnet: [2, 3, -1, 1],
  kratos: [3, 3, 0, 3],
  buzzz: [5, 4, -1, 1],
  buzzzss: [5, 4, -2, 1],
  comet: [4, 5, -2, 1],
  meteor: [5, 5, -3, 1],
  sol: [4, 5, -3, 0],
  archer: [5, 4, -4, 1],
  stalker: [7, 5, -1, 2],
  passion: [8, 5, -1, 1],
  athena: [7, 5, 0, 2],
  mantis: [8, 4, -2, 2],
  heat: [9, 6, -3, 1],
  undertaker: [9, 5, -1, 2],
  raptor: [9, 4, 0, 3],
  predator: [9, 4, 1, 4],
  avengerss: [10, 5, -3, 1],
  vulture: [10, 5, 0, 2],
  anax: [10, 6, 0, 3],
  drive: [11, 5, -1, 2],
  scorch: [11, 6, -2, 2],
  zeus: [12, 5, -1, 3],
  force: [12, 5, 0, 3],
  hades: [12, 6, -3, 2],
  crank: [13, 5, -2, 2],
  nuke: [13, 5, -1, 3],
  nukess: [13, 5, -3, 3],
  // Dynamic Discs
  judge: [2, 4, 0, 1],
  warden: [2, 4, 0, 0.5],
  deputy: [3, 4, -1.5, 0],
  truth: [5, 5, -1, 1],
  emactruth: [5, 5, 0, 2],
  maverick: [7, 4, -1.5, 2],
  escape: [9, 5, -1, 2],
  felon: [9, 3, 0.5, 4],
  getaway: [9, 5, -0.5, 3],
  vandal: [9, 5, -1.5, 2],
  trespass: [12, 5, -0.5, 3],
  raider: [13, 5, -0.5, 2.5],
  enforcer: [12, 4, 0.5, 4],
  // Latitude 64
  pure: [3, 3, -1, 1],
  dagger: [2, 5, 0, 1],
  compass: [5, 5, 0, 1],
  fuse: [5, 6, -1, 0],
  river: [7, 7, -1, 1],
  explorer: [7, 5, 0, 2],
  diamond: [8, 6, -3, 1],
  saint: [9, 7, -1, 2],
  saintpro: [8, 5, -0.5, 2],
  grace: [11, 6, -1, 2],
  musket: [10, 5, -0.5, 2],
  sapphire: [10, 6, -2, 1.5],
  ballista: [14, 5, -1, 3],
  ballistapro: [14, 4, 0, 3],
  // Westside
  harp: [4, 3, 0, 3],
  warship: [5, 6, 0, 1],
  tursas: [5, 5, -2, 1],
  underworld: [7, 6, -3, 1],
  stag: [8, 6, -1, 2],
  hatchet: [9, 6, -2, 1],
  sword: [12, 5, -0.5, 2],
  // Discmania
  p2: [2, 3, 0, 1],
  logic: [3, 3, 0, 1],
  tactic: [4, 2, 0, 3],
  md3: [5, 5, 0, 1],
  method: [5, 5, 0, 3],
  origin: [5, 5, -1, 1],
  fd: [7, 6, 0, 1],
  essence: [8, 6, -2, 1],
  instinct: [7, 5, 0, 2],
  cd: [9, 5, -1, 2],
  pd: [10, 4, 0, 3],
  dd3: [12, 5, -1, 3],
  // MVP / Axiom / Streamline
  atom: [3, 3, 0, 1],
  envy: [3, 3, 0, 2],
  proxy: [3, 3, -1, 0.5],
  glitch: [1, 7, 0, 0],
  entropy: [4, 3, 0, 3],
  hex: [5, 5, -1, 1],
  reactor: [5, 5, -0.5, 1.5],
  pyro: [5, 4, 0, 2.5],
  paradox: [5, 4, -4, 0],
  crave: [6.5, 5, -1, 1],
  servo: [6.5, 5, -1, 2],
  rhythm: [7, 5, -2, 1],
  drift: [7, 5, -2, 1],
  volt: [8, 5, -0.5, 2],
  insanity: [9, 5, -2, 1.5],
  tesla: [9, 5, -1, 2],
  fireball: [9, 3.5, 0, 3.5],
  inertia: [9, 5, -2, 2],
  lift: [9, 5, -2, 1.5],
  wave: [11, 5, -2, 2],
  trace: [11, 5, -1, 2],
  photon: [11, 5, -1, 2.5],
  timelapse: [12, 5, -1, 3],
  octane: [13, 5, -1, 2],
  // Kastaplast
  berg: [1, 1, 0, 2],
  reko: [3, 3, 0, 1],
  kaxe: [6, 4, 0, 3],
  kaxez: [6, 5, 0, 2],
  lots: [9, 5, -1, 2],
  falk: [9, 6, -2, 1],
  stal: [9, 4, 0, 3],
  grym: [13, 5, -2, 2],
  // Others
  wizard: [2, 3, 0, 2],
  pa3: [3, 4, 0, 1],
  a3: [4, 4, 0, 3],
  m4: [5, 5, -1, 1],
  f5: [7, 5, -2, 1],
  emperor: [12, 5, -1, 2.5],
  pharaoh: [13, 6, -1, 2],
  pathfinder: [5, 5, 0, 1],
  votum: [7, 5, 0, 3],
  mantra: [9, 6, -2, 1],
  popcorn: [3, 3, 0, 1],
});

const SPEED_BASE_FT = Object.freeze({
  1: 140,
  2: 185,
  3: 215,
  4: 235,
  5: 265,
  6: 290,
  7: 315,
  8: 335,
  9: 355,
  10: 375,
  11: 395,
  12: 415,
  13: 430,
  14: 445,
});

function discRecord(entry) {
  if (!entry || typeof entry !== "object") return null;
  const record = entry.record && typeof entry.record === "object" ? entry.record : entry;
  return {
    id: entry.id || record.id || null,
    brand: String(record.brand || "").trim(),
    model: String(record.model || "").trim(),
    plastic: String(record.plastic || "").trim(),
    weightGrams: Number.isFinite(Number(record.weightGrams)) ? Number(record.weightGrams) : null,
    notes: String(record.notes || "").trim(),
    inBag: record.inBag !== false,
    archived: record.archived === true,
  };
}

export function discFlightNumbers(disc) {
  const rec = discRecord(disc);
  if (!rec) return null;
  const key = normalizeMoldKey(rec.model);
  if (key && Object.hasOwn(DISC_FLIGHT_DB, key)) {
    return DISC_FLIGHT_DB[key];
  }
  const notes = rec.notes.toLowerCase();
  let speed = 7;
  if (/putt|approach|wedge/.test(notes)) speed = 3;
  else if (/mid/.test(notes)) speed = 5;
  else if (/fairway|control/.test(notes)) speed = 7;
  else if (/distance|driver|bomber/.test(notes)) speed = 11;
  let turn = -1;
  let fade = 2;
  if (/overstable|beef|meathook|hyzer|wind/.test(notes)) { turn = 0; fade = 3; }
  else if (/understable|flippy|turnover|roller/.test(notes)) { turn = -2.5; fade = 1; }
  else if (/straight|neutral/.test(notes)) { turn = -0.5; fade = 1; }
  return [speed, 5, turn, fade];
}

export function relativeWindForShot({ from, to, windFromDeg, windSpeedMph }) {
  const speed = Number(windSpeedMph);
  if (!Number.isFinite(speed) || speed < 2) {
    return { headwindMph: 0, crosswindMph: 0, speedMph: Number.isFinite(speed) ? Math.round(speed) : 0, kind: "calm", label: "Calm" };
  }
  const windDeg = Number(windFromDeg);
  if (!from || !to || !Number.isFinite(from.lat) || !Number.isFinite(from.lng)
    || !Number.isFinite(to.lat) || !Number.isFinite(to.lng) || !Number.isFinite(windDeg)) {
    return { headwindMph: 0, crosswindMph: 0, speedMph: Math.round(speed), kind: "crosswind", label: `${Math.round(speed)} mph wind` };
  }
  const shotDeg = headingDeg(from, to);
  const diffRad = ((windDeg - shotDeg) * Math.PI) / 180;
  // Positive = blowing into the thrower's face (headwind); negative = tailwind.
  const headwindMph = Math.round(Math.cos(diffRad) * speed);
  // Positive = blowing from the right toward the left.
  const crosswindMph = Math.round(Math.sin(diffRad) * speed);

  let kind = "crosswind";
  let label = `${Math.round(speed)} mph crosswind`;
  if (Math.abs(headwindMph) >= Math.abs(crosswindMph) && Math.abs(headwindMph) >= 2) {
    if (headwindMph > 0) {
      kind = "headwind";
      label = `${headwindMph} mph headwind`;
    } else {
      kind = "tailwind";
      label = `${Math.abs(headwindMph)} mph tailwind`;
    }
  } else if (Math.abs(crosswindMph) >= 2) {
    label = `${Math.abs(crosswindMph)} mph ${crosswindMph > 0 ? "R→L" : "L→R"} crosswind`;
  }
  return { headwindMph, crosswindMph, speedMph: Math.round(speed), kind, label };
}

function estimatedRangeFt(flight) {
  const speed = Math.min(14, Math.max(1, Math.round(flight[0])));
  return SPEED_BASE_FT[speed] || 315;
}

function personalDistanceMap(throwGroups) {
  const byDisc = new Map();
  for (const row of Array.isArray(throwGroups) ? throwGroups : []) {
    if (!row || !row.discId) continue;
    const avgM = Number(row.averageMeters);
    const maxM = Number(row.farthestMeters);
    const count = Number(row.throws) || 0;
    if (!Number.isFinite(avgM) || avgM <= 0) continue;
    const current = byDisc.get(row.discId);
    if (!current || count > current.count) {
      byDisc.set(row.discId, {
        avgFt: Math.round(avgM * METERS_TO_FT),
        maxFt: Number.isFinite(maxM) && maxM > 0 ? Math.round(maxM * METERS_TO_FT) : Math.round(avgM * METERS_TO_FT),
        count,
      });
    }
  }
  return byDisc;
}

export function recommendBagDiscs({ discs, throwGroups, distanceFt, elevationDeltaFt = null, wind = null, limit = 3 }) {
  const dist = Number(distanceFt);
  if (!Number.isFinite(dist) || dist <= 0) {
    return { distanceFt: null, playsLikeFt: null, effectiveFt: null, wind: wind || null, picks: [] };
  }
  const playsLikeFt = computePlaysLikeFt(dist, elevationDeltaFt);
  const baseFt = playsLikeFt ?? Math.round(dist);
  const hw = wind && Number.isFinite(wind.headwindMph) ? wind.headwindMph : 0;
  const windAdjFt = hw > 0 ? Math.round(hw * 2.5) : Math.round(hw * 1.5);
  const effectiveFt = Math.max(30, baseFt + windAdjFt);

  const personal = personalDistanceMap(throwGroups);
  const candidates = [];
  for (const raw of Array.isArray(discs) ? discs : []) {
    const disc = discRecord(raw);
    if (!disc || !disc.model || !disc.inBag || disc.archived) continue;
    const flight = discFlightNumbers(disc) || [7, 5, -1, 2];
    const [speed, glide, turn, fade] = flight;
    const stability = fade + turn; // positive = overstable, negative = understable
    const stats = disc.id ? personal.get(disc.id) || null : null;
    const targetFt = stats ? stats.avgFt : estimatedRangeFt(flight);

    // Distance mismatch penalty (smooth curve; slightly prefer discs that reach slightly past target).
    const diff = targetFt - effectiveFt;
    const distPenalty = diff < 0 ? Math.abs(diff) * 1.15 : diff * 0.75;
    let score = 100 - distPenalty * 0.45;
    const reasons = [];

    if (stats) {
      score += 8;
      reasons.push(`Avg ${stats.avgFt} ft (${stats.count} logged)`);
    } else if (Math.abs(diff) <= 30) {
      reasons.push(`Stock ~${targetFt} ft slot`);
    }

    if (hw >= 6) {
      if (stability >= 2) { score += 14; reasons.push("Holds line in headwind"); }
      else if (turn <= -2) { score -= 18; reasons.push("May turn in headwind"); }
    } else if (hw <= -6) {
      if (glide >= 5 && stability <= 1.5) { score += 10; reasons.push("Extra carry in tailwind"); }
      else if (stability >= 3.5) { score -= 8; }
    } else if (Math.abs(stability) <= 1.5) {
      score += 4;
      if (!reasons.length) reasons.push("Controlled neutral flight");
    }

    if (effectiveFt <= 120 && speed <= 4) {
      score += 18;
      if (!reasons.length) reasons.push("Touch approach slot");
    } else if (effectiveFt > 340 && speed >= 10) {
      score += 6;
    }

    const label = [disc.plastic, disc.model].filter(Boolean).join(" ") || disc.model;
    candidates.push({
      id: disc.id,
      brand: disc.brand,
      model: disc.model,
      plastic: disc.plastic,
      label,
      flight: `${speed} | ${glide} | ${turn} | ${fade}`,
      flightNumbers: flight,
      personalAvgFt: stats ? stats.avgFt : null,
      reason: reasons[0] || `Fits ~${effectiveFt} ft`,
      score: Math.round(score * 10) / 10,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return {
    distanceFt: Math.round(dist),
    playsLikeFt,
    effectiveFt,
    wind: wind || null,
    picks: candidates.slice(0, Math.max(1, limit)),
  };
}
