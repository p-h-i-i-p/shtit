/**
 * Generates eval/dataset.json. Run: npx tsx eval/build-dataset.ts
 * All personal data is synthetic. ЕМБГ/IBAN come from makeEmbg()/makeMkIban(), so they pass checksums.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeEmbg, makeMkIban, isValidEmbg, isValidIban } from "../src/detectors/validators.js";
import type { EntityType } from "../src/types.js";

interface Item {
  id: string;
  domain: string;
  text: string;
  expected: { type: EntityType; text: string }[];
}

const spaced = (iban: string) => iban.replace(/(.{4})/g, "$1 ").trim(); // MK07 3000 0000 0012 345

// --- synthetic identifiers ---
const E = [
  makeEmbg(15, 3, 985, 45, 123),
  makeEmbg(2, 11, 990, 41, 27),
  makeEmbg(28, 7, 978, 47, 315),
  makeEmbg(9, 1, 2, 45, 418), // born 2002
  makeEmbg(21, 5, 965, 44, 76),
  makeEmbg(30, 12, 999, 49, 204),
  makeEmbg(11, 9, 982, 48, 501),
  makeEmbg(4, 4, 974, 42, 330),
];
const I = [
  makeMkIban("300000000012345"),
  makeMkIban("210123456789012"),
  makeMkIban("250120000058984"),
  makeMkIban("380167890123456"),
  makeMkIban("270000012300045"),
];
const CARD = "4111 1111 1111 1111";
const CARD_PLAIN = "4111111111111111";

// 13-digit numbers that look like ЕМБГ but fail the control digit (for traps)
const badEmbg = (s: string) => s.slice(0, 12) + ((Number(s[12]) + 1) % 10);
const BAD1 = badEmbg(makeEmbg(1, 1, 990, 45, 7));
const BAD2 = badEmbg(makeEmbg(17, 6, 988, 41, 912));

const items: Item[] = [
  // ---------------- bank / loan ----------------
  {
    id: "bank-01", domain: "bank",
    text: `Барање за потрошувачки кредит. Подносител: Марија Петровска, ЕМБГ ${E[0]}, живее на ул. Партизански Одреди бр. 21, Скопје. Плата се уплаќа на сметка ${spaced(I[0])}. Контакт: +389 70 123 456.`,
    expected: [
      { type: "ИМЕ", text: "Марија Петровска" },
      { type: "ЕМБГ", text: E[0] },
      { type: "АДРЕСА", text: "ул. Партизански Одреди бр. 21, Скопје" },
      { type: "IBAN", text: spaced(I[0]) },
      { type: "ТЕЛЕФОН", text: "+389 70 123 456" },
    ],
  },
  {
    id: "bank-02", domain: "bank",
    text: `Почитувани, јас Горан Стојанов барам рефинансирање на станбениот кредит. Мојот IBAN е ${I[1]}, а за брз одговор пишете ми на goran.stojanov@gmail.com.`,
    expected: [
      { type: "ИМЕ", text: "Горан Стојанов" },
      { type: "IBAN", text: I[1] },
      { type: "ЕМАИЛ", text: "goran.stojanov@gmail.com" },
    ],
  },
  {
    id: "bank-03", domain: "bank",
    text: `Клиентот пријави сомнителна трансакција од 12.000 денари со картичка ${CARD}. Сопственик на картичката: Елена Димитровска, тел. 071/234-567.`,
    expected: [
      { type: "КАРТИЧКА", text: CARD },
      { type: "ИМЕ", text: "Елена Димитровска" },
      { type: "ТЕЛЕФОН", text: "071/234-567" },
    ],
  },
  {
    id: "bank-04", domain: "bank",
    text: `Фирмата Техно Плус ДООЕЛ со ЕДБ 4030999123456 бара овердрафт од 1.500.000 денари. Овластено лице: Бојан Ристовски (ЕМБГ ${E[1]}).`,
    expected: [
      { type: "ЕДБ", text: "4030999123456" },
      { type: "ИМЕ", text: "Бојан Ристовски" },
      { type: "ЕМБГ", text: E[1] },
    ],
  },
  {
    id: "bank-05", domain: "bank",
    text: `Гарант на кредитот е Ајше Мемети, ЕМБГ ${E[2]}, со адреса бул. Илинден 45/3, Тетово. Сметка за повлекување: ${spaced(I[2])}.`,
    expected: [
      { type: "ИМЕ", text: "Ајше Мемети" },
      { type: "ЕМБГ", text: E[2] },
      { type: "АДРЕСА", text: "бул. Илинден 45/3, Тетово" },
      { type: "IBAN", text: spaced(I[2]) },
    ],
  },

  // ---------------- medical ----------------
  {
    id: "med-01", domain: "medical",
    text: `Пациент: Никола Ангеловски, ЕМБГ ${E[3]}. Дијагноза: акутен бронхитис. Терапија: амоксицилин 500 mg 3x дневно, 7 дена. Контрола за 10 дена.`,
    expected: [
      { type: "ИМЕ", text: "Никола Ангеловски" },
      { type: "ЕМБГ", text: E[3] },
    ],
  },
  {
    id: "med-02", domain: "medical",
    text: `Упат до ЈЗУ Клиничка болница Битола за Сара Илиевска. Мајката Јована Стојанова може да се контактира на 047 223 456 или на jovana.st@yahoo.com.`,
    expected: [
      { type: "ИМЕ", text: "Сара Илиевска" },
      { type: "ИМЕ", text: "Јована Стојанова" },
      { type: "ТЕЛЕФОН", text: "047 223 456" },
      { type: "ЕМАИЛ", text: "jovana.st@yahoo.com" },
    ],
  },
  {
    id: "med-03", domain: "medical",
    text: `Отпусна листа: Александар Георгиев (ЕМБГ ${E[4]}), хоспитализиран од 03.02 до 09.02. Крвен притисок 140/90, шеќер 7,8 mmol/L. Живее на улица Македонија бр. 12а, Прилеп.`,
    expected: [
      { type: "ИМЕ", text: "Александар Георгиев" },
      { type: "ЕМБГ", text: E[4] },
      { type: "АДРЕСА", text: "улица Македонија бр. 12а, Прилеп" },
    ],
  },
  {
    id: "med-04", domain: "medical",
    text: `Закажан преглед кај кардиолог за Мартина Велкова во 09:30. Потсетник по SMS на 075 222 333.`,
    expected: [
      { type: "ИМЕ", text: "Мартина Велкова" },
      { type: "ТЕЛЕФОН", text: "075 222 333" },
    ],
  },
  {
    id: "med-05", domain: "medical",
    text: `Лабораториски наод за пациентот Хасан Бајрами, роден 1965, ЕМБГ ${E[5]}. Хемоглобин 128 g/L, леукоцити 6,4. Наодот е испратен на h.bajrami@outlook.com.`,
    expected: [
      { type: "ИМЕ", text: "Хасан Бајрами" },
      { type: "ЕМБГ", text: E[5] },
      { type: "ЕМАИЛ", text: "h.bajrami@outlook.com" },
    ],
  },

  // ---------------- municipality / government ----------------
  {
    id: "gov-01", domain: "government",
    text: `Барање за градежна дозвола. Инвеститор: Петар Наумовски, ЕМБГ ${E[6]}, адреса ул. Јане Сандански 15, Скопје. Катастарска парцела 1234/5, КО Аеродром.`,
    expected: [
      { type: "ИМЕ", text: "Петар Наумовски" },
      { type: "ЕМБГ", text: E[6] },
      { type: "АДРЕСА", text: "ул. Јане Сандански 15, Скопје" },
    ],
  },
  {
    id: "gov-02", domain: "government",
    text: `До Општина Куманово. Барам уверение за место на живеење. Христина Костадинова, бул. 11 Октомври 25, тел. 031 412 789.`,
    expected: [
      { type: "ИМЕ", text: "Христина Костадинова" },
      { type: "АДРЕСА", text: "бул. 11 Октомври 25" },
      { type: "ТЕЛЕФОН", text: "031 412 789" },
    ],
  },
  {
    id: "gov-03", domain: "government",
    text: `Даночна пријава за 2025 година. Обврзник: Филип Атанасов, ЕМБГ ${E[7]}. Поврат на данок на сметка ${I[3]}.`,
    expected: [
      { type: "ИМЕ", text: "Филип Атанасов" },
      { type: "ЕМБГ", text: E[7] },
      { type: "IBAN", text: I[3] },
    ],
  },
  {
    id: "gov-04", domain: "government",
    text: `Решение за комунална такса за возило со регистарски таблички SK 1234 AB, сопственик Ристе Зафиров, Ул. Маршал Тито бр. 7/2, Струмица.`,
    expected: [
      { type: "РЕГИСТАРСКА", text: "SK 1234 AB" },
      { type: "ИМЕ", text: "Ристе Зафиров" },
      { type: "АДРЕСА", text: "Ул. Маршал Тито бр. 7/2, Струмица" },
    ],
  },
  {
    id: "gov-05", domain: "government",
    text: `Регистрација на ДООЕЛ Пекара Здравје, ЕДБ МК4080012345678. Управител: Ивана Јовановска, ivana.jovanovska@pekara.mk, 02 3123 456.`,
    expected: [
      { type: "ЕДБ", text: "МК4080012345678" },
      { type: "ИМЕ", text: "Ивана Јовановска" },
      { type: "ЕМАИЛ", text: "ivana.jovanovska@pekara.mk" },
      { type: "ТЕЛЕФОН", text: "02 3123 456" },
    ],
  },

  // ---------------- HR / job applications ----------------
  {
    id: "hr-01", domain: "hr",
    text: `Апликација за позиција Junior Developer. Кандидат: Стефан Трајковски, stefan.trajkovski@gmail.com, +389 78 456 789. Дипломирал на ФИНКИ во 2023.`,
    expected: [
      { type: "ИМЕ", text: "Стефан Трајковски" },
      { type: "ЕМАИЛ", text: "stefan.trajkovski@gmail.com" },
      { type: "ТЕЛЕФОН", text: "+389 78 456 789" },
    ],
  },
  {
    id: "hr-02", domain: "hr",
    text: `Договор за вработување бр. 45/2025 со Ана Николова, ЕМБГ ${E[0]}. Нето плата 42.000 денари, исплата на ${spaced(I[4])}.`,
    expected: [
      { type: "ИМЕ", text: "Ана Николова" },
      { type: "ЕМБГ", text: E[0] },
      { type: "IBAN", text: spaced(I[4]) },
    ],
  },
  {
    id: "hr-03", domain: "hr",
    text: `Препорака: Дарко Митрев работеше кај нас 4 години како магационер. За повеќе информации јавете се на 070123456.`,
    expected: [
      { type: "ИМЕ", text: "Дарко Митрев" },
      { type: "ТЕЛЕФОН", text: "070123456" },
    ],
  },
  {
    id: "hr-04", domain: "hr",
    text: `Интервју закажано за понеделник во 11ч. Кандидатка Емилија Тасевска доаѓа од Охрид, адреса Булевар Св. Климент Охридски број 58, Битола. Е-пошта: emilija.t@hotmail.com.`,
    expected: [
      { type: "ИМЕ", text: "Емилија Тасевска" },
      { type: "АДРЕСА", text: "Булевар Св. Климент Охридски број 58, Битола" },
      { type: "ЕМАИЛ", text: "emilija.t@hotmail.com" },
    ],
  },
  {
    id: "hr-05", domain: "hr",
    text: `Барање за годишен одмор од 01.08 до 15.08. Вработен: Владимир Пешевски, сектор ИТ, мобилен 00389 72 345 678.`,
    expected: [
      { type: "ИМЕ", text: "Владимир Пешевски" },
      { type: "ТЕЛЕФОН", text: "00389 72 345 678" },
    ],
  },

  // ---------------- police / insurance ----------------
  {
    id: "ins-01", domain: "insurance",
    text: `Пријава за штета: сообраќајна незгода на бул. Партизански Одреди 70, Скопје. Учесници: возило СК-4521-АБ (возач Тони Спасовски) и возило OH 123 AB (возач Мила Јанева).`,
    expected: [
      { type: "АДРЕСА", text: "бул. Партизански Одреди 70, Скопје" },
      { type: "РЕГИСТАРСКА", text: "СК-4521-АБ" },
      { type: "ИМЕ", text: "Тони Спасовски" },
      { type: "РЕГИСТАРСКА", text: "OH 123 AB" },
      { type: "ИМЕ", text: "Мила Јанева" },
    ],
  },
  {
    id: "ins-02", domain: "insurance",
    text: `Полиса за каско бр. 2025-778812. Осигуреник: Љупчо Велиновски, ЕМБГ ${E[1]}, возило TE 5678 BC. Исплата на отштета на ${I[0]}.`,
    expected: [
      { type: "ИМЕ", text: "Љупчо Велиновски" },
      { type: "ЕМБГ", text: E[1] },
      { type: "РЕГИСТАРСКА", text: "TE 5678 BC" },
      { type: "IBAN", text: I[0] },
    ],
  },
  {
    id: "pol-01", domain: "police",
    text: `Записник: граѓанинот Ердоган Рамадани пријави кражба на паричник со лична карта и картичка ${CARD_PLAIN}. Пријавителот живее на ул. Илинденска бр. 104, Гостивар, тел. 042 215 330.`,
    expected: [
      { type: "ИМЕ", text: "Ердоган Рамадани" },
      { type: "КАРТИЧКА", text: CARD_PLAIN },
      { type: "АДРЕСА", text: "ул. Илинденска бр. 104, Гостивар" },
      { type: "ТЕЛЕФОН", text: "042 215 330" },
    ],
  },
  {
    id: "pol-02", domain: "police",
    text: `Сведок: Катерина Попова, ЕМБГ ${E[2]}, изјави дека возилото BT-2222-CD се оддалечило кон Охрид околу 23:15.`,
    expected: [
      { type: "ИМЕ", text: "Катерина Попова" },
      { type: "ЕМБГ", text: E[2] },
      { type: "РЕГИСТАРСКА", text: "BT-2222-CD" },
    ],
  },
  {
    id: "ins-03", domain: "insurance",
    text: `Здравствено осигурување за патување: осигуреник Марко Петрушевски, патува во Грција од 10.07 до 20.07. Контакт во итни случаи: сопругата Весна, 076 111 222.`,
    expected: [
      { type: "ИМЕ", text: "Марко Петрушевски" },
      { type: "ИМЕ", text: "Весна" }, // the insured person's wife: a real, identifiable person
      { type: "ТЕЛЕФОН", text: "076 111 222" },
    ],
  },

  // ---------------- everyday chat ----------------
  {
    id: "chat-01", domain: "chat",
    text: `Еј, ова е бројот на Ивана Јовановска: 078 987 654. Кажи ѝ дека те пратив јас.`,
    expected: [
      { type: "ИМЕ", text: "Ивана Јовановска" },
      { type: "ТЕЛЕФОН", text: "078 987 654" },
    ],
  },
  {
    id: "chat-02", domain: "chat",
    text: `Дојди утре кај мене на ул. Васил Главинов 3, Велес, во 8 навечер. Ако се изгубиш, ѕвони на 043 234 567.`,
    expected: [
      { type: "АДРЕСА", text: "ул. Васил Главинов 3, Велес" },
      { type: "ТЕЛЕФОН", text: "043 234 567" },
    ],
  },
  {
    id: "chat-03", domain: "chat",
    text: `Ми го позајми колата Кире Стојчевски, таблички KU 4455 MK, ама заборави да ми го даде клучот хаха.`,
    expected: [
      { type: "ИМЕ", text: "Кире Стојчевски" },
      { type: "РЕГИСТАРСКА", text: "KU 4455 MK" },
    ],
  },
  {
    id: "chat-04", domain: "chat",
    text: `Префрли ми ги 3000 ден за концертот на ${spaced(I[1])}, на име Тамара Ристеска. Фала!`,
    expected: [
      { type: "IBAN", text: spaced(I[1]) },
      { type: "ИМЕ", text: "Тамара Ристеска" },
    ],
  },
  {
    id: "chat-05", domain: "chat",
    text: `Кога ќе стигнеш во Скопје, пиши ми на viktor.n@gmail.com или на вибер +389 71 555 444. Поздрав, Виктор Најдовски.`,
    expected: [
      { type: "ЕМАИЛ", text: "viktor.n@gmail.com" },
      { type: "ТЕЛЕФОН", text: "+389 71 555 444" },
      { type: "ИМЕ", text: "Виктор Најдовски" },
    ],
  },

  // ---------------- traps: no personal data ----------------
  {
    id: "trap-01", domain: "trap",
    text: `Фактура бр. 2024-00157 од 12.03.2024, износ 12.500 денари со вклучен ДДВ од 18%. Рок за плаќање 30 дена.`,
    expected: [],
  },
  {
    id: "trap-02", domain: "trap",
    text: `Бројот на предметот е ${BAD1} и е заведен во УЈП на 14.11.2025.`,
    expected: [],
  },
  {
    id: "trap-03", domain: "trap",
    text: `Студентите од ФИНКИ при УКИМ во Скопје имаат испит на 15.06.2025 во 10:30 часот во амфитеатар 138.`,
    expected: [],
  },
  {
    id: "trap-04", domain: "trap",
    text: `Цената на станот е 85.000 евра, квадратурата 72 m2, изграден во 1998 година, на 4 кат од 8.`,
    expected: [],
  },
  {
    id: "trap-05", domain: "trap",
    text: `Сериски број на уредот: ${BAD2}. Гаранцијата важи до 2027 година.`,
    expected: [],
  },
  {
    id: "trap-06", domain: "trap",
    text: `Министерството за финансии и Народната банка објавија дека инфлацијата во ноември е 3,2%, а курсот е 61,5 денари за евро.`,
    expected: [],
  },
  {
    id: "trap-07", domain: "trap",
    text: `Град Скопје и Општина Центар ги затвораат улиците Македонија и Орце Николов за 1 мај од 08:00 до 14:00.`,
    expected: [],
  },
  {
    id: "trap-08", domain: "trap",
    text: `Нарачка 0012345678901: 2 x монитор по 9.990 ден, вкупно 19.980 ден. Подигнување во Тетово, Битола или Охрид.`,
    expected: [],
  },
];

// ---- sanity checks: every expected string occurs in its text, every ЕМБГ/IBAN is valid ----
for (const it of items) {
  for (const e of it.expected) {
    if (!it.text.includes(e.text)) throw new Error(`${it.id}: "${e.text}" not in text`);
    if (e.type === "ЕМБГ" && !isValidEmbg(e.text)) throw new Error(`${it.id}: bad ЕМБГ ${e.text}`);
    if (e.type === "IBAN" && !isValidIban(e.text)) throw new Error(`${it.id}: bad IBAN ${e.text}`);
  }
}
for (const bad of [BAD1, BAD2]) if (isValidEmbg(bad)) throw new Error(`trap number ${bad} is a valid ЕМБГ`);

const out = fileURLToPath(new URL("./dataset.json", import.meta.url));
writeFileSync(out, JSON.stringify(items, null, 2) + "\n", "utf8");
const pii = items.filter((i) => i.domain !== "trap").length;
console.log(`wrote ${items.length} items (${pii} with personal data, ${items.length - pii} traps) -> ${out}`);
