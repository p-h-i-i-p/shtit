/** Minimal OpenAI-compatible chat client (works with Ollama, vLLM, OpenAI, OpenRouter, Groq...). */
export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Sent as max_tokens. Thinking models (qwen4-*) default to 32768, otherwise content comes back empty. */
  maxTokens?: number;
}

/** qwen4-* on VEZILKA thinks before answering; it needs a big max_tokens and <think> blocks stripped. */
export const isThinkingModel = (model: string) => /^qwen4/i.test(model);

/** Remove <think>…</think> blocks (and an unterminated leading one) from a model answer. */
export function stripThink(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\s*<think>[\s\S]*$/i, "")
    .trim();
}

// One request at a time per model (VEZILKA is shared by all teams): each call waits for the previous one.
const queues = new Map<string, Promise<unknown>>();
function enqueue<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Error with the HTTP status (0 = network error, -1 = timeout) so callers can decide to retry. */
export class LlmError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
  /** 503 "high demand", 429 rate limit and timeouts are worth retrying; 401/400/connection refused are not. */
  get retryable(): boolean {
    return this.status === 503 || this.status === 429 || this.status === -1;
  }
}

export function chat(
  cfg: LlmConfig,
  messages: ChatMessage[],
  opts: { temperature?: number; json?: boolean; timeoutMs?: number } = {},
): Promise<string> {
  // the timeout starts when the request actually runs, not while it waits in the queue
  return enqueue(`${cfg.baseUrl}|${cfg.model}`, () => chatNow(cfg, messages, opts));
}

