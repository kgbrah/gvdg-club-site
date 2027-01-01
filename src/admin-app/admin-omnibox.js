// Pure live-entity search for the Admin omnibox (strictly admin-gated; zero emails/phones in subtitles).

function cleanTerms(input) {
  const ignored = new Set(["a", "an", "for", "how", "my", "the", "to"]);
  return (String(input || "").toLowerCase().match(/[a-z0-9]+/g) || []).filter((term) => !ignored.has(term));
}

function matchesAll(haystack, terms) {
  const lower = String(haystack || "").toLowerCase();
  return terms.every((term) => lower.includes(term));
}

export function searchAdminEntities(input, { events = [], members = [], orders = [], isAdmin = false } = {}) {
  if (!isAdmin) return [];
  const terms = cleanTerms(input);
  if (!terms.length) return [];

  const wantsWallet = terms.some((term) => term === "wallet" || term === "wallets" || term === "credit" || term === "credits");
  const filterTerms = wantsWallet
    ? terms.filter((term) => term !== "wallet" && term !== "wallets" && term !== "credit" && term !== "credits")
    : terms;
  const memberTerms = filterTerms.length ? filterTerms : [];

  const results = [];

  if (memberTerms.length) {
    let memberCount = 0;
    for (const member of Array.isArray(members) ? members : []) {
      if (memberCount >= 4) break;
      const name = String(member?.name || "").trim();
      const memberId = String(member?.memberId || member?.id || "").trim();
      if (!name || !memberId) continue;
      const pdgaNo = String(member?.pdgaNo || "").trim();
      const udisc = String(member?.udisc || "").trim();
      const email = String(member?.email || "").trim();
      const tier = member?.tier === "admin" || member?.isAdmin === true
        ? "Admin"
        : member?.tier === "guest"
          ? "Guest"
          : member?.held === true
            ? "Held"
            : "Member";
      const hay = [name, pdgaNo, udisc, email].join(" ");
      if (!matchesAll(hay, memberTerms)) continue;
      const subtitle = [pdgaNo ? `PDGA #${pdgaNo}` : "", tier].filter(Boolean).join(" · ");
      results.push({
        key: `member:${memberId}`,
        kind: "member",
        badge: wantsWallet ? "Wallet" : "Member",
        label: name,
        subtitle,
        memberId,
        name,
        targetTab: wantsWallet ? "wallets" : "members",
      });
      memberCount += 1;
    }
  }

  let eventCount = 0;
  for (const ev of Array.isArray(events) ? events : []) {
    if (eventCount >= 4) break;
    const id = ev?.id == null ? "" : String(ev.id).trim();
    const name = String(ev?.name || "").trim();
    if (!id || !name) continue;
    const date = String(ev?.date || "").trim();
    const status = String(ev?.status || "").trim().toLowerCase();
    if (!matchesAll([name, date, status].join(" "), terms)) continue;
    const targetTab = status === "live" ? "scoring" : status === "final" ? "results" : "check-in";
    const badge = status === "live" ? "Live" : status === "final" ? "Results" : "Event";
    results.push({
      key: `event:${id}`,
      kind: "event",
      badge,
      label: name,
      subtitle: [date, status].filter(Boolean).join(" · "),
      eventId: id,
      targetTab,
    });
    eventCount += 1;
  }

  let orderCount = 0;
  for (const order of Array.isArray(orders) ? orders : []) {
    if (orderCount >= 2) break;
    const source = order?.source || order;
    const id = source?.id == null ? "" : String(source.id).trim();
    if (!id) continue;
    const memberName = String(source?.member_name || source?.memberName || order?.memberName || "Order").trim();
    const status = String(source?.status || order?.status || "").trim();
    if (!matchesAll([id, `#${id}`, memberName, status, "order"].join(" "), terms)) continue;
    results.push({
      key: `order:${id}`,
      kind: "order",
      badge: "Order",
      label: `Order #${id} · ${memberName}`,
      subtitle: status,
      orderId: id,
      targetTab: "orders",
    });
    orderCount += 1;
  }

  return results;
}
