// Pure social share card generator (1080x1080 PNG) and caption builder for public GVDG Blog recaps.

export const BLOG_CATEGORY_LABELS = {
  tournament: "Tournament",
  league_round: "Sunday Baggers",
  ryder_cup: "Ryder Cup",
  casual_round: "Casual Round",
  league_recap: "League Recap",
  scouting: "Player Scouting",
  event_results: "Final Results",
  season_wrapped: "Season Wrapped",
};

const DEFAULT_ORIGIN = "https://gvdgclub.com";

function cleanOrigin(origin) {
  const raw = String(origin || "").trim().replace(/\/+$/, "");
  if (!raw || !/^https?:\/\//i.test(raw)) return DEFAULT_ORIGIN;
  return raw;
}

export function blogShareUrl(post, origin = DEFAULT_ORIGIN) {
  const base = cleanOrigin(origin);
  if (post?.shareUrl) {
    try {
      const resolved = new URL(String(post.shareUrl), `${base}/`);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") return resolved.href;
    } catch {}
  }
  const slug = encodeURIComponent(String(post?.slug || "").trim());
  if (!slug) return `${base}/gvdg-blog.html`;
  return `${base}/gvdg-blog.html#story/${slug}`;
}

function formatToParCompact(value) {
  if (value == null || !Number.isFinite(Number(value))) return "";
  const n = Math.round(Number(value));
  return n === 0 ? "E" : n > 0 ? `+${n}` : String(n);
}

/** Public-safe share card payload for a member scouting report (strict allow-list: no emails, notes, or full writeup). */
export function scoutingSharePost(report) {
  if (!report || typeof report !== "object") return null;
  const name = String(report.memberName || "Club Member").trim() || "Club Member";
  const pdgaNo = report.pdgaNo != null && String(report.pdgaNo).trim() ? String(report.pdgaNo).trim() : "";
  const headline = String(report.headline || `${name} Scouting Report`).trim();
  const metrics = Array.isArray(report.metrics)
    ? report.metrics
      .filter((item) => item && item.label != null && item.value != null && String(item.label).trim() && String(item.value).trim())
      .slice(0, 3)
      .map((item) => ({ label: String(item.label).trim(), value: String(item.value).trim() }))
    : [];
  const dek = pdgaNo
    ? `PDGA #${pdgaNo} · Personal performance & club stat snapshot`
    : "Greenville Disc Golf Club performance snapshot";
  const slugBase = pdgaNo ? `scouting-${pdgaNo}` : `scouting-${name}`;
  return {
    slug: slugBase,
    category: "scouting",
    headline,
    dek,
    highlights: metrics,
    publishedAt: report.generatedAt ? String(report.generatedAt) : "",
    visibility: "public",
    footerLabel: "PDGA & Club Stats",
    shareUrl: "gvdg-blog.html#scouting",
  };
}

/** Public-safe share card payload for finalized event results. */
export function eventResultsSharePost(event, course, results) {
  if (!event || typeof event !== "object") return null;
  const list = Array.isArray(results) ? results.filter(Boolean) : [];
  const title = String(event.displayName || event.name || "Event Results").trim() || "Event Results";
  const courseName = course && course.name ? String(course.name).trim() : "";
  const fieldLabel = `${list.length} player${list.length === 1 ? "" : "s"} finished`;
  const dek = [courseName, fieldLabel].filter(Boolean).join(" · ");
  const putting = event.format === "putting";
  const isWeighted = Boolean(event.weightedPutting);
  const rankLabels = ["Winner", "2nd Place", "3rd Place"];
  const highlights = list.slice(0, 3).map((row, idx) => {
    const player = String(row.name || "Player").trim() || "Player";
    let stat = "";
    if (row.matchLabel) {
      stat = `${player} (${row.matchLabel})`;
    } else if (putting && row.total != null) {
      stat = `${player} (${row.total}${isWeighted ? " pts" : ""})`;
    } else {
      const tp = formatToParCompact(row.to_par);
      stat = tp ? `${player} (${tp})` : row.total != null ? `${player} (${row.total})` : player;
    }
    return { label: rankLabels[idx] || `#${idx + 1}`, value: stat };
  });
  if (list.length > 0 && list.length < 3) {
    highlights.push({ label: "Field", value: `${list.length} player${list.length === 1 ? "" : "s"}` });
  }
  const eventId = event.id != null ? String(event.id).trim() : "";
  return {
    slug: eventId ? `results-${eventId}` : `results-${title}`,
    category: "event_results",
    headline: title,
    dek,
    highlights: highlights.slice(0, 3),
    publishedAt: event.date ? String(event.date) : "",
    visibility: "public",
    footerLabel: "Official Event Results",
    shareUrl: eventId ? `events.html#event/${encodeURIComponent(eventId)}` : "events.html",
  };
}

export function shareCardFilename(post) {
  const base = String(post?.slug || post?.headline || "gvdg-recap")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${base || "gvdg-recap"}-share.png`;
}

export function buildBlogShareText(post, origin = DEFAULT_ORIGIN) {
  if (!post || post.visibility === "card") return "";
  const category = BLOG_CATEGORY_LABELS[post.category] || "Club Recap";
  const parts = [`${category}: ${String(post.headline || "Greenville Disc Golf Club Recap").trim()}`];
  const dek = String(post.dek || "").trim();
  if (dek) parts.push(dek);
  const pills = Array.isArray(post.highlights) ? post.highlights.slice(0, 3) : [];
  if (pills.length) {
    parts.push(pills.map((item) => `${item.label}: ${item.value}`).join(" | "));
  }
  parts.push(`Read more: ${blogShareUrl(post, origin)}`);
  return parts.join("\n\n");
}

export function wrapCanvasLines(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let current = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = current ? `${current} ${word}` : word;
    if (!current || ctx.measureText(next).width <= maxWidth) {
      current = next;
      continue;
    }
    lines.push(current);
    current = word;
    if (lines.length === maxLines - 1) {
      const rest = [current, ...words.slice(i + 1)].join(" ");
      let clipped = rest;
      while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
        clipped = clipped.slice(0, -1).trimEnd();
      }
      lines.push(clipped === rest ? rest : `${clipped}…`);
      return lines;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function readToken(name, fallback) {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

export function formatShareDate(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const dt = new Date(`${text}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) return text;
    return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  }
  const dt = new Date(text);
  if (Number.isNaN(dt.getTime())) return text.slice(0, 10);
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
}

