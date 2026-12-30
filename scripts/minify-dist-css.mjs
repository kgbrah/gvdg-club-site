import { readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { transform } from "lightningcss";

// Minify top-level CSS files inside the Pages build artifact without touching
// the readable stylesheets checked into the repository root.
const [directory] = process.argv.slice(2);
if (!directory) {
  throw new Error("Usage: node scripts/minify-dist-css.mjs <artifact-directory>");
}

const root = resolve(directory);
const files = (await readdir(root, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name.endsWith(".css"))
  .map((entry) => entry.name)
  .sort();

if (!files.length) throw new Error("No CSS files found in the deploy artifact");

let rawTotal = 0;
let minTotal = 0;

await Promise.all(files.map(async (filename) => {
  const path = resolve(root, filename);
  const code = await readFile(path);
  const result = transform({
    filename,
    code,
    minify: true,
    errorRecovery: false,
  });
  if (result.warnings.length) {
    throw new Error(`CSS minify warnings in ${filename}: ${result.warnings.map((w) => w.message).join("; ")}`);
  }
  rawTotal += code.length;
  minTotal += result.code.length;
  await writeFile(path, result.code);
}));

const saved = rawTotal - minTotal;
const pct = rawTotal ? ((saved / rawTotal) * 100).toFixed(1) : "0.0";
console.log(`Minified ${files.length} CSS files: ${rawTotal} B -> ${minTotal} B (saved ${saved} B, ${pct}%).`);
