import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("minify-dist-css.mjs shrinks copied CSS >= 15% and preserves modern CSS features", () => {
  const rootCss = readdirSync(".").filter((name) => name.endsWith(".css")).sort();
  assert.ok(rootCss.length > 0, "expected root CSS files");

  const tempDir = mkdtempSync(join(tmpdir(), "gvdg-css-min-"));
  try {
    let rawTotal = 0;
    const rawSizes = new Map();
    for (const name of rootCss) {
      copyFileSync(name, join(tempDir, name));
      const size = statSync(name).size;
      rawSizes.set(name, size);
      rawTotal += size;
    }

    execFileSync(process.execPath, ["scripts/minify-dist-css.mjs", tempDir], { stdio: "pipe" });

    let minTotal = 0;
    for (const name of rootCss) {
      minTotal += statSync(join(tempDir, name)).size;
      assert.equal(statSync(name).size, rawSizes.get(name), `source ${name} must not be modified`);
    }
    const savedPct = ((rawTotal - minTotal) / rawTotal) * 100;
    assert.ok(savedPct >= 15, `expected >= 15% savings, got ${savedPct.toFixed(1)}%`);

    const tokens = readFileSync(join(tempDir, "tokens.css"), "utf8");
    assert.match(tokens, /color-mix\(/);
    assert.match(tokens, /--accent/);

    for (const pageCss of ["index-page.css", "events-page.css", "members-base.css"]) {
      const minified = readFileSync(join(tempDir, pageCss), "utf8");
      assert.match(minified, /image-set\(/, `${pageCss} preserves image-set()`);
      assert.match(minified, /forest-bg\.webp/, `${pageCss} preserves forest-bg.webp`);
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("all Pages artifact builders run scripts/minify-dist-css.mjs", () => {
  for (const path of [
    ".github/workflows/deploy-staging.yml",
    "scripts/gvdg-deploy.sh",
    "scripts/gvdg-deploy-watchdog.sh",
  ]) {
    assert.match(readFileSync(path, "utf8"), /scripts\/minify-dist-css\.mjs/, `${path} must minify dist CSS`);
  }
});