export function renderBlogShareCanvas(post, { siteLabel = "gvdgclub.com", canvas = null } = {}) {
  const size = 1080;
  const target = canvas || document.createElement("canvas");
  target.width = size;
  target.height = size;
  const ctx = target.getContext("2d");
  if (!ctx) return target;

  const bgStart = readToken("--dark", "rgb(18, 28, 36)");
  const bgEnd = readToken("--footer-end", "rgb(12, 42, 46)");
  const accent = readToken("--accent", "rgb(244, 185, 66)");
  const primary = readToken("--primary-strong", "rgb(26, 127, 94)");
  const ink = "rgb(247, 250, 252)";
  const muted = "rgb(198, 211, 220)";
  const panel = "rgba(255, 255, 255, 0.08)";
  const line = "rgba(255, 255, 255, 0.18)";

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, bgStart);
  grad.addColorStop(1, bgEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle decorative glow rings.
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.arc(930, 140, 260, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(140, 960, 230, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Outer card frame.
  drawRoundedRect(ctx, 56, 56, size - 112, size - 112, 36);
  ctx.fillStyle = "rgba(10, 18, 26, 0.56)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = line;
  ctx.stroke();

  const left = 112;
  const maxWidth = size - left * 2;

  // Brand kicker bar.
  ctx.fillStyle = accent;
  ctx.fillRect(left, 118, 86, 6);
  ctx.font = "700 26px Archivo, system-ui, sans-serif";
  ctx.fillStyle = muted;
  ctx.textBaseline = "top";
  ctx.fillText("GREENVILLE DISC GOLF CLUB", left, 144);

  // Category pill + date.
  const catLabel = (BLOG_CATEGORY_LABELS[post?.category] || "Club Recap").toUpperCase();
  ctx.font = "800 24px Archivo, system-ui, sans-serif";
  const pillW = Math.min(maxWidth, ctx.measureText(catLabel).width + 48);
  drawRoundedRect(ctx, left, 214, pillW, 54, 27);
  ctx.fillStyle = post?.category === "ryder_cup" ? accent : primary;
  ctx.fill();
  ctx.fillStyle = post?.category === "ryder_cup" ? "rgb(20, 24, 28)" : ink;
  ctx.textBaseline = "middle";
  ctx.fillText(catLabel, left + 24, 241);

  const dateText = formatShareDate(post?.publishedAt);
  if (dateText) {
    ctx.font = "600 26px Archivo, system-ui, sans-serif";
    ctx.fillStyle = muted;
    ctx.textAlign = "right";
    ctx.fillText(dateText, size - left, 241);
    ctx.textAlign = "left";
  }

  // Headline.
  ctx.textBaseline = "top";
  ctx.fillStyle = ink;
  ctx.font = "800 62px Archivo, system-ui, sans-serif";
  const headlineLines = wrapCanvasLines(ctx, post?.headline || "Club Recap", maxWidth, 3);
  let y = 314;
  for (const lineText of headlineLines) {
    ctx.fillText(lineText, left, y);
    y += 74;
  }

  // Dek / summary.
  const dek = String(post?.dek || "").trim();
  if (dek) {
    y += 18;
    ctx.fillStyle = muted;
    ctx.font = "500 32px Archivo, system-ui, sans-serif";
    const dekLines = wrapCanvasLines(ctx, dek, maxWidth, 3);
    for (const lineText of dekLines) {
      ctx.fillText(lineText, left, y);
      y += 46;
    }
  }

  // Up to 3 highlight stat tiles.
  const pills = Array.isArray(post?.highlights) ? post.highlights.slice(0, 3) : [];
  if (pills.length) {
    const tileY = 696;
    const gap = 20;
    const tileW = (maxWidth - gap * (pills.length - 1)) / pills.length;
    const tileH = 148;
    pills.forEach((item, idx) => {
      const tx = left + idx * (tileW + gap);
      drawRoundedRect(ctx, tx, tileY, tileW, tileH, 22);
      ctx.fillStyle = panel;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = line;
      ctx.stroke();

      ctx.fillStyle = muted;
      ctx.font = "700 21px Archivo, system-ui, sans-serif";
      const labelLines = wrapCanvasLines(ctx, String(item.label || "").toUpperCase(), tileW - 36, 1);
      ctx.fillText(labelLines[0] || "", tx + 18, tileY + 28);

      ctx.fillStyle = ink;
      ctx.font = "800 38px Archivo, system-ui, sans-serif";
      const valLines = wrapCanvasLines(ctx, String(item.value || ""), tileW - 36, 1);
      ctx.fillText(valLines[0] || "", tx + 18, tileY + 72);
    });
  }

  // Footer.
  ctx.strokeStyle = line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(left, 896);
  ctx.lineTo(size - left, 896);
  ctx.stroke();

  ctx.fillStyle = muted;
  ctx.font = "600 26px Archivo, system-ui, sans-serif";
  ctx.fillText(String(post?.footerLabel || "Sports Desk Recap"), left, 922);

  ctx.fillStyle = accent;
  ctx.font = "800 28px Archivo, system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(siteLabel, size - left, 920);
  ctx.textAlign = "left";

  return target;
}

export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.toBlob !== "function") {
      reject(new Error("canvas_unavailable"));
      return;
    }
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("png_export_failed"));
    }, "image/png");
  });
}
