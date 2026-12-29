import type { Env } from "./env.js";
import * as db from "./db.js";
import { suggestCrottsActions } from "./assistant-actions.js";
import { buildMessages, generateReply, MAX_HISTORY, type ChatMessage, type ChatTurn, type ReplyProvider } from "./assistant.js";
import { getClubCalendar, upcoming, type ClubFeeds, type FeedItem } from "./feeds.js";
import { clientIp, json, readJson } from "./http.js";
import { kvRateLimited } from "./kv-rate-limit.js";
import { takeRulingImages } from "./photos.js";
import { formatPhotoContext, formatRulesContext, rulesForQuestion } from "./rules-lookup.js";
import { describeRulingImage } from "./vision.js";

const ASSISTANT_BODY_BYTES = 1_400_000;
const ASSISTANT_TEXT_BYTES = 64_000;
const ASSISTANT_LIMIT = 20;
const ASSISTANT_WINDOW = 60;
const DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const DEFAULT_OR_MODEL = "openrouter/free";
const DEFAULT_OR_FALLBACK_MODEL = "google/gemma-4-26b-a4b-it:free";

class OpenRouterStatusError extends Error {
  constructor(readonly status: number) {
    super("openrouter_" + status);
  }
}

function openRouterModels(env: Env): string[] {
  const primary = env.OPENROUTER_MODEL || DEFAULT_OR_MODEL;
  const fallback = env.OPENROUTER_FALLBACK_MODEL || DEFAULT_OR_FALLBACK_MODEL;
  return primary === fallback ? [primary] : [primary, fallback];
}

function shouldTryNextOpenRouterModel(error: unknown): boolean {
  if (error instanceof OpenRouterStatusError) {
    return error.status === 401 || error.status === 402 || error.status === 403 || error.status === 404 || error.status === 408 || error.status === 429 || error.status >= 500;
  }
  return true;
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => {
    if (typeof part === "string") return part;
    if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
      return (part as { text: string }).text;
    }
    return "";
  }).join("");
}

async function openRouterCompletion(env: Env, model: string, messages: ChatMessage[]): Promise<string> {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.OPENROUTER_API_KEY,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://greenvillediscgolf.com",
      "X-Title": "GVDG Crotts",
    },
    body: JSON.stringify({ model, messages, max_tokens: 512, reasoning: { exclude: true } }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new OpenRouterStatusError(res.status);
  const data = (await res.json()) as { choices?: { message?: { content?: unknown; reasoning?: unknown } }[] };
  const message = data?.choices?.[0]?.message;
  return messageText(message?.content) || messageText(message?.reasoning);
}

function openRouterProvider(env: Env): ReplyProvider {
  return {
    name: "openrouter",
    async generate(messages: ChatMessage[]): Promise<string> {
      let lastError: Error | null = null;
      for (const model of openRouterModels(env)) {
        try {
          const content = await openRouterCompletion(env, model, messages);
          if (content.trim()) return content;
        } catch (error) {
          if (!shouldTryNextOpenRouterModel(error)) throw error;
          lastError = error instanceof Error ? error : new Error("openrouter_failed");
        }
      }
      if (lastError) throw lastError;
      return "";
    },
  };
}

function workersText(out: unknown): string {
  if (typeof out === "string") return out;
  if (out && typeof out === "object" && typeof (out as { response?: unknown }).response === "string") {
    return (out as { response: string }).response;
  }
  return "";
}

function workersAiProvider(env: Env): ReplyProvider {
  const models = [env.ASSISTANT_MODEL, DEFAULT_MODEL].filter((model, index, all): model is string => Boolean(model) && all.indexOf(model) === index);
  return {
    name: "workers-ai",
    async generate(messages: ChatMessage[]): Promise<string> {
      let lastError: unknown = null;
      for (const model of models) {
        try {
          const out = await env.AI.run(model as Parameters<Env["AI"]["run"]>[0], { messages, max_tokens: 512 });
          const text = workersText(out);
          if (text.trim()) return text;
        } catch (error) {
          lastError = error;
        }
      }
      if (lastError) throw lastError;
      return "";
    },
  };
}

export function assistantProviders(env: Env): ReplyProvider[] {
  const providers: ReplyProvider[] = [];
  if (env.OPENROUTER_API_KEY) providers.push(openRouterProvider(env));
  if (env.AI) providers.push(workersAiProvider(env));
  return providers;
}

