import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidEmbg, makeEmbg, isValidIban, makeMkIban, isValidLuhn } from "../src/detectors/validators.js";
import { detectRegex, detectNamesHeuristic, detectAddressesHeuristic } from "../src/detectors/regex.js";
import { mask, restore, findUnfilled } from "../src/shield.js";

const EMBG = makeEmbg(15, 3, 995, 45, 512); // fake but valid
const IBAN = makeMkIban("250120000058984");

test("validators", () => {
  assert.ok(isValidEmbg(EMBG));
  assert.ok(!isValidEmbg("1234567890123"));
  assert.ok(!isValidEmbg("3213995455126")); // month 13
  assert.ok(isValidIban(IBAN));
  assert.ok(!isValidIban("MK07250120000058985"));
  assert.ok(isValidLuhn("4111 1111 1111 1111"));
  assert.ok(!isValidLuhn("4111 1111 1111 1112"));
});

test("regex finds structured data", () => {
  const ibanSpaced = IBAN.replace(/(.{4})/g, "$1 ").trim();
  const text = `ЕМБГ ${EMBG}, сметка ${ibanSpaced}, тел. 070 123 456, мејл ana.k@gmail.com, кола SK 1234 AB, ЕДБ 4030998123456.`;
  const types = detectRegex(text).map((s) => s.type).sort();
  assert.deepEqual(types, ["IBAN", "ЕДБ", "ЕМАИЛ", "ЕМБГ", "РЕГИСТАРСКА", "ТЕЛЕФОН"].sort());
});

test("no false positives on ordinary numbers", () => {
  const text = "Цената е 1500 денари, а во 2026 година имаше 1234567 посетители. Бројот на фактура е 1234567890123.";
  assert.equal(detectRegex(text).length, 0);
});

test("phone formats", () => {
  for (const p of ["+389 70 123 456", "00389 75 222 333", "071/234-567", "02 3123 456", "046 123 456"]) {
    assert.equal(detectRegex(`Јави се на ${p} утре.`)[0]?.type, "ТЕЛЕФОН", p);
  }
});

test("name heuristic", () => {
  const names = detectNamesHeuristic("Разговарав со Марија Петровска и Горан Стојанов во Скопје.").map((s) => s.text);
  assert.deepEqual(names, ["Марија Петровска", "Горан Стојанов"]);
});

test("mask -> restore round-trip, same value gets same placeholder", async () => {
  const text = `Марија Петровска има ЕМБГ ${EMBG}. Повторно: ${EMBG}.`;
  const m = await mask(text); // no LLM -> regex + heuristic
  assert.ok(!m.masked.includes(EMBG));
  assert.ok(!m.masked.includes("Петровска"));
  assert.equal(m.masked.match(/\[ЕМБГ_1\]/g)?.length, 2);
  assert.equal(restore(m.masked, m.map), text);
});

test("restore tolerates mangled placeholders", () => {
  const map = { "[ИМЕ_1]": "Марија Петровска" };
  assert.equal(restore("Почитувана [ИМЕ 1],", map), "Почитувана Марија Петровска,");
  assert.equal(restore("Почитувана ИМЕ_1,", map), "Почитувана Марија Петровска,");
});

test("heuristic skips common nouns before surnames", () => {
  assert.equal(detectNamesHeuristic("Фирмата Петровски Транс ДООЕЛ ќе гарантира.").length, 0);
});

test("address heuristic: Macedonian street formats", () => {
  const cases: [string, string][] = [
    ["Живеам на ул. Партизански Одреди бр. 21 веќе 5 години.", "ул. Партизански Одреди бр. 21"],
    ["Канцеларијата е на бул. Илинден 45/3.", "бул. Илинден 45/3"],
    ["Адреса: улица Македонија бр. 12а", "улица Македонија бр. 12а"],
    ["Пратете на ул. Јане Сандански 15, Скопје до петок.", "ул. Јане Сандански 15, Скопје"],
    ["Седиштето е на Булевар Св. Климент Охридски број 58, Битола.", "Булевар Св. Климент Охридски број 58, Битола"],
    ["Стан на бул. 11 Октомври 25 е продаден.", "бул. 11 Октомври 25"],
    ["Ул. Маршал Тито бр. 7/2, Тетово", "Ул. Маршал Тито бр. 7/2, Тетово"],
  ];
  for (const [text, expected] of cases) {
    const found = detectAddressesHeuristic(text).map((s) => s.text);
    assert.deepEqual(found, [expected], text);
  }
});

test("address heuristic: no false positives", () => {
  for (const text of [
    "Се селам во Скопје, а сестра ми е во Тетово.",
    "Улицата беше полна со луѓе по 21 часот.",
    "Фактура бр. 2024 за 12 производи, платено во Охрид.",
  ]) {
    assert.deepEqual(detectAddressesHeuristic(text), [], text);
  }
});

test("mask hides addresses offline (street name not taken as a person)", async () => {
  const m = await mask("Испратете ја пратката на ул. Јане Сандански 15, Скопје.");
  assert.equal(m.masked, "Испратете ја пратката на [АДРЕСА_1].");
});

test("name heuristic: dictionary first names without a Macedonian surname suffix", () => {
  const names = detectNamesHeuristic(
    "Пријавата ја поднесоа Хасан Бајрами, Ајше Мемети и Ердоган Рамадани, а потпиша Arben Krasniqi.",
  ).map((s) => s.text);
  assert.deepEqual(names, ["Хасан Бајрами", "Ајше Мемети", "Ердоган Рамадани", "Arben Krasniqi"]);
});

