import type { Span, EntityType } from "../types.js";
import { isValidEmbg, isValidIban, isValidLuhn } from "./validators.js";
import { FIRST_NAMES } from "./names.js";

// JS \b is ASCII-only, so use Unicode-aware lookarounds instead.
const NOT_DIGIT_BEFORE = String.raw`(?<![\p{L}\p{N}])`;
const NOT_DIGIT_AFTER = String.raw`(?![\p{L}\p{N}])`;

interface Rule {
  type: EntityType;
  re: RegExp;
  validate?: (m: string, text: string, index: number) => boolean;
}

const TAX_HINT = /(ЕДБ|EDB|даночен|даночниот|даночна|МК\s?$|MK\s?$)/i;
// "4030998123456 (ЕДБ)": the label can also come right after the number
const TAX_HINT_AFTER = /^\s*[(\[]?\s*(?:ЕДБ|EDB)(?!\p{L})/iu;
// An explicitly labelled ЕМБГ is masked even when the checksum fails (a typo is still someone's ID).
const EMBG_LABEL = /(?:ЕМБГ|EMBG|матичен\s+број)\s*[:.\-]?\s*$/iu;
const PLATE_CODES_LATIN = ["sk", "oh", "bt", "ku", "te", "pp", "st", "ko", "gv", "ve", "ka", "sr", "pe", "ki", "de", "ge", "ne", "ra", "su", "be", "kp", "kr", "ks", "mb", "db", "dk", "kc", "vi"];

const rules: Rule[] = [
  // IBAN first (it contains long digit runs we don't want eaten by other rules)
  {
    type: "IBAN",
    re: new RegExp(`${NOT_DIGIT_BEFORE}MK\\s?\\d{2}(?:\\s?\\d){15}${NOT_DIGIT_AFTER}`, "giu"),
    validate: (m) => isValidIban(m),
  },
  // Foreign IBANs (DE89 3704 0044 ...), mod-97 checked; MK is handled above
  {
    type: "IBAN",
    re: new RegExp(`${NOT_DIGIT_BEFORE}(?!MK)[A-Z]{2}\\d{2}(?:\\s?[A-Z0-9]){11,30}${NOT_DIGIT_AFTER}`, "gu"),
    validate: (m) => isValidIban(m),
  },
  // 13-digit numbers (also written DDMMYYY-RRBBBK): ЕМБГ if the checksum + date work or it is labelled ЕМБГ,
  // otherwise ЕДБ if there's a tax hint nearby
  {
    type: "ЕМБГ",
    re: new RegExp(`${NOT_DIGIT_BEFORE}\\d{7}-?\\d{6}${NOT_DIGIT_AFTER}`, "gu"),
    validate: (m, text, i) =>
      isValidEmbg(m.replace("-", "")) || EMBG_LABEL.test(text.slice(Math.max(0, i - 20), i)),
  },
  {
    type: "ЕДБ",
    re: new RegExp(`${NOT_DIGIT_BEFORE}(?:МК|MK)?\\s?4\\d{12}${NOT_DIGIT_AFTER}`, "gu"),
    validate: (m, text, i) => {
      const digits = m.replace(/\D/g, "");
      if (isValidEmbg(digits) && !/^(МК|MK)/.test(m.trim())) return false;
      const before = text.slice(Math.max(0, i - 25), i);
      return /^(МК|MK)/.test(m.trim()) || TAX_HINT.test(before) || TAX_HINT_AFTER.test(text.slice(i + m.length));
    },
  },
  {
    type: "КАРТИЧКА",
    re: new RegExp(`${NOT_DIGIT_BEFORE}(?:\\d[ -]?){12,18}\\d${NOT_DIGIT_AFTER}`, "gu"),
    validate: (m) => {
      const d = m.replace(/\D/g, "");
      return d.length >= 15 && !isValidEmbg(d) && isValidLuhn(d);
    },
  },
  // Mobile: +389 7x xxx xxx / 07x xxx xxx ; landline: 02 xxx xxxx, 046 xxx xxx
  {
    type: "ТЕЛЕФОН",
    re: new RegExp(
      `${NOT_DIGIT_BEFORE}(?:(?:\\+|00)389[\\s/-]?|0)(?:7\\d|[2-4]\\d?)(?:[\\s/-]?\\d){6,7}${NOT_DIGIT_AFTER}`,
      "gu",
    ),
  },
  {
    type: "ЕМАИЛ",
    // Unicode-aware: "тест@example.mk" and Cyrillic domains are emails too
    re: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu,
  },
  // Plates: SK 1234 AB / СК-1234-АБ / OH 123 AB (Latin or Cyrillic)
  {
    type: "РЕГИСТАРСКА",
    re: new RegExp(
      `${NOT_DIGIT_BEFORE}(?:SK|СК|OH|ОХ|BT|БТ|KU|КУ|TE|ТЕ|PP|ПП|ST|СТ|KO|КО|GV|ГВ|VE|ВЕ|KA|КА|SR|СР|PE|ПЕ|KI|КИ|DE|ДЕ|GE|ГЕ|NE|НЕ|RA|РА|SU|СУ|BE|БЕ|KP|КП|KR|КР|KS|КС|MB|МБ|DB|ДБ|DK|ДК|KC|КЧ|ВИ|VI)[\\s-]?\\d{3,4}[\\s-]?[A-ZА-Ш]{2}${NOT_DIGIT_AFTER}`,
      "gu",
    ),
  },
  // Lowercase Latin plates as typed in chats: "sk-1234-ab", "sk1234ab". Hyphens or nothing only:
  // with spaces it would also match prose like "te 100 km".
  {
    type: "РЕГИСТАРСКА",
    re: new RegExp(
      `${NOT_DIGIT_BEFORE}(?:${PLATE_CODES_LATIN.join("|")})(?:-\\d{3,4}-|\\d{3,4})[a-z]{2}${NOT_DIGIT_AFTER}`,
      "gu",
    ),
  },
];

export function detectRegex(text: string): Span[] {
  const spans: Span[] = [];
  for (const rule of rules) {
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      const raw = m[0];
      // trim leading whitespace the optional groups may have caught
      const lead = raw.length - raw.trimStart().length;
      const value = raw.trim();
      const start = (m.index ?? 0) + lead;
      if (rule.validate && !rule.validate(value, text, start)) continue;
      spans.push({ type: rule.type, start, end: start + value.length, text: value, source: "regex" });
    }
  }
  return spans;
}

// ---------- Offline name heuristic (fallback when the LLM is down) ----------
// "Име Презиме" where the surname has a typical Macedonian suffix.
const UP = "[А-ЯЃЅЈЉЊЌЏ]";
const LO = "[а-шѓѕјљњќџ]";
export const SURNAME_SUFFIX = "(?:ски|ска|цки|цка|шки|шка|ов|ова|ев|ева|ин|ина|иќ|иќка|ич|ај)";
const NAME_RE = new RegExp(
  `(?<!\\p{L})${UP}${LO}+\\s+${UP}${LO}*${SURNAME_SUFFIX}(?!\\p{L})`,
  "gu",
);

// Capitalised words that are not first names: common nouns ("Фирмата Петровски" is a company)
// and sentence-initial function words ("До Општина", "Според Стојанов").
const NOT_FIRST_NAMES = new Set([
  "Фирмата", "Фирма", "Компанијата", "Друштвото", "Господинот", "Госпоѓата", "Господин", "Госпоѓа",
  "Улица", "Улицата", "Улиците", "Булевар", "Булеварот", "Општина", "Општината", "Град", "Градот",
  "Семејството", "Здраво", "Почитуван", "Почитувана", "Почитувани",
  "До", "Од", "Во", "За", "На", "Кај", "Според", "Со", "Без", "При", "По", "Пред", "Под", "Над",
  "Меѓу", "Преку", "Кон", "Околу", "Заради", "Поради", "Освен", "И", "Или", "Но", "Дека", "Како",
  "Министерството", "Министерство", "Агенцијата", "Управата", "Судот", "Банката", "Болницата",
  "Клиниката", "Универзитетот", "Факултетот", "Училиштето", "Пациентот", "Пациентката",
]);

// "KnownFirstName + Capitalised word": catches surnames without a Macedonian suffix (Хасан Бајрами).
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const KNOWN_FIRST = [...FIRST_NAMES].sort((a, b) => b.length - a.length).map(escapeRe).join("|");
const DICT_NAME_RE = new RegExp(
  String.raw`(?<!\p{L})(?:${KNOWN_FIRST})\s+\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?(?!\p{L})`,
  "gu",
);

// A name right after a street word is a street name: "ул. Орце Николов", "улиците Македонија и Орце Николов".
const STREET_CONTEXT = new RegExp(
  String.raw`(?<!\p{L})(?:[Уу]л\.|[Уу]лица(?:та)?|[Уу]лиците|[Бб]ул\.|[Бб]улевар(?:от|ите)?)\s*` +
    String.raw`(?:[\p{Lu}\d][\p{L}\d.]*\s+){0,4}(?:и\s+)?$`,
  "u",
);

// A name right after an institution/landmark word is the institution's name, not a person:
// "ООУ Никола Карев", "Болница Св. Наум Охридски", "СОУ „Гоце Делчев“", "Плоштадот Македонија".
const INSTITUTION_CONTEXT = new RegExp(
  String.raw`(?<!\p{L})(?:[Уу]чилиште(?:то)?|О?ОУ|СОУ|[Гг]имназија(?:та)?|[Бб]олница(?:та)?|[Кк]линика(?:та)?|` +
    String.raw`Св\.|Свети|[Фф]акултет(?:от)?|[Бб]иблиотека(?:та)?|[Пп]лоштад(?:от)?|[Мм]ост(?:от)?|` +
    String.raw`[Сс]портска(?:та)?\s+сала)\s*["„“«]?\s*$`,
  "u",
);

export function detectNamesHeuristic(text: string): Span[] {
  const candidates: Span[] = [];

  // suffix rule; if the first word is a stop word, retry from the second word ("Кај Марина Петровска")
  NAME_RE.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = NAME_RE.exec(text)); ) {
    const first = m[0].split(/\s+/)[0];
    if (NOT_FIRST_NAMES.has(first)) {
      NAME_RE.lastIndex = m.index + first.length;
      continue;
    }
    candidates.push({ type: "ИМЕ", start: m.index, end: m.index + m[0].length, text: m[0], source: "heuristic" });
  }
  for (const m of text.matchAll(DICT_NAME_RE)) {
    const second = m[0].split(/\s+/)[1];
    if (NOT_FIRST_NAMES.has(second)) continue;
    const start = m.index ?? 0;
    candidates.push({ type: "ИМЕ", start, end: start + m[0].length, text: m[0], source: "heuristic" });
  }

  const addresses = detectAddressesHeuristic(text);
  const out: Span[] = [];
  for (const c of candidates.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (addresses.some((a) => c.start < a.end && a.start < c.end)) continue; // inside an address
    const before = text.slice(Math.max(0, c.start - 80), c.start);
    if (STREET_CONTEXT.test(before)) continue; // street name
    if (INSTITUTION_CONTEXT.test(before)) continue; // school/hospital/square named after a person
    if (out.some((o) => c.start < o.end && o.start < c.end)) continue; // both rules hit the same name
    out.push(c);
  }
  return out;
}

