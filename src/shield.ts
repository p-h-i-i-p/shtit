import type { Span, MaskResult } from "./types.js";
import { detectRegex, detectNamesHeuristic, detectAddressesHeuristic } from "./detectors/regex.js";
import { detectLlm } from "./detectors/llm.js";
import { detectGliner, type GlinerConfig } from "./detectors/gliner.js";
import { isTrustedEndpoint, type LlmConfig } from "./llm.js";

/** Priority on overlap: regex > gliner > qwen/LLM > heuristic. */
const PRIORITY: Record<Span["source"], number> = { regex: 4, gliner: 3, llm: 2, heuristic: 1 };
const len = (s: Span) => s.end - s.start;

/**
 * Resolve overlapping spans by priority: regex > gliner > llm > heuristic (longer first on a tie).
 * Exception: a non-regex span strictly inside a longer non-regex span of the same type is dropped, so a
 * full address ("бул. … 58, Битола") is never split by a shorter guess inside it ("Битола").
 * A span fully inside a winner is dropped. A span that only partly overlaps a winner keeps the part
 * sticking out ("Марија Petrovska-x@y.mk": the email wins, "Марија" is still masked), so no detected
 * character is ever left in clear text.
 */
export function resolveOverlaps(spans: Span[]): Span[] {
  const nonRegex = spans.filter((s) => s.source !== "regex");
  const contained = (s: Span) =>
    s.source !== "regex" &&
    nonRegex.some((o) => o !== s && o.type === s.type && len(o) > len(s) && o.start <= s.start && s.end <= o.end);
  const sorted = spans
    .filter((s) => !contained(s))
    .sort((a, b) => PRIORITY[b.source] - PRIORITY[a.source] || len(b) - len(a));
  const kept: Span[] = [];
  for (const s of sorted) {
    const hits = kept.filter((k) => s.start < k.end && k.start < s.end).sort((a, b) => a.start - b.start);
    if (!hits.length) {
      kept.push(s);
      continue;
    }
    // uncovered remainders of s, trimmed of spaces/punctuation at the edges
    let cursor = s.start;
    const pieces: [number, number][] = [];
    for (const h of hits) {
      if (h.start > cursor) pieces.push([cursor, h.start]);
      cursor = Math.max(cursor, h.end);
    }
    if (cursor < s.end) pieces.push([cursor, s.end]);
    for (let [a, b] of pieces) {
      while (a < b && /[^\p{L}\p{N}]/u.test(s.text[a - s.start])) a++;
      while (b > a && /[^\p{L}\p{N}]/u.test(s.text[b - 1 - s.start])) b--;
      if (b - a < 2) continue;
      kept.push({ ...s, start: a, end: b, text: s.text.slice(a - s.start, b - s.start) });
    }
  }
  return kept.sort((a, b) => a.start - b.start);
}

/** Placeholder numbers already present in the input ("пишува [ИМЕ_1]"), so ours never collide with them. */
function takenPlaceholders(text: string): Set<string> {
  const taken = new Set<string>();
  for (const m of text.matchAll(PH_RE)) {
    const type = ALIAS_TO_TYPE.get(m[2].toUpperCase());
    if (type) taken.add(`${type}_${Number(m[4])}`);
  }
  return taken;
}

export function applyMask(text: string, spans: Span[]): MaskResult {
  const resolved = resolveOverlaps(spans);
  const map: Record<string, string> = {};
  const byValue = new Map<string, string>(); // same value -> same placeholder
  const counters: Record<string, number> = {};
  const taken = takenPlaceholders(text);

  let out = "";
  let cursor = 0;
  for (const s of resolved) {
    const key = `${s.type}::${s.text}`;
    let ph = byValue.get(key);
    if (!ph) {
      do counters[s.type] = (counters[s.type] ?? 0) + 1;
      while (taken.has(`${s.type}_${counters[s.type]}`));
      ph = `[${s.type}_${counters[s.type]}]`;
      byValue.set(key, ph);
      map[ph] = s.text;
    }
    out += text.slice(cursor, s.start) + ph;
    cursor = s.end;
  }
  out += text.slice(cursor);
  return { masked: out, map, spans: resolved };
}

export interface DetectorRun {
  name: "gliner" | "llm";
  model: string;
  ok: boolean;
  ms: number;
  error?: string;
}

/**
 * Regex first, then the configured model detectors (GLiNER and/or the LLM, in parallel), then the offline
 * heuristics. `llmUsed` is true only when every configured detector answered; `llmError` joins the failures.
 */
