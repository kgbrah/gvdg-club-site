import type { ChatMessage, ReplyProvider } from "./assistant.js";
import type { Env } from "./env.js";

const DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const DEFAULT_OR_MODEL = "openrouter/free";
const DEFAULT_OR_FALLBACK_MODEL = "google/gemma-4-26b-a4b-it:free";

export interface CompletionOptions {
  maxTokens?: number;
  timeoutMs?: number;
  temperature?: number;
  title?: string;
}

export interface AiCompletionResult {
  text: string;
  model: string;
  provider: "openrouter" | "workers-ai";
}

class OpenRouterStatusError extends Error {
  constructor(readonly status: number) {
    super("openrouter_" + status);
  }
}

export function openRouterModels(env: Env): string[] {
  const primary = env.OPENROUTER_MODEL || DEFAULT_OR_MODEL;
  const fallback = env.OPENROUTER_FALLBACK_MODEL || DEFAULT_OR_FALLBACK_MODEL;
  return primary === fallback ? [primary] : [primary, fallback];
}

function shouldTryNextOpenRouterModel(error: unknown): boolean {
  if (error instanceof OpenRouterStatusError) {
    return error.status === 401
      || error.status === 402
      || error.status === 403
      || error.status === 404
      || error.status === 408
      || error.status === 429
      || error.status >= 500;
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

function workersText(out: unknown): string {
  if (typeof out === "string") return out;
  if (out && typeof out === "object" && typeof (out as { response?: unknown }).response === "string") {
    return (out as { response: string }).response;
  }
  return "";
}

export async function openRouterCompletion(
  env: Env,
  model: string,
  messages: ChatMessage[],
  opts: CompletionOptions = {},
): Promise<string> {
  const body: Record<string, unknown> = {
    model,
    messages,
    max_tokens: opts.maxTokens ?? 512,
    reasoning: { exclude: true },
  };
  if (typeof opts.temperature === "number") body.temperature = opts.temperature;
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.OPENROUTER_API_KEY,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://greenvillediscgolf.com",
      "X-Title": opts.title || "GVDG Crotts",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 12_000),
  });
  if (!res.ok) throw new OpenRouterStatusError(res.status);
  const data = (await res.json()) as { choices?: { message?: { content?: unknown; reasoning?: unknown } }[] };
  const message = data?.choices?.[0]?.message;
  return messageText(message?.content) || messageText(message?.reasoning);
}

export async function workersAiCompletion(
  env: Env,
  messages: ChatMessage[],
  opts: CompletionOptions = {},
): Promise<{ text: string; model: string }> {
  const models = [env.ASSISTANT_MODEL, DEFAULT_MODEL].filter(
    (model, index, all): model is string => Boolean(model) && all.indexOf(model) === index,
  );
  let lastError: unknown = null;
  for (const model of models) {
    try {
      const payload: Record<string, unknown> = { messages, max_tokens: opts.maxTokens ?? 512 };
      if (typeof opts.temperature === "number") payload.temperature = opts.temperature;
      const out = await env.AI.run(model as Parameters<Env["AI"]["run"]>[0], payload);
      const text = workersText(out);
      if (text.trim()) return { text, model };
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return { text: "", model: models[0] || DEFAULT_MODEL };
}

export function assistantProviders(env: Env): ReplyProvider[] {
  const providers: ReplyProvider[] = [];
  if (env.OPENROUTER_API_KEY) {
    providers.push({
      name: "openrouter",
      async generate(messages: ChatMessage[]): Promise<string> {
        let lastError: Error | null = null;
        for (const model of openRouterModels(env)) {
          try {
            const content = await openRouterCompletion(env, model, messages, {
              maxTokens: 512,
              timeoutMs: 12_000,
              title: "GVDG Crotts",
            });
            if (content.trim()) return content;
          } catch (error) {
            if (!shouldTryNextOpenRouterModel(error)) throw error;
            lastError = error instanceof Error ? error : new Error("openrouter_failed");
          }
        }
        if (lastError) throw lastError;
        return "";
      },
    });
  }
  if (env.AI) {
    providers.push({
      name: "workers-ai",
      async generate(messages: ChatMessage[]): Promise<string> {
        const result = await workersAiCompletion(env, messages, { maxTokens: 512 });
        return result.text;
      },
    });
  }
  return providers;
}

/**
 * Shared best-effort completion helper (OpenRouter first, Workers AI fallback).
 * Never throws on provider failure so callers can fall back to deterministic templates cleanly.
 */
export async function generateAiCompletion(
  env: Env,
  messages: ChatMessage[],
  opts: CompletionOptions = {},
): Promise<AiCompletionResult | null> {
  const maxTokens = opts.maxTokens ?? 800;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  if (env?.OPENROUTER_API_KEY) {
    for (const model of openRouterModels(env)) {
      try {
        const text = await openRouterCompletion(env, model, messages, {
          ...opts,
          maxTokens,
          timeoutMs,
          title: opts.title || "GVDG Blog",
        });
        if (text.trim()) return { text: text.trim(), model, provider: "openrouter" };
      } catch (error) {
        if (!shouldTryNextOpenRouterModel(error)) break;
      }
    }
  }
  if (env?.AI) {
    try {
      const out = await workersAiCompletion(env, messages, { ...opts, maxTokens });
      if (out.text.trim()) return { text: out.text.trim(), model: out.model, provider: "workers-ai" };
    } catch {
      /* fall through to null */
    }
  }
  return null;
}