async function chatNow(
  cfg: LlmConfig,
  messages: ChatMessage[],
  opts: { temperature?: number; json?: boolean; timeoutMs?: number },
): Promise<string> {
  const maxTokens = cfg.maxTokens ?? (isThinkingModel(cfg.model) ? 32_768 : undefined);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      signal: ctrl.signal,
      redirect: "error", // never let raw text follow a redirect to another host
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: opts.temperature ?? 0,
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
        ...(opts.json ? { response_format: { type: "json_object" } } : {}),
      }),
    });
  } catch (e) {
    clearTimeout(timer);
    if ((e as Error).name === "AbortError") throw new LlmError(`LLM timeout after ${opts.timeoutMs ?? 60_000} ms`, -1);
    throw new LlmError(`LLM unreachable: ${(e as Error).message}`, 0);
  }
  try {
    if (!res.ok) throw new LlmError(`LLM ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = stripThink(data.choices?.[0]?.message?.content ?? "");
    // a 200 with no text is a failure, so the fallback chain moves on instead of returning ""
    if (!content) throw new LlmError("LLM returned an empty answer", -2);
    return content;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new LlmError(`LLM timeout after ${opts.timeoutMs ?? 60_000} ms`, -1);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** chat() with backoff on 503/429/timeouts: waits 1s, then 3s (max 2 retries). */
export async function chatWithRetry(
  cfg: LlmConfig,
  messages: ChatMessage[],
  opts: Parameters<typeof chat>[2] & {
    delaysMs?: number[];
    onRetry?: (err: LlmError, attempt: number) => void;
    /** false: a timeout is final (the fallback chain moves on instead of waiting the same timeout again) */
    retryTimeouts?: boolean;
  } = {},
): Promise<string> {
  const delays = opts.delaysMs ?? [1000, 3000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await chat(cfg, messages, opts);
    } catch (e) {
      const err = e instanceof LlmError ? e : new LlmError((e as Error).message, 0);
      if (err.status === -1 && opts.retryTimeouts === false) throw err;
      if (!err.retryable || attempt >= delays.length) throw err;
      opts.onRetry?.(err, attempt + 1);
      await sleep(delays[attempt]);
    }
  }
}

/** cloud = leaves our infrastructure (Gemini…); sovereign = VEZILKA; local = this machine. */
export type TargetKind = "cloud" | "sovereign" | "local";

export interface NamedTarget {
  name: string; // "TARGET", "TARGET2", "VEZILKA", "TARGET_LOCAL"
  cfg: LlmConfig;
  local: boolean; // runs on this machine (localhost) — nothing leaves the laptop
  kind?: TargetKind; // defaults to local/cloud from `local`
  timeoutMs: number;
}

export const targetKind = (t: NamedTarget): TargetKind => t.kind ?? (t.local ? "local" : "cloud");
/** May receive text whose names/addresses might be unmasked (detector failed): only VEZILKA or this machine. */
export const isTrustedTarget = (t: NamedTarget) => targetKind(t) !== "cloud";

export type Mode = "SOVEREIGN" | "HYBRID";

/** VEZILKA LiteLLM config for a model, or null when LITELLM_* is not set. */
export function vezilkaConfig(model: string | undefined): LlmConfig | null {
  const baseUrl = process.env.LITELLM_BASE_URL;
  if (!baseUrl || !model) return null;
  return { baseUrl, model, apiKey: process.env.LITELLM_API_KEY ?? "none" };
}

/** MODE from .env; default HYBRID when a cloud TARGET is set, otherwise SOVEREIGN. */
export function modeFromEnv(): Mode {
  const m = (process.env.MODE ?? "").toUpperCase();
  if (m === "SOVEREIGN" || m === "HYBRID") return m;
  return configFromEnv("TARGET") ? "HYBRID" : "SOVEREIGN";
}
export interface Attempt {
  name: string;
  model: string;
  ok: boolean;
  retries: number;
  ms: number;
  error?: string;
}

const isLocalUrl = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};

/**
 * Detector trust boundary: detectors see names/addresses in clear text, so they may only run on this machine,
 * on VEZILKA (the LITELLM_BASE_URL host) or on hosts listed in TRUSTED_DETECTOR_HOSTS (comma-separated).
 */
export function isTrustedEndpoint(url: string): boolean {
  if (isLocalUrl(url)) return true;
  const host = hostOf(url);
  if (!host) return false;
  const trusted = [hostOf(process.env.LITELLM_BASE_URL ?? ""), ...(process.env.TRUSTED_DETECTOR_HOSTS ?? "").split(",")]
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return trusted.includes(host);
}

/**
 * Target chain for /api/chat.
 *   HYBRID:    TARGET (cloud) -> TARGET2 (cloud) -> VEZILKA qwen (sovereign) -> local Ollama
 *   SOVEREIGN:                                       VEZILKA qwen (sovereign) -> local Ollama
 * The local step is TARGET_LOCAL_* if set, otherwise the detector model when it runs on localhost.
 * Duplicates (same URL + model) are skipped.
 */
export function targetChainFromEnv(mode: Mode = modeFromEnv()): NamedTarget[] {
  const out: NamedTarget[] = [];
  const vezHost = hostOf(process.env.LITELLM_BASE_URL ?? "");
  const add = (name: string, cfg: LlmConfig | null) => {
    if (!cfg || out.some((t) => t.cfg.baseUrl === cfg.baseUrl && t.cfg.model === cfg.model)) return;
    const local = isLocalUrl(cfg.baseUrl);
    const kind: TargetKind = local ? "local" : vezHost && hostOf(cfg.baseUrl) === vezHost ? "sovereign" : "cloud";
    if (mode === "SOVEREIGN" && kind === "cloud") return; // nothing leaves VEZILKA
    const envTimeout = Number(process.env[`${name}_TIMEOUT_MS`]);
    // cloud models get a short per-attempt timeout so the demo falls back quickly; thinking/local models are slow
    const def = kind === "cloud" ? 60_000 : kind === "sovereign" ? 180_000 : 120_000;
    out.push({ name, cfg, local, kind, timeoutMs: envTimeout > 0 ? envTimeout : def });
  };
  add("TARGET", configFromEnv("TARGET"));
  add("TARGET2", configFromEnv("TARGET2"));
  add("VEZILKA", vezilkaConfig(process.env.QWEN_MODEL || (process.env.LITELLM_BASE_URL ? "qwen4-14" : undefined)));
  const localCfg = configFromEnv("TARGET_LOCAL");
  const det = configFromEnv("DETECTOR");
  add("TARGET_LOCAL", localCfg ?? (det && isLocalUrl(det.baseUrl) ? det : null));
  return out;
}

/** Try each target in order (each with retry/backoff). Throws only if every target failed. */
export async function chatWithFallback(
  chain: NamedTarget[],
  messages: ChatMessage[],
): Promise<{ text: string; answeredBy: NamedTarget; attempts: Attempt[] }> {
  const attempts: Attempt[] = [];
  for (const t of chain) {
    const t0 = Date.now();
    let retries = 0;
    try {
      const text = await chatWithRetry(t.cfg, messages, {
        timeoutMs: t.timeoutMs,
        retryTimeouts: false, // a slow target is skipped, not waited for twice

        onRetry: (err, n) => {
          retries = n;
          console.warn(`[${t.name} ${t.cfg.model}] ${err.message.split("\n")[0]} — retry ${n}`);
        },
      });
      attempts.push({ name: t.name, model: t.cfg.model, ok: true, retries, ms: Date.now() - t0 });
      return { text, answeredBy: t, attempts };
    } catch (e) {
      const error = (e as Error).message.split("\n")[0].slice(0, 200);
      console.warn(`[${t.name} ${t.cfg.model}] failed: ${error} — falling back`);
      attempts.push({ name: t.name, model: t.cfg.model, ok: false, retries, ms: Date.now() - t0, error });
    }
  }
  const err = new Error(`All targets failed: ${attempts.map((a) => `${a.model}: ${a.error}`).join(" | ")}`);
  (err as Error & { attempts?: Attempt[] }).attempts = attempts;
  throw err;
}

export function configFromEnv(prefix: "DETECTOR" | "TARGET" | "TARGET2" | "TARGET_LOCAL"): LlmConfig | null {
  const baseUrl = process.env[`${prefix}_BASE_URL`];
  const model = process.env[`${prefix}_MODEL`];
  if (!baseUrl || !model) return null;
  return { baseUrl, model, apiKey: process.env[`${prefix}_API_KEY`] ?? "none" };
}
