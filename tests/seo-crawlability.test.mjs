import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(path, "utf8");

test("all 7 public content pages ship description, canonical, OG/Twitter tags, existing og:image, and valid JSON-LD", () => {
  const pages = [
    ["index.html", "SportsClub"],
    ["events.html", "CollectionPage"],
    ["pro-shop.html", "SportingGoodsStore"],
    ["lost-found.html", "CollectionPage"],
    ["ryder-cup.html", "CollectionPage"],
    ["gvdg-blog.html", "Blog"],
    ["scoring-app.html", "WebApplication"],
  ];

  for (const [file, expectedType] of pages) {
    const html = read(file);
    assert.match(html, /<meta name="description" content="[^"]+"/i, `${file} missing description`);
    assert.match(html, /<link rel="canonical" href="https:\/\/gvdgclub\.com\/[^"]*"/i, `${file} missing canonical`);
    assert.match(html, /<meta property="og:site_name" content="Greenville Disc Golf Club"/i, `${file} missing og:site_name`);
    assert.match(html, /<meta property="og:title" content="[^"]+"/i, `${file} missing og:title`);
    assert.match(html, /<meta property="og:description" content="[^"]+"/i, `${file} missing og:description`);
    assert.match(html, /<meta property="og:type" content="website"/i, `${file} missing og:type`);
    assert.match(html, /<meta property="og:url" content="https:\/\/gvdgclub\.com\/[^"]*"/i, `${file} missing og:url`);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image"/i, `${file} missing twitter:card`);
    assert.match(html, /<meta name="twitter:title" content="[^"]+"/i, `${file} missing twitter:title`);
    assert.match(html, /<meta name="twitter:description" content="[^"]+"/i, `${file} missing twitter:description`);

    const ogImageMatch = html.match(/<meta property="og:image" content="https:\/\/gvdgclub\.com\/([^"]+)"/i);
    assert.ok(ogImageMatch, `${file} missing og:image`);
    assert.ok(existsSync(ogImageMatch[1]), `${file} og:image missing on disk: ${ogImageMatch[1]}`);

    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
    assert.ok(ldMatch, `${file} missing JSON-LD`);
    const parsed = JSON.parse(ldMatch[1]);
    assert.equal(parsed["@context"], "https://schema.org", `${file} JSON-LD context`);
    assert.equal(parsed["@type"], expectedType, `${file} JSON-LD @type`);
  }
});

test("robots.txt allows public crawling, disallows internal pages, and points to sitemap.xml", () => {
  assert.ok(existsSync("robots.txt"), "robots.txt must exist");
  const robots = read("robots.txt");
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  for (const blocked of [
    "/admin.html",
    "/field-test.html",
    "/tee-sign-preview.html",
    "/design.html",
    "/design-field.html",
    "/design-night.html",
    "/404.html",
  ]) {
    assert.match(robots, new RegExp(`^Disallow: ${blocked.replace(".", "\\.")}$`, "m"));
  }
  assert.match(robots, /^Sitemap: https:\/\/gvdgclub\.com\/sitemap\.xml$/m);
});

test("sitemap.xml lists all 8 public indexable pages, excludes internal pages, and maps to real files", () => {
  assert.ok(existsSync("sitemap.xml"), "sitemap.xml must exist");
  const xml = read("sitemap.xml");
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /<\/urlset>\s*$/);

  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, [
    "https://gvdgclub.com/",
    "https://gvdgclub.com/events.html",
    "https://gvdgclub.com/scoring-app.html",
    "https://gvdgclub.com/pro-shop.html",
    "https://gvdgclub.com/lost-found.html",
    "https://gvdgclub.com/ryder-cup.html",
    "https://gvdgclub.com/gvdg-blog.html",
    "https://gvdgclub.com/score.html",
  ]);
  for (const loc of locs) {
    const pathname = new URL(loc).pathname;
    const localFile = pathname === "/" ? "index.html" : pathname.slice(1);
    assert.ok(existsSync(localFile), `sitemap URL does not resolve to a file: ${localFile}`);
  }
  for (const excluded of ["admin.html", "field-test.html", "design.html", "design-field.html", "design-night.html", "404.html", "tee-sign-preview.html"]) {
    assert.ok(!xml.includes(excluded), `sitemap must exclude ${excluded}`);
  }
});

test("deploy workflow and deploy scripts package robots.txt and sitemap.xml into .pages-dist", () => {
  for (const file of [
    ".github/workflows/deploy-staging.yml",
    "scripts/gvdg-deploy-watchdog.sh",
    "scripts/gvdg-deploy.sh",
  ]) {
    const content = read(file);
    assert.match(content, /robots\.txt\s+sitemap\.xml/, `${file} must copy robots.txt and sitemap.xml into .pages-dist`);
  }
});