export async function mask(
  text: string,
  opts: { detector?: LlmConfig | null; gliner?: GlinerConfig | null } = {},
): Promise<MaskResult & { llmUsed: boolean; llmError?: string; detectors: DetectorRun[] }> {
  const spans = detectRegex(text);
  // detectors only need context for names/addresses: values the regex layer already found are replaced
  // before the text leaves the machine (entities are then located in the original text)
  const forDetector = applyMask(text, spans).masked;

  const jobs: { name: DetectorRun["name"]; cfg: LlmConfig; run: () => Promise<typeof spans> }[] = [];
  if (opts.gliner) {
    const g = opts.gliner;
    jobs.push({ name: "gliner", cfg: g, run: () => detectGliner(text, g, forDetector) });
  }
  if (opts.detector) {
    const d = opts.detector;
    jobs.push({ name: "llm", cfg: d, run: () => detectLlm(text, d, forDetector) });
  }
  const detectors = await Promise.all(
    jobs.map(async (j): Promise<DetectorRun> => {
      const t0 = Date.now();
      try {
        if (!isTrustedEndpoint(j.cfg.baseUrl))
          throw new Error("detector host is not trusted (allowed: localhost, LITELLM_BASE_URL host, TRUSTED_DETECTOR_HOSTS)");
        spans.push(...(await j.run()));
        return { name: j.name, model: j.cfg.model, ok: true, ms: Date.now() - t0 };
      } catch (e) {
        return { name: j.name, model: j.cfg.model, ok: false, ms: Date.now() - t0, error: (e as Error).message };
      }
    }),
  );
  // heuristic always runs; it only fills gaps the models missed (lowest priority)
  spans.push(...detectNamesHeuristic(text), ...detectAddressesHeuristic(text));

  const failed = detectors.filter((d) => !d.ok);
  const llmUsed = detectors.length > 0 && failed.length === 0;
  const llmError = failed.length ? failed.map((d) => `${d.model}: ${d.error}`).join(" | ") : undefined;
  return { ...applyMask(text, spans), llmUsed, llmError, detectors };
}

// ---------------- restore ----------------
// Placeholder type -> every spelling a model might produce (Cyrillic + Latin transliterations).
const TYPE_ALIASES: Record<string, string[]> = {
  ЕМБГ: ["ЕМБГ", "EMBG"],
  ЕДБ: ["ЕДБ", "EDB"],
  IBAN: ["IBAN", "ИБАН"],
  КАРТИЧКА: ["КАРТИЧКА", "KARTICHKA", "KARTICKA", "KARTIČKA"],
  ТЕЛЕФОН: ["ТЕЛЕФОН", "TELEFON"],
  ЕМАИЛ: ["ЕМАИЛ", "EMAIL", "E-MAIL", "ИМЕЈЛ"],
  РЕГИСТАРСКА: ["РЕГИСТАРСКА", "REGISTARSKA"],
  ИМЕ: ["ИМЕ", "IME"],
  АДРЕСА: ["АДРЕСА", "ADRESA"],
  ОРГАНИЗАЦИЈА: ["ОРГАНИЗАЦИЈА", "ORGANIZACIJA", "ORGANIZACIA"],
};
const ALIAS_TO_TYPE = new Map<string, string>();
for (const [type, aliases] of Object.entries(TYPE_ALIASES)) {
  for (const a of aliases) ALIAS_TO_TYPE.set(a.toUpperCase(), type);
}
const ALIAS_RE = [...ALIAS_TO_TYPE.keys()]
  .sort((a, b) => b.length - a.length)
  .map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");

// [ИМЕ_1]  (ИМЕ 1)  `IME-1`  ИМЕ1  [ име_1 ]  **IME_1**  — wrappers [] () `` are consumed;
// * / ** are left in place so markdown bold/italic survives ("**Марија Петровска**").
const PH_RE = new RegExp(
  String.raw`(?:([\[(\x60])\s*)?(?<![\p{L}\p{N}])(${ALIAS_RE})([_\- ]?)(\d+)(?![\p{L}\p{N}])(?:\s*([\])\x60]))?`,
  "giu",
);
const PAIRS: Record<string, string> = { "[": "]", "(": ")", "`": "`" };

/** Put real values back, tolerating the ways models mangle placeholders. */
export function restore(text: string, map: Record<string, string>): string {
  return text.replace(
    PH_RE,
    (whole, open: string | undefined, alias: string, sep: string, n: string, close: string | undefined) => {
      const type = ALIAS_TO_TYPE.get(alias.toUpperCase());
      const value = type && map[`[${type}_${n}]`];
      if (!value) return whole;
      const wrapped = open !== undefined && close === PAIRS[open];
      // bare lowercase with a space or no separator ("наведете адреса 1") is prose, not a placeholder
      if (!wrapped && (sep === " " || sep === "") && alias !== alias.toUpperCase()) return whole;
      if (wrapped) return value;
      // unpaired bracket/paren: keep it, replace just the placeholder
      return (open ?? "") + value + (close ?? "");
    },
  );
}

/**
 * Bracketed blanks the model left for the user to fill: "[Внесете датум]", "[Име на банката]".
 * Ignores markdown links "[text](url)" and checkboxes "[ ]"/"[x]".
 */
const BLANK_RE = /\[([^\[\]\n]*\p{L}[^\[\]\n]*)\](?!\()/gu;
export function findUnfilled(text: string): string[] {
  return [...text.matchAll(BLANK_RE)].filter((m) => m[1].trim().length > 1).map((m) => m[0]);
}
