import { dateYear, easternYear } from "./season-page-model.js";

function num(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatToPar(value) {
  const n = num(value);
  if (n == null) return "";
  const rounded = Math.round(n);
  return rounded === 0 ? "E" : rounded > 0 ? `+${rounded}` : String(rounded);
}

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function courseNameOf(row) {
  const direct = String(row?.course_name || row?.course || "").trim();
  if (direct) return direct;
  const label = String(row?.label || "").trim();
  if (label && label.includes(" - ")) return label.split(" - ")[0].trim();
  return "";
}

function rowTimestamp(row) {
  const raw = row?.event_date || row?.finalized_at || row?.created_at || row?.date || "";
  const ms = Date.parse(String(raw));
  return Number.isNaN(ms) ? 0 : ms;
}

function collectYearsFromArray(rows, picker, out) {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    const yr = dateYear(picker(row));
    if (yr != null && Number.isInteger(yr) && yr >= 2000 && yr <= 2100) out.add(yr);
  }
}

export function availableWrappedYears({ results = [], casual = [], ratings = null } = {}) {
  const years = new Set();
  collectYearsFromArray(results, (r) => r?.event_date || r?.created_at, years);
  collectYearsFromArray(casual, (r) => r?.finalized_at || r?.created_at, years);
  collectYearsFromArray(ratings?.competitive?.rounds, (r) => r?.date, years);
  collectYearsFromArray(ratings?.casual?.rounds, (r) => r?.date, years);
  return [...years].sort((a, b) => b - a);
}

function defaultWrappedYear(years, currentYear, results, casual) {
  if (!years.length) return null;
  const prevYear = currentYear - 1;
  if (years.includes(prevYear)) return prevYear;
  const prior = years.find((y) => y < currentYear);
  if (prior != null) return prior;
  if (years.includes(currentYear)) {
    const count =
      (Array.isArray(results) ? results.filter((r) => dateYear(r?.event_date || r?.created_at) === currentYear).length : 0) +
      (Array.isArray(casual) ? casual.filter((r) => dateYear(r?.finalized_at || r?.created_at) === currentYear).length : 0);
    if (count >= 3) return currentYear;
  }
  return null;
}

function pickBestRound(rows) {
  let best = null;
  for (const row of rows) {
    const toPar = num(row?.to_par);
    const total = num(row?.total);
    const rating = num(row?.rating);
    if (toPar == null && total == null && rating == null) continue;
    const candidate = {
      label: String(row?.event_name || row?.course_name || row?.label || "Club round").trim() || "Club round",
      toPar,
      total,
      rating: rating != null ? Math.round(rating) : null,
      date: String(row?.event_date || row?.finalized_at || row?.date || "").slice(0, 10),
    };
    if (!best) { best = candidate; continue; }
    if (candidate.toPar != null && best.toPar != null && candidate.toPar !== best.toPar) {
      if (candidate.toPar < best.toPar) best = candidate;
      continue;
    }
    if (candidate.toPar != null && best.toPar == null) { best = candidate; continue; }
    if (candidate.rating != null && best.rating != null && candidate.rating !== best.rating) {
      if (candidate.rating > best.rating) best = candidate;
      continue;
    }
    if (candidate.total != null && best.total != null && candidate.total < best.total) {
      best = candidate;
    }
  }
  return best;
}