// ---------- Offline address heuristic (fallback when the LLM is down) ----------
// "ул./улица/бул./булевар" + 1–4 name words + optional "бр./број" + house number (12, 12а, 45/3),
// optionally followed by ", <known city>". Standalone city names never match (the prefix is required).
export const CITIES = [
  "Скопје", "Тетово", "Битола", "Куманово", "Прилеп", "Охрид", "Велес", "Штип", "Гостивар", "Струмица",
  "Кавадарци", "Кочани", "Кичево", "Струга", "Радовиш", "Гевгелија", "Дебар", "Крива Паланка",
  "Свети Николе", "Неготино", "Делчево", "Виница", "Ресен", "Пробиштип", "Берово", "Кратово",
  "Крушево", "Македонски Брод", "Валандово", "Демир Хисар",
];
const STREET_WORD = String.raw`${UP}${LO}*\.?`; // "Партизански", "Св.", "Илинден"
const FIRST_STREET_WORD = String.raw`(?:\d{1,2}|${STREET_WORD})`; // "11 Октомври", "8 Септември"
const ADDRESS_RE = new RegExp(
  String.raw`(?<!\p{L})(?:[Уу]л\.|[Уу]лица|[Бб]ул\.|[Бб]улевар)\s*` +
    String.raw`${FIRST_STREET_WORD}(?:\s+${STREET_WORD}){0,3}` +
    String.raw`,?\s+(?:(?:бр\.|број)\s*)?` +
    String.raw`\d{1,4}[а-шa-z]?(?:\/\d{1,4})?(?![\p{L}\p{N}])` +
    String.raw`(?:,\s*(?:${CITIES.join("|")})(?!\p{L}))?`,
  "gu",
);

export function detectAddressesHeuristic(text: string): Span[] {
  const out: Span[] = [];
  for (const m of text.matchAll(ADDRESS_RE)) {
    const start = m.index ?? 0;
    out.push({ type: "АДРЕСА", start, end: start + m[0].length, text: m[0], source: "heuristic" });
  }
  return out;
}
