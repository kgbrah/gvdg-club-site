import { j, type LiveDoHost, type WeatherBody } from "./live-types.js";
import { createWeatherState, refreshWeatherState, WEATHER_REFRESH_MS } from "./weather.js";

// Stop the background weather alarm for a round "live" longer than this — a safety bound so an abandoned
// (started, never finalized) round can't keep polling Open-Meteo indefinitely.
export const WEATHER_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** Fetch latest weather and fold into meta WITHOUT persisting — the caller persists once. */
export async function refreshWeatherNow(host: LiveDoHost): Promise<void> {
  if (host.meta?.weather) host.meta.weather = await refreshWeatherState(host.meta.weather);
}

/** Ensure a weather-refresh alarm is scheduled for a live, weather-tracked round (idempotent — never stacks). */
export async function scheduleWeatherAlarm(host: LiveDoHost): Promise<void> {
  if (host.meta?.status !== "live" || !host.meta.weather) return;
  if ((await host.state.storage.getAlarm()) == null) await host.state.storage.setAlarm(Date.now() + WEATHER_REFRESH_MS);
}

/** DO alarm handler (Cloudflare invokes by name): refresh weather + reschedule while live; clear the
 *  alarm once the round is final/none or past the max-age bound. */
export async function runWeatherAlarm(host: LiveDoHost): Promise<void> {
  await host.load();
  const startedMs = Date.parse(host.meta?.startedAt ?? "");
  const stale = Number.isFinite(startedMs) && Date.now() - startedMs > WEATHER_MAX_AGE_MS;
  if (host.meta?.status !== "live" || !host.meta.weather || stale) {
    await host.state.storage.deleteAlarm();
    return;
  }
  // The alarm MUST NOT throw: an uncaught error here retries + wedges the Durable Object, making every
  // subsequent request (score/cancel/finalize) fail with "internal error". Guard the refresh + broadcast,
  // and always reschedule while the round is live so a transient hiccup doesn't stop weather updates.
  try {
    host.meta.weather = await refreshWeatherState(host.meta.weather);
    // Persist WITHOUT bumping rev: a weather refresh is not a scoring change, so it must not force every
    // scorekeeper's client to re-render the scorecard (which would reset scroll + any open dropdown). The
    // snapshot keeps its current rev; clients apply the new weather in-place off this same-rev broadcast.
    await host.state.storage.put("meta", host.meta);
    host.broadcast();
  } catch (error) {
    console.error(JSON.stringify({ message: "weather_alarm_failed", eventId: host.meta?.eventId ?? null, error: error instanceof Error ? error.message : String(error) }));
  }
  await host.state.storage.setAlarm(Date.now() + WEATHER_REFRESH_MS);
}

/** One-time weather backfill for a live round that started before it had a location (or before weather
 *  tracking existed): record the location, take an initial reading, and start the refresh alarm. */
export async function ensureWeather(host: LiveDoHost, b: WeatherBody): Promise<Response> {
  if (!host.meta || host.meta.status !== "live") return j({ error: "not_live" }, 409);
  if (!host.meta.weather && b.weatherLocation) {
    host.meta.weather = createWeatherState(b.weatherLocation);
    await refreshWeatherNow(host);
    await host.persist();
    await scheduleWeatherAlarm(host);
    host.broadcast();
    return j(host.snapshot());
  }
  await scheduleWeatherAlarm(host);
  return j(host.snapshot());
}
