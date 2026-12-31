// Public API helpers for the Club Blog and member scouting reports (kept outside React effects).

export async function loadBlogPosts(base, { category = "all", query = "", limit = 60, token = "" } = {}) {
  if (!base) return { posts: [], counts: {} };
  const qs = new URLSearchParams({ limit: String(limit) });
  if (category !== "all") qs.set("category", category);
  if (query.trim()) qs.set("q", query.trim());
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  try {
    const res = await fetch(`${base}/blog/posts?${qs.toString()}`, headers ? { headers } : undefined);
    if (!res.ok) return { posts: [], counts: {} };
    const data = await res.json();
    return {
      posts: Array.isArray(data?.posts) ? data.posts : [],
      counts: data?.counts && typeof data.counts === "object" ? data.counts : {},
    };
  } catch {
    return { posts: [], counts: {} };
  }
}

export async function loadBlogPost(base, slug, { token = "" } = {}) {
  if (!base || !slug) throw new Error("not_found");
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  const res = await fetch(`${base}/blog/posts/${encodeURIComponent(slug)}`, headers ? { headers } : undefined);
  if (!res.ok) throw new Error("not_found");
  const data = await res.json();
  return data?.post || null;
}

export async function loadBlogMentions(base, token, limit = 3) {
  if (!base || !token) return [];
  try {
    const res = await fetch(`${base}/blog/mentions?limit=${encodeURIComponent(String(limit))}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.posts) ? data.posts : [];
  } catch {
    return [];
  }
}

export async function loadBlogSpotlights(base) {
  if (!base) return [];
  try {
    const res = await fetch(`${base}/blog/spotlights`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.spotlights) ? data.spotlights : [];
  } catch {
    return [];
  }
}

export async function loadScoutingDirectory(base, token) {
  if (!base || !token) return [];
  try {
    const res = await fetch(`${base}/blog/scouting`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.members) ? data.members : [];
  } catch {
    return [];
  }
}

export async function loadScoutingReport(base, token, memberId, { force = false } = {}) {
  if (!base || !token) throw new Error("Could not load scouting report.");
  const path = memberId === "me"
    ? `/blog/scouting/me${force ? "?refresh=1" : ""}`
    : `/blog/scouting/${encodeURIComponent(memberId)}`;
  const res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    throw new Error(res.status === 429 ? "Rate limit reached — try again later." : "Could not load your scouting report.");
  }
  const data = await res.json();
  return data?.report || null;
}
