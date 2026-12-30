export function serializeJsonLd(data) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function syncEventJsonLd(jsonLdText, scriptId = "gvdg-event-jsonld") {
  if (typeof document === "undefined" || !document.head) return () => {};
  if (!jsonLdText) {
    document.getElementById(scriptId)?.remove();
    return () => {};
  }
  let script = document.getElementById(scriptId);
  if (!script) {
    script = document.createElement("script");
    script.type = "application/ld+json";
    script.id = scriptId;
    document.head.appendChild(script);
  }
  script.textContent = jsonLdText;
  return () => {
    document.getElementById(scriptId)?.remove();
  };
}

export function buildEventJsonLd(event, course = null) {
  if (!event || !event.id || !event.name) return null;
  const eventStatus = event.status === "cancelled"
    ? "https://schema.org/EventCancelled"
    : "https://schema.org/EventScheduled";
  const startDate = event.starts_at || event.date || undefined;
  const locationName = (course && typeof course.name === "string" && course.name.trim())
    || (typeof event.course_name === "string" && event.course_name.trim())
    || "";
  const locationAddress = course && typeof course.location === "string" && course.location.trim()
    ? course.location.trim()
    : "";
  const notes = typeof event.notes === "string" && event.notes.trim() ? event.notes.trim() : "";

  const payload = {
    "@context": "https://schema.org",
    "@type": "SportsEvent",
    name: String(event.name),
    url: "https://gvdgclub.com/events.html#event/" + encodeURIComponent(event.id),
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    eventStatus,
    sport: "Disc Golf",
    organizer: {
      "@type": "SportsClub",
      name: "Greenville Disc Golf Club",
      url: "https://gvdgclub.com/",
    },
  };
  if (startDate) payload.startDate = String(startDate);
  if (notes) payload.description = notes;
  if (locationName) {
    payload.location = {
      "@type": "Place",
      name: locationName,
      ...(locationAddress ? { address: locationAddress } : {}),
    };
  }
  return payload;
}