function pickFavoriteCourse(rows) {
  const counts = new Map();
  for (const row of rows) {
    const name = courseNameOf(row);
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  let best = null;
  for (const [name, count] of counts.entries()) {
    if (!best || count > best.count || (count === best.count && name.localeCompare(best.name) < 0)) {
      best = { name, count };
    }
  }
  return best;
}

function computeRatingDelta(sortedRated) {
  if (sortedRated.length < 2) return null;
  if (sortedRated.length >= 4) {
    const span = Math.min(3, Math.floor(sortedRated.length / 2));
    const early = sortedRated.slice(0, span).reduce((s, r) => s + r.rating, 0) / span;
    const late = sortedRated.slice(-span).reduce((s, r) => s + r.rating, 0) / span;
    return Math.round(late - early);
  }
  return Math.round(sortedRated[sortedRated.length - 1].rating - sortedRated[0].rating);
}

export function buildSeasonWrapped({
  results = [],
  casual = [],
  ratings = null,
  memberName = "",
  pdgaNo = "",
  now = new Date(),
  targetYear = null,
} = {}) {
  const currentYear = easternYear(now);
  const availableYears = availableWrappedYears({ results, casual, ratings });
  const requested = num(targetYear);
  const year = requested != null && availableYears.includes(Math.round(requested))
    ? Math.round(requested)
    : defaultWrappedYear(availableYears, currentYear, results, casual);
  if (year == null) return null;

  const eventRows = (Array.isArray(results) ? results : []).filter((r) => dateYear(r?.event_date || r?.created_at) === year);
  const casualRows = (Array.isArray(casual) ? casual : []).filter((r) => dateYear(r?.finalized_at || r?.created_at) === year);
  const compRated = (Array.isArray(ratings?.competitive?.rounds) ? ratings.competitive.rounds : [])
    .filter((r) => dateYear(r?.date) === year && num(r?.rating) != null)
    .map((r) => ({ rating: num(r.rating), sort: rowTimestamp(r) }))
    .sort((a, b) => a.sort - b.sort);

  const eventRounds = eventRows.length;
  const casualRounds = casualRows.length;
  const totalRounds = eventRounds + casualRounds;
  const allRows = [...eventRows, ...casualRows];
  if (!totalRounds && !compRated.length) return null;

  const places = eventRows.map((r) => num(r?.place)).filter((p) => p != null && p >= 1).sort((a, b) => a - b);
  const wins = places.filter((p) => p === 1).length;
  const podiums = places.filter((p) => p <= 3).length;
  const bestFinish = places.length ? places[0] : null;
  const bestRound = pickBestRound(allRows);
  const ratingValues = compRated.map((r) => r.rating);
  const avgRating = ratingValues.length
    ? Math.round(ratingValues.reduce((s, v) => s + v, 0) / ratingValues.length)
    : null;
  const peakRating = ratingValues.length ? Math.round(Math.max(...ratingValues)) : null;
  const ratingDelta = computeRatingDelta(compRated);
  const favoriteCourse = pickFavoriteCourse(allRows);

  const name = String(memberName || "Club Member").trim() || "Club Member";
  const cleanPdga = String(pdgaNo || "").replace(/\D/g, "");
  const headline = `${year} Season Wrapped`;
  const taglineParts = [];
  if (wins > 0) taglineParts.push(`${wins} win${wins === 1 ? "" : "s"}`);
  else if (podiums > 0) taglineParts.push(`${podiums} podium${podiums === 1 ? "" : "s"}`);
  if (totalRounds > 0) taglineParts.push(`${totalRounds} round${totalRounds === 1 ? "" : "s"}`);
  if (ratingDelta != null && ratingDelta !== 0) {
    taglineParts.push(`${ratingDelta > 0 ? "+" : ""}${ratingDelta} rating trend`);
  }
  const tagline = taglineParts.length
    ? `${name}: ${taglineParts.join(" · ")}`
    : `${name}'s ${year} season on Greenville Disc Golf Club`;

  return {
    year,
    availableYears,
    memberName: name,
    pdgaNo: cleanPdga,
    eventRounds,
    casualRounds,
    totalRounds,
    wins,
    podiums,
    bestFinish,
    bestRound,
    avgRating,
    peakRating,
    ratedRounds: compRated.length,
    ratingDelta,
    favoriteCourse,
    headline,
    tagline,
  };
}

/** Public-safe share card payload (strict allow-list: zero emails, phones, PINs, or wallet data). */
export function seasonWrappedSharePost(wrapped) {
  if (!wrapped || typeof wrapped !== "object" || !wrapped.year) return null;
  const highlights = [];
  if (wrapped.totalRounds > 0) {
    highlights.push({ label: "Rounds", value: `${wrapped.totalRounds} (${wrapped.eventRounds} ev)` });
  }
  if (wrapped.wins > 0) {
    highlights.push({ label: "Wins", value: `${wrapped.wins} (${wrapped.podiums} pod)` });
  } else if (wrapped.bestFinish != null) {
    highlights.push({ label: "Best Finish", value: ordinal(wrapped.bestFinish) });
  }
  if (wrapped.peakRating != null && highlights.length < 3) {
    const delta = wrapped.ratingDelta != null && wrapped.ratingDelta !== 0
      ? ` (${wrapped.ratingDelta > 0 ? "+" : ""}${wrapped.ratingDelta})`
      : "";
    highlights.push({ label: "Peak Rating", value: `${wrapped.peakRating}${delta}` });
  }
  if (wrapped.bestRound && highlights.length < 3) {
    const score = formatToPar(wrapped.bestRound.toPar) || (wrapped.bestRound.total != null ? String(wrapped.bestRound.total) : "");
    if (score) highlights.push({ label: "Best Round", value: score });
  }
  if (wrapped.favoriteCourse && highlights.length < 3) {
    highlights.push({ label: "Home Course", value: wrapped.favoriteCourse.name });
  }

  const name = String(wrapped.memberName || "Club Member").trim() || "Club Member";
  const slugBase = wrapped.pdgaNo ? `wrapped-${wrapped.year}-${wrapped.pdgaNo}` : `wrapped-${wrapped.year}-${name}`;
  return {
    slug: slugBase.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60),
    category: "season_wrapped",
    headline: `${name} · ${wrapped.year} Season`,
    dek: wrapped.tagline || `${name}'s ${wrapped.year} Greenville Disc Golf Club highlights`,
    highlights: highlights.slice(0, 3),
    publishedAt: `${wrapped.year}-12-31`,
    visibility: "public",
    footerLabel: `${wrapped.year} Season Wrapped`,
    shareUrl: "gvdg-members.html#season",
  };
}
