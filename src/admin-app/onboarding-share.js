const FALLBACK_ORIGIN = "https://gvdgclub.com";

export function onboardingLoginUrl(origin) {
  let raw = typeof origin === "string" ? origin.trim() : "";
  if (!raw && typeof window !== "undefined" && window.location && typeof window.location.origin === "string") {
    raw = window.location.origin;
  }
  let safeOrigin = FALLBACK_ORIGIN;
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        safeOrigin = parsed.origin;
      }
    } catch {
      safeOrigin = FALLBACK_ORIGIN;
    }
  }
  return `${safeOrigin}/gvdg-members.html`;
}

export function buildOnboardingShare(member, tempPin, { origin, isReset = false } = {}) {
  const src = member && typeof member === "object" ? member : {};
  const name = typeof src.name === "string" && src.name.trim() ? src.name.trim() : "Member";
  const pdgaNo = src.pdgaNo != null && String(src.pdgaNo).trim() ? String(src.pdgaNo).trim() : "";
  const udisc = typeof src.udisc === "string" && src.udisc.trim() ? src.udisc.trim() : "";
  const email = typeof src.email === "string" && src.email.trim() ? src.email.trim() : "";
  const memberId = typeof src.memberId === "string" && src.memberId.trim() ? src.memberId.trim() : "";
  const methodLabel = pdgaNo ? "PDGA#" : udisc ? "UDisc" : email ? "Email" : "Sign-in ID";
  const signInId = pdgaNo || udisc || email || memberId;
  const pin = String(tempPin == null ? "" : tempPin).trim();
  const loginUrl = onboardingLoginUrl(origin);
  const heading = isReset
    ? `Greenville Disc Golf Club temporary PIN for ${name}`
    : `Welcome to Greenville Disc Golf Club, ${name}!`;
  const lines = [
    heading,
    `Sign in: ${loginUrl}`,
    ...(signInId ? [`${methodLabel}: ${signInId}`] : []),
    `Temporary PIN: ${pin}`,
    "You will set your own PIN after signing in.",
  ];
  return {
    name,
    methodLabel,
    signInId,
    pin,
    loginUrl,
    inviteText: lines.join("\n"),
    shareTitle: "GVDG Club Sign-In",
  };
}