export async function handleAssistant(request: Request, env: Env, origin: string | null): Promise<Response> {
  // Check the ATOMIC rate-limit binding BEFORE parsing a multi-MB body/images payload so bursts
  // can't burn Workers CPU or memory before getting rejected with 429.
  const ip = clientIp(request);
  const limited = env.ASSISTANT_RL
    ? !(await env.ASSISTANT_RL.limit({ key: "asst:" + ip })).success
    : await kvRateLimited(env, "asst:" + ip, ASSISTANT_LIMIT, ASSISTANT_WINDOW);
  if (limited) return json({ error: "rate_limited" }, 429, origin);

  const body = await readJson(request, ASSISTANT_BODY_BYTES);
  const images = takeRulingImages(body?.images);
  if (images == null) return json({ error: "invalid_image" }, 400, origin);
  if (!images.length && JSON.stringify(body ?? {}).length > ASSISTANT_TEXT_BYTES) {
    return json({ error: "request_too_large" }, 413, origin);
  }
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const asked = message || (images.length ? "What's the ruling on this lie?" : "");
  if (!asked) return json({ error: "invalid_request" }, 400, origin);
  if (asked.length > 2000) return json({ error: "message_too_long" }, 413, origin);
  const mediaKind = body?.mediaKind === "video" ? "video" : images.length ? "photo" : "";

  const history: ChatTurn[] = Array.isArray(body?.history)
    ? body.history.slice(-MAX_HISTORY).filter((t: unknown): t is ChatTurn => !!t && typeof t === "object" && typeof (t as ChatTurn).content === "string")
    : [];

  // Club calendar context, split into the club's two categories (see feeds.ts / assistant.ts):
  //   events      = tournaments + league rounds      club events = fundraisers, meetings, minutes
  const now = Date.now();
  let cal: ClubFeeds = { events: [], clubEvents: [] };
  let courses: Record<string, unknown>[] = [];
  let liveEvents: { id?: number | string | null; name?: string | null }[] = [];
  let openEvents: { id?: number | string | null; name?: string | null }[] = [];
  try { cal = await getClubCalendar(env, now); } catch { /* calendar unavailable */ }
  try { courses = (await db.listCourses(env.DB)) as Record<string, unknown>[]; } catch { /* empty */ }
  try { liveEvents = (await db.listLiveEvents(env.DB)) as { id?: number | string | null; name?: string | null }[]; } catch { /* empty */ }
  try { openEvents = (await db.listOpenRegistrationEvents(env.DB)) as { id?: number | string | null; name?: string | null }[]; } catch { /* empty */ }

  const toCtx = (f: FeedItem) => ({ name: f.name, date: f.date, status: null as string | null });
  const seen: string[] = [];
  if (images.length) {
    const notes = await Promise.all(images.map(async (image) => {
      try { return await describeRulingImage(env, image.bytes, image.contentType); } catch { return ""; }
    }));
    notes.forEach((note) => { if (note.trim()) seen.push(note.trim()); });
  }
  const rulesContext = [
    formatRulesContext(rulesForQuestion(asked + " " + seen.join(" "), images.length > 0)),
    images.length ? formatPhotoContext(seen, mediaKind) : "",
  ].filter(Boolean).join("\n\n");
  const messages = buildMessages({
    userMessage: asked,
    history,
    events: upcoming(cal.events, now, 8).map(toCtx),
    clubEvents: upcoming(cal.clubEvents, now, 8).map(toCtx),
    courses: courses.map((c) => ({ name: String(c.name ?? ""), location: (c.location as string) ?? null })),
    liveEvents: liveEvents.map((event) => ({ name: String(event.name ?? "Live round"), status: "live" })),
    rulesContext,
  });
  const actions = suggestCrottsActions({ message: asked, liveEvents, openEvents });

  const providers = assistantProviders(env);

  if (!providers.length) {
    return json({
      actions,
      reply: "🥏 (dev stub) Hi, I'm Crotts! No AI provider is configured in this environment, so I can't think for real yet — but your message reached the worker and the club context loaded fine.",
      stub: true,
    }, 200, origin);
  }
  const out = await generateReply(providers, messages);
  return out
    ? json({ actions, reply: out.reply, provider: out.provider }, 200, origin)
    : json({ error: "assistant_unavailable" }, 502, origin);
}
