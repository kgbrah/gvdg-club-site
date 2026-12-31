// Shared PDGA Competition Manual 2.01 / 2.05 / tier labels (pure ES module used by both public & admin bundles).

export const STANDARD_DIVISION_LIMITS = {
  MA2: 934,
  MA3: 899,
  MA4: 849,
  FA2: 824,
  FA3: 774,
  FA4: 724,
};

export const DIVISION_GROUPS = [
  {
    label: "Pro",
    options: [
      ["MPO", "MPO — Mixed Pro Open"],
      ["FPO", "FPO — Women's Pro Open"],
      ["MP40", "MP40 — Pro Masters 40+"],
      ["FP40", "FP40 — Women's Pro 40+"],
      ["MP50", "MP50 — Pro Masters 50+"],
      ["FP50", "FP50 — Women's Pro 50+"],
      ["MP55", "MP55 — Pro Masters 55+"],
      ["FP55", "FP55 — Women's Pro 55+"],
      ["MP60", "MP60 — Pro Masters 60+"],
      ["FP60", "FP60 — Women's Pro 60+"],
      ["MP65", "MP65 — Pro Masters 65+"],
      ["FP65", "FP65 — Women's Pro 65+"],
      ["MP70", "MP70 — Pro Masters 70+"],
      ["FP70", "FP70 — Women's Pro 70+"],
    ],
  },
  {
    label: "Amateur",
    options: [
      ["MA1", "MA1 — Mixed Amateur 1 (Advanced)"],
      ["FA1", "FA1 — Women's Amateur 1 (Advanced)"],
      ["MA2", "MA2 — Mixed Amateur 2 (Intermediate)"],
      ["FA2", "FA2 — Women's Amateur 2 (Intermediate)"],
      ["MA3", "MA3 — Mixed Amateur 3 (Recreational)"],
      ["FA3", "FA3 — Women's Amateur 3 (Recreational)"],
      ["MA4", "MA4 — Mixed Amateur 4 (Novice)"],
      ["FA4", "FA4 — Women's Amateur 4 (Novice)"],
      ["MA40", "MA40 — Amateur Masters 40+"],
      ["FA40", "FA40 — Women's Amateur 40+"],
      ["MA50", "MA50 — Amateur Masters 50+"],
      ["FA50", "FA50 — Women's Amateur 50+"],
      ["MA55", "MA55 — Amateur Masters 55+"],
      ["FA55", "FA55 — Women's Amateur 55+"],
      ["MA60", "MA60 — Amateur Masters 60+"],
      ["FA60", "FA60 — Women's Amateur 60+"],
      ["MA65", "MA65 — Amateur Masters 65+"],
      ["FA65", "FA65 — Women's Amateur 65+"],
      ["MA70", "MA70 — Amateur Masters 70+"],
      ["FA70", "FA70 — Women's Amateur 70+"],
    ],
  },
  {
    label: "Junior",
    options: [
      ["MJ18", "MJ18 — Mixed Junior ≤18"],
      ["FJ18", "FJ18 — Girls' Junior ≤18"],
      ["MJ15", "MJ15 — Mixed Junior ≤15"],
      ["FJ15", "FJ15 — Girls' Junior ≤15"],
      ["MJ12", "MJ12 — Mixed Junior ≤12"],
      ["FJ12", "FJ12 — Girls' Junior ≤12"],
      ["MJ10", "MJ10 — Mixed Junior ≤10"],
      ["FJ10", "FJ10 — Girls' Junior ≤10"],
      ["MJ08", "MJ08 — Mixed Junior ≤8"],
      ["FJ08", "FJ08 — Girls' Junior ≤8"],
      ["MJ06", "MJ06 — Mixed Junior ≤6"],
      ["FJ06", "FJ06 — Girls' Junior ≤6"],
    ],
  },
  {
    label: "Club / Casual",
    options: [
      ["Open", "Open"],
      ["Advanced", "Advanced"],
      ["Intermediate", "Intermediate"],
      ["Recreational", "Recreational"],
      ["Novice", "Novice"],
      ["Women", "Women"],
      ["Masters", "Masters"],
      ["Junior", "Junior"],
      ["Doubles", "Doubles"],
    ],
  },
];

export function isAmateurDivision(division) {
  const code = String(division || "").trim().toUpperCase();
  return /^[MF]A\d+$/.test(code) || /^[MF]J\d{1,2}$/.test(code);
}

export function formatPdgaTier(tier) {
  const code = String(tier || "").trim().toUpperCase();
  if (!code) return "";
  if (code === "L") return "PDGA League";
  if (code === "M") return "PDGA Major";
  if (code === "ES") return "Elite Series";
  if (code === "NT") return "National Tour";
  return `${code}-tier`;
}
