import type { Span, EntityType } from "../types.js";
import { chat, LlmError, type ChatMessage, type LlmConfig } from "../llm.js";
import { CITIES, SURNAME_SUFFIX } from "./regex.js";
import { FIRST_NAMES } from "./names.js";

const SYSTEM = `Ти си детектор на лични податоци за македонски текст.
Најди ги САМО:
- ИМЕ: име и/или презиме на конкретно лице (приватно лице, не јавна личност).
- АДРЕСА: улица/булевар со број, евентуално со град („ул. Илинденска 5, Тетово“).
Не враќај: броеви, телефони, емаили, IBAN, ЕМБГ, датуми; градови сами по себе; институции,
фирми, министерства, општини, болници, училишта, банки; дијагнози, професии или општи зборови.
Враќај го текстот ТОЧНО како што стои (истиот подниз, ист падеж).
Одговори само со JSON: {"entities":[{"type":"ИМЕ|АДРЕСА","text":"..."}]}. Ако нема ништо: {"entities":[]}.`;

// Few-shot examples. Kept distinct from eval/dataset.json so the eval doesn't leak into the prompt.
const FEW_SHOT: ChatMessage[] = [
  { role: "user", content: "Вчера разговарав со Добрила Анастасова за кредитот." },
  { role: "assistant", content: '{"entities":[{"type":"ИМЕ","text":"Добрила Анастасова"}]}' },
  { role: "user", content: "Пратката оди на ул. Гоце Делчев 12, Струга, за Арбен Џафери." },
  {
    role: "assistant",
    content: '{"entities":[{"type":"АДРЕСА","text":"ул. Гоце Делчев 12, Струга"},{"type":"ИМЕ","text":"Арбен Џафери"}]}',
  },
  { role: "user", content: "Агенцијата за вработување и Државниот завод за статистика во Велес објавија нови податоци." },
  { role: "assistant", content: '{"entities":[]}' },
];

const ALLOWED: EntityType[] = ["ИМЕ", "АДРЕСА"];

const CITY_SET = new Set(CITIES);
const INSTITUTIONS_EXACT = new Set(["ФИНКИ", "УКИМ", "УЈП", "Народна банка", "Народната банка"]);
const INSTITUTION_PREFIXES = ["Министерство", "Општина", "ЈЗУ", "Клиничка болница"];

/** Post-filter: reject LLM entities that are almost never personal data. Exported for tests. */
export function isPlausibleLlmEntity(type: EntityType, text: string): boolean {
  if (CITY_SET.has(text)) return false;
  if (INSTITUTIONS_EXACT.has(text) || INSTITUTION_PREFIXES.some((p) => text.startsWith(p))) return false;
  if (/\p{N}/u.test(text) && type !== "АДРЕСА") return false; // digits belong to the regex layer
  if (/^\p{Ll}/u.test(text) && !(type === "АДРЕСА" && /^(?:ул\.|улица|бул\.|булевар)/.test(text)) && !isLowercaseName(type, text))
    return false;
  if (type === "АДРЕСА" && !/\s/.test(text)) return false; // a single word is a place, not an address
  return true;
}

// "потпис: шејла тестова": people do type names in lowercase. Keep a lowercase ИМЕ only when it has 2+ words
// and looks like a name (Macedonian surname suffix or a known first name), so "акутен бронхитис" still goes.
const LOWER_SURNAME_RE = new RegExp(`${SURNAME_SUFFIX}$`, "u");
function isLowercaseName(type: EntityType, text: string): boolean {
  if (type !== "ИМЕ") return false;
  const words = text.split(/\s+/);
  if (words.length < 2 || !words.every((w) => /^\p{L}+(?:-\p{L}+)?$/u.test(w))) return false;
  const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
  return LOWER_SURNAME_RE.test(words.at(-1)!) || FIRST_NAMES.has(cap(words[0]));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Asks the detector for names/addresses. `sendText` is what actually leaves the machine (the caller
 * pre-masks structured values in it); returned entities are located in the original `text`.
 * Throws on any failure, including unparseable output, so callers can tell "nothing found" from "detector broken".
 */
export async function detectLlm(text: string, cfg: LlmConfig, sendText = text): Promise<Span[]> {
  const raw = await chat(
    cfg,
    [{ role: "system", content: SYSTEM }, ...FEW_SHOT, { role: "user", content: sendText }],
    { json: true, timeoutMs: 45_000 },
  );

  let parsed: { entities?: { type: string; text: string }[] };
  try {
    // some models wrap JSON in ```json fences
    parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    throw new LlmError(`detector returned invalid JSON: ${raw.slice(0, 80)}`, -3);
  }
  if (!Array.isArray(parsed?.entities)) throw new LlmError("detector JSON has no entities array", -3);

  const spans: Span[] = [];
  for (const e of parsed.entities) {
    const type = e.type as EntityType;
    const needle = (e.text ?? "").trim();
    if (!ALLOWED.includes(type) || needle.length < 2) continue;
    if (!isPlausibleLlmEntity(type, needle)) continue;
    // whole-word occurrences only: "Охрид" must not match inside "Охридски"
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(needle)}(?![\\p{L}\\p{N}])`, "gu");
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      spans.push({ type, start, end: start + needle.length, text: needle, source: "llm" });
    }
  }
  return spans;
}
