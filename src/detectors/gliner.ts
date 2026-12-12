import type { Span, EntityType } from "../types.js";
import { chatWithRetry, LlmError, type LlmConfig } from "../llm.js";
import { isPlausibleLlmEntity } from "./llm.js";

/**
 * GLiNER NER on VEZILKA ("gliner-ner" behind LiteLLM). It is called like a chat model: the text is the user
 * message, and message.content is JSON {"entities":[{text,label,start,end,score}]}.
 */
export interface GlinerConfig extends LlmConfig {
  /** Entities below this score are ignored (GLINER_MIN_SCORE, default 0.5). */
  minScore: number;
}

/** GLiNER label -> our type. Unknown labels are ignored. */
const LABELS: Record<string, EntityType> = {
  person: "ИМЕ",
  per: "ИМЕ",
  name: "ИМЕ",
  "person name": "ИМЕ",
  location: "АДРЕСА",
  loc: "АДРЕСА",
  address: "АДРЕСА",
  "street address": "АДРЕСА",
  email: "ЕМАИЛ",
  "email address": "ЕМАИЛ",
  phone: "ТЕЛЕФОН",
  "phone number": "ТЕЛЕФОН",
};

// GLiNER's "location" also covers cities and countries; only street-level locations are personal data.
const STREET_LIKE = /(?:^|\s)(?:ул\.|улица|бул\.|булевар|бр\.)|\d/iu;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function mapGlinerEntity(label: string, text: string): EntityType | null {
  const type = LABELS[label.trim().toLowerCase()];
  if (!type) return null;
  if (type === "АДРЕСА" && !STREET_LIKE.test(text)) return null;
  if ((type === "ИМЕ" || type === "АДРЕСА") && !isPlausibleLlmEntity(type, text)) return null;
  return type;
}

/**
 * `sendText` is what leaves the machine (structured values already replaced by placeholders); entities are
 * located by their text in the original `text`, so the offsets GLiNER returns for `sendText` are not needed.
 * Throws on any failure (HTTP, timeout, broken JSON) so the gateway can fail closed.
 */
export async function detectGliner(text: string, cfg: GlinerConfig, sendText = text): Promise<Span[]> {
  // VEZILKA allows one running request per key and model (429 otherwise), so back off a bit longer than targets do
  const raw = await chatWithRetry(cfg, [{ role: "user", content: sendText }], {
    timeoutMs: 30_000,
    delaysMs: [1000, 2000, 4000, 8000],
  });
  let parsed: { entities?: { text?: string; label?: string; score?: number }[] };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new LlmError(`gliner returned invalid JSON: ${raw.slice(0, 80)}`, -3);
  }
  if (!Array.isArray(parsed?.entities)) throw new LlmError("gliner JSON has no entities array", -3);

  const spans: Span[] = [];
  const seen = new Set<string>();
  for (const e of parsed.entities) {
    const needle = (e.text ?? "").trim();
    if (needle.length < 2 || (e.score ?? 0) < cfg.minScore || /[[\]]/.test(needle)) continue;
    const type = mapGlinerEntity(e.label ?? "", needle);
    if (!type || seen.has(`${type}:${needle}`)) continue;
    seen.add(`${type}:${needle}`);
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(needle)}(?![\\p{L}\\p{N}])`, "gu");
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      spans.push({ type, start, end: start + needle.length, text: needle, source: "gliner" });
    }
  }
  return spans;
}

/** GLiNER on VEZILKA, on unless DETECTOR_GLINER=off. */
export function glinerFromEnv(): GlinerConfig | null {
  const baseUrl = process.env.LITELLM_BASE_URL;
  if (!baseUrl || (process.env.DETECTOR_GLINER ?? "on").toLowerCase() === "off") return null;
  const minScore = Number(process.env.GLINER_MIN_SCORE);
  return {
    baseUrl,
    apiKey: process.env.LITELLM_API_KEY ?? "none",
    model: process.env.GLINER_MODEL || "gliner-ner",
    minScore: Number.isFinite(minScore) && process.env.GLINER_MIN_SCORE ? minScore : 0.5,
  };
}