test("name heuristic: function words and street names are not people", () => {
  assert.deepEqual(detectNamesHeuristic("До Општина Куманово. Според Стојанов е во ред."), []);
  assert.deepEqual(detectNamesHeuristic("Кај Марина Петровска").map((s) => s.text), ["Марина Петровска"]);
  assert.deepEqual(detectNamesHeuristic("Ги затворија улиците Македонија и Орце Николов."), []);
  assert.deepEqual(detectNamesHeuristic("Живее на ул. Орце Николов 5, Скопје."), []);
});

test("name heuristic: institutions named after people are not people", () => {
  for (const text of [
    "Ученикот оди во ООУ Никола Карев во Скопје.",
    "Пациентот е префрлен во Болница Св. Наум Охридски.",
    "Натпреварот го доби СОУ Гоце Делчев од Штип.",
    "Средбата е во СОУ „Гоце Делчев“.",
    "Концертот е на Плоштадот Македонија, кај спортската сала Борис Трајковски.",
  ]) {
    assert.deepEqual(detectNamesHeuristic(text), [], text);
  }
  // a real person after the institution phrase is still caught
  assert.deepEqual(
    detectNamesHeuristic("Директорка на ООУ Никола Карев е Марија Петровска.").map((s) => s.text),
    ["Марија Петровска"],
  );
});

test("LLM post-filter drops cities, institutions, numbers, lowercase and one-word addresses", async () => {
  const { isPlausibleLlmEntity: ok } = await import("../src/detectors/llm.js");
  assert.equal(ok("АДРЕСА", "Охрид"), false);
  assert.equal(ok("ИМЕ", "ФИНКИ"), false);
  assert.equal(ok("ИМЕ", "Министерството за финансии"), false);
  assert.equal(ok("ИМЕ", "ЈЗУ Клиничка болница Битола"), false);
  assert.equal(ok("ИМЕ", "2027 година"), false);
  assert.equal(ok("ИМЕ", "акутен бронхитис"), false);
  assert.equal(ok("ИМЕ", "Весна"), true);
  assert.equal(ok("АДРЕСА", "ул. Илинденска бр. 104, Гостивар"), true);
});

test("resolveOverlaps: longer heuristic span beats a shorter llm span inside it", async () => {
  const { resolveOverlaps } = await import("../src/shield.js");
  const text = "Булевар Св. Климент Охридски број 58, Битола";
  const kept = resolveOverlaps([
    { type: "АДРЕСА", start: 0, end: text.length, text, source: "heuristic" },
    { type: "АДРЕСА", start: 38, end: 44, text: "Битола", source: "llm" },
  ]);
  assert.deepEqual(kept.map((s) => s.source), ["heuristic"]);
});

test("restore: case, Latin transliteration, separators and wrappers", () => {
  const map = {
    "[ИМЕ_1]": "Марија Петровска",
    "[ЕМБГ_1]": EMBG,
    "[АДРЕСА_2]": "ул. Илинденска 5, Тетово",
    "[КАРТИЧКА_1]": "4111 1111 1111 1111",
  };
  const cases: [string, string][] = [
    ["Почитувана [ИМЕ_1],", "Почитувана Марија Петровска,"],
    ["Почитувана [име_1],", "Почитувана Марија Петровска,"],
    ["Почитувана IME_1,", "Почитувана Марија Петровска,"],
    ["Почитувана [Ime-1],", "Почитувана Марија Петровска,"],
    ["Почитувана ИМЕ1,", "Почитувана Марија Петровска,"],
    ["Почитувана [ИМЕ 1],", "Почитувана Марија Петровска,"],
    ["Почитувана (IME_1),", "Почитувана Марија Петровска,"],
    ["Почитувана `ИМЕ_1`,", "Почитувана Марија Петровска,"],
    ["Почитувана **ИМЕ_1**,", "Почитувана **Марија Петровска**,"],
    ["Почитувана *[IME_1]*,", "Почитувана *Марија Петровска*,"],
    ["ЕМБГ: EMBG_1.", `ЕМБГ: ${EMBG}.`],
    ["Адреса: [ adresa_2 ]", "Адреса: ул. Илинденска 5, Тетово"],
    ["Картичка kartichka-1", "Картичка 4111 1111 1111 1111"],
    ["(лице: IME_1 и ADRESA_2)", "(лице: Марија Петровска и ул. Илинденска 5, Тетово)"],
  ];
  for (const [input, expected] of cases) assert.equal(restore(input, map), expected, input);
});

test("restore leaves prose and unknown placeholders alone", () => {
  const map = { "[АДРЕСА_1]": "ул. Илинденска 5, Тетово" };
  assert.equal(restore("Наведете адреса 1 и адреса 2.", map), "Наведете адреса 1 и адреса 2.");
  assert.equal(restore("Види [ИМЕ_9].", map), "Види [ИМЕ_9].");
  assert.equal(restore("IMEI_1 и SOME_IME_1", map), "IMEI_1 и SOME_IME_1");
});

test("findUnfilled lists the model's own bracketed blanks", () => {
  const answer =
    "До [Име на банката]\nПочитувани,\nЈас, Марија Петровска, барам одлагање до [Внесете датум].\n" +
    "Причина: [наведете причина]. Детали на [линк](https://example.mk). Чек: [ ] [x]";
  assert.deepEqual(findUnfilled(answer), ["[Име на банката]", "[Внесете датум]", "[наведете причина]"]);
  assert.deepEqual(findUnfilled("Сè е пополнето."), []);
});
