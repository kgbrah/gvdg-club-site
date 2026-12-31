// Shared WCAG AA structural accessibility audit + live public page inventory
// used by both local site-smoke-browser-qa.mjs and live-authed-drive.mjs.

export const PUBLIC_LIVE_DESTINATIONS = [
  { key: "home", file: "index.html", text: ["Greenville Disc Golf Club", "Our Courses"] },
  { key: "events", file: "events.html", text: ["Club events", "Leagues & Standings"] },
  { key: "pro-shop", file: "pro-shop.html", text: ["Pro Shop"] },
  { key: "lost-found", file: "lost-found.html", text: ["Lost & Found"] },
  { key: "ryder-cup", file: "ryder-cup.html", text: ["Ryder Cup"] },
  { key: "blog", file: "gvdg-blog.html", text: ["Club Blog"] },
  { key: "scoring-app", file: "scoring-app.html", text: ["Your game.", "Wallpaper. Color. Glass."] },
];

export function evaluateAccessibilityInDom() {
  const issues = [];
  const isHidden = (node) => {
    if (!node || node.nodeType !== 1) return true;
    if (node.closest("[hidden], [aria-hidden='true'], [inert]")) return true;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return true;
    const rect = node.getBoundingClientRect();
    return rect.width <= 0 && rect.height <= 0;
  };
  const labelFromIds = (raw) => String(raw || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent?.trim() || "")
    .filter(Boolean)
    .join(" ");
  const accessibleName = (node) => {
    const aria = (node.getAttribute("aria-label") || "").trim();
    if (aria) return aria;
    const labelledBy = labelFromIds(node.getAttribute("aria-labelledby"));
    if (labelledBy) return labelledBy;
    const title = (node.getAttribute("title") || "").trim();
    if (title) return title;
    const text = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (text) return text;
    const imgAlt = [...node.querySelectorAll("img[alt]")].map((img) => (img.getAttribute("alt") || "").trim()).filter(Boolean).join(" ");
    if (imgAlt) return imgAlt;
    const svgTitle = (node.querySelector("svg title")?.textContent || "").trim();
    if (svgTitle) return svgTitle;
    return "";
  };
  const describe = (node) => {
    const tag = node.tagName.toLowerCase();
    const id = node.id ? `#${node.id}` : "";
    const cls = typeof node.className === "string" && node.className.trim()
      ? "." + node.className.trim().split(/\s+/).slice(0, 2).join(".")
      : "";
    return `${tag}${id}${cls}`;
  };

  if (!(document.documentElement.getAttribute("lang") || "").trim()) {
    issues.push("a11y: missing <html lang>");
  }
  if (!(document.title || "").trim()) {
    issues.push("a11y: empty <title>");
  }
  const visibleMains = [...document.querySelectorAll("main, [role='main']")].filter((node) => !isHidden(node));
  if (!visibleMains.length) issues.push("a11y: missing visible <main> landmark");
  const visibleH1s = [...document.querySelectorAll("h1")].filter((node) => !isHidden(node));
  if (!visibleH1s.length) issues.push("a11y: missing visible <h1>");

  // Visible images must have an alt attribute (alt="" is valid for decorative images).
  const missingAlt = [...document.querySelectorAll("img")]
    .filter((img) => !isHidden(img) && !img.hasAttribute("alt"))
    .slice(0, 5)
    .map(describe);
  if (missingAlt.length) issues.push("a11y: img missing alt: " + missingAlt.join(", "));

  // Visible interactive controls must have an accessible name.
  const unnamedControls = [...document.querySelectorAll("button, a[href], [role='button']")]
    .filter((node) => !isHidden(node) && !accessibleName(node))
    .slice(0, 5)
    .map(describe);
  if (unnamedControls.length) issues.push("a11y: unnamed control: " + unnamedControls.join(", "));

  // Visible form controls must have an accessible label.
  const unlabeledInputs = [...document.querySelectorAll("input, select, textarea")]
    .filter((node) => {
      if (isHidden(node)) return false;
      const type = String(node.getAttribute("type") || "").toLowerCase();
      if (node.tagName === "INPUT" && (type === "hidden" || type === "submit" || type === "button" || type === "reset")) return false;
      if ((node.getAttribute("aria-label") || "").trim()) return false;
      if (labelFromIds(node.getAttribute("aria-labelledby"))) return false;
      if ((node.getAttribute("title") || "").trim()) return false;
      if (node.closest("label")) return false;
      if (node.id && document.querySelector(`label[for="${CSS.escape(node.id)}"]`)) return false;
      return true;
    })
    .slice(0, 5)
    .map(describe);
  if (unlabeledInputs.length) issues.push("a11y: unlabeled form control: " + unlabeledInputs.join(", "));

  // Visible elements must not share duplicate IDs.
  const seenIds = new Set();
  const dupIds = [];
  for (const node of document.querySelectorAll("[id]")) {
    const id = node.id;
    if (!id || isHidden(node)) continue;
    if (seenIds.has(id) && !dupIds.includes(id)) dupIds.push(id);
    seenIds.add(id);
  }
  if (dupIds.length) issues.push("a11y: duplicate visible id: " + dupIds.slice(0, 5).join(", "));

  // No nested interactive elements (<a> inside <button> or vice versa).
  const nested = [...document.querySelectorAll("a[href] a[href], a[href] button, button a[href], button button")]
    .filter((node) => !isHidden(node))
    .slice(0, 5)
    .map(describe);
  if (nested.length) issues.push("a11y: nested interactive: " + nested.join(", "));

  // No positive tabindex anti-patterns.
  const posTab = [...document.querySelectorAll("[tabindex]")]
    .filter((node) => !isHidden(node) && Number(node.getAttribute("tabindex")) > 0)
    .slice(0, 5)
    .map(describe);
  if (posTab.length) issues.push("a11y: positive tabindex: " + posTab.join(", "));

  return issues;
}

export async function auditPageAccessibility(page) {
  return page.evaluate(evaluateAccessibilityInDom);
}
