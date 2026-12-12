/** Minimal OpenAI-compatible chat client (works with Ollama, vLLM, OpenAI, OpenRouter, Groq...). */
export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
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

export async function chat(
  cfg: LlmConfig,
  messages: ChatMessage[],
  opts: { temperature?: number; json?: boolean; timeoutMs?: number } = {},
): Promise<string> {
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
    const content = data.choices?.[0]?.message?.content;
    // a 200 with no text is a failure, so the fallback chain moves on instead of returning ""
    if (!content?.trim()) throw new LlmError("LLM returned an empty answer", -2);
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
  opts: Parameters<typeof chat>[2] & { delaysMs?: number[]; onRetry?: (err: LlmError, attempt: number) => void } = {},
): Promise<string> {
  const delays = opts.delaysMs ?? [1000, 3000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await chat(cfg, messages, opts);
    } catch (e) {
      const err = e instanceof LlmError ? e : new LlmError((e as Error).message, 0);
      if (!err.retryable || attempt >= delays.length) throw err;
      opts.onRetry?.(err, attempt + 1);
      await sleep(delays[attempt]);
    }
  }
}

export interface NamedTarget {
  name: string; // "TARGET", "TARGET2", "LOCAL"
  cfg: LlmConfig;
  local: boolean; // runs on this machine (localhost) — nothing leaves the laptop
  timeoutMs: number;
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
 * Target chain for /api/chat: TARGET_* -> TARGET2_* -> local Ollama.
 * The local step is TARGET_LOCAL_* if set, otherwise the detector model when it runs on localhost.
 * Duplicates (same URL + model) are skipped.
 */
export function targetChainFromEnv(): NamedTarget[] {
  const out: NamedTarget[] = [];
  const add = (name: string, cfg: LlmConfig | null) => {
    if (!cfg || out.some((t) => t.cfg.baseUrl === cfg.baseUrl && t.cfg.model === cfg.model)) return;
    const local = isLocalUrl(cfg.baseUrl);
    const envTimeout = Number(process.env[`${name}_TIMEOUT_MS`]);
    // cloud models get a short per-attempt timeout so the demo falls back quickly; a local model is slow but sure
    out.push({ name, cfg, local, timeoutMs: envTimeout > 0 ? envTimeout : local ? 120_000 : 25_000 });
  };
  add("TARGET", configFromEnv("TARGET"));
  add("TARGET2", configFromEnv("TARGET2"));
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
