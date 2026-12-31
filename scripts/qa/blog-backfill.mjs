// Admin batch backfill for backdated Club Blog AI sports-reporter writeups (and optional scouting reports).
// Run in CI (secrets): GVDG_STAGING_QA_IDENTIFIER + GVDG_STAGING_QA_PIN (or GVDG_STAGING_QA_TOKEN).
const siteUrl = (process.env.GVDG_SITE_URL || "https://gvdgclub.com").replace(/\/$/, "");
const apiUrl = (process.env.GVDG_API_URL || "https://auth.gvdgclub.com").replace(/\/$/, "");
const force = process.env.GVDG_BLOG_FORCE === "1" || process.env.GVDG_BLOG_FORCE === "true";
const includeScouting = process.env.GVDG_BLOG_SCOUTING === "1" || process.env.GVDG_BLOG_SCOUTING === "true";
const env = (name) => (process.env[name] || "").trim();

async function api(path, { method = "GET", token, body } = {}) {
  const headers = { Accept: "application/json", Origin: siteUrl };
  if (token) headers.Authorization = "Bearer " + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(apiUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`API ${method} ${path} -> ${res.status}: ${(data && data.error) || text.slice(0, 120)}`);
  return data;
}

async function qaToken() {
  if (env("GVDG_STAGING_QA_TOKEN")) return env("GVDG_STAGING_QA_TOKEN");
  const identifier = env("GVDG_STAGING_QA_IDENTIFIER");
  const pin = env("GVDG_STAGING_QA_PIN");
  if (!identifier || !pin) throw new Error("Set GVDG_STAGING_QA_TOKEN or GVDG_STAGING_QA_IDENTIFIER + GVDG_STAGING_QA_PIN.");
  const data = await api("/login", { method: "POST", body: { identifier, pin } });
  if (data?.mustChangePin === true) {
    return (await api("/set-pin", { method: "POST", token: data.token, body: { newPin: pin } })).token;
  }
  return data.token;
}

const token = await qaToken();
let totalGenerated = 0;
let totalSkipped = 0;
for (let round = 1; round <= 25; round += 1) {
  const data = await api(`/admin/blog/backfill?batch=5${force && round === 1 ? "&force=1" : ""}`, { method: "POST", token });
  totalGenerated += Number(data.generated) || 0;
  totalSkipped += Number(data.skipped) || 0;
  console.log(`Event/league batch ${round}: generated=${data.generated} skipped=${data.skipped} remaining=${data.remaining}/${data.total} slugs=${JSON.stringify(data.slugs || [])}`);
  if (!data.remaining) break;
}

if (includeScouting) {
  let scoutGenerated = 0;
  for (let round = 1; round <= 25; round += 1) {
    const data = await api(`/admin/blog/scouting/backfill?batch=4${force && round === 1 ? "&force=1" : ""}`, { method: "POST", token });
    scoutGenerated += Number(data.generated) || 0;
    console.log(`Scouting batch ${round}: generated=${data.generated} skipped=${data.skipped} remaining=${data.remaining}/${data.total}`);
    if (!data.remaining) break;
  }
  console.log(`Scouting backfill complete: generated=${scoutGenerated}`);
}

console.log(`Blog backfill complete: generated=${totalGenerated} skipped=${totalSkipped}`);
