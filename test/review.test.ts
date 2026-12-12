/**
 * Regression tests for the findings in docs/review.md (R1–R9 = table rows, top to bottom).
 * Each test was written to fail on the code before its fix (dcbc271/b5f7e1c).
 * Findings verified but deliberately not fixed are `todo` tests: they run, but don't turn the suite red.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { chat, chatWithFallback, type NamedTarget, type LlmConfig } from "../src/llm.js";
import { mask, restore, resolveOverlaps } from "../src/shield.js";
import { detectRegex, detectAddressesHeuristic } from "../src/detectors/regex.js";
import { isPlausibleLlmEntity } from "../src/detectors/llm.js";
import { makeEmbg } from "../src/detectors/validators.js";
import { runChat } from "../src/gateway.js";

type Handler = (body: any, req: IncomingMessage, res: ServerResponse) => void;

/** Fake OpenAI-compatible server that records every request body. */
async function fake(handler: Handler) {
  const bodies: any[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      bodies.push(body);
      handler(body, req, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    bodies,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
const reply = (content: string) => (_b: any, _r: IncomingMessage, res: ServerResponse) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ choices: [{ message: { content } }] }));
};
const cfg = (baseUrl: string): LlmConfig => ({ baseUrl, model: "m", apiKey: "x" });
const tgt = (name: string, baseUrl: string, local: boolean): NamedTarget => ({
  name, cfg: { baseUrl, model: name.toLowerCase(), apiKey: "x" }, local, timeoutMs: 2000,
});
/** Every user-visible message the fake received, joined. */
const sent = (bodies: any[]) => bodies.flatMap((b) => b.messages.map((m: any) => m.content)).join("\n");

// ---------- R1: detector trust boundary ----------

test("R1a: the detector never sees values the regex layer already found", async () => {
  const det = await fake(reply('{"entities":[{"type":"ИМЕ","text":"Марија Петровска"}]}'));
  try {
    const text = "Контакт: Марија Петровска, maria.test@example.invalid, ЕМБГ " + makeEmbg(12, 3, 990);
    const m = await mask(text, { detector: cfg(det.url) });
    const toDetector = det.bodies[0].messages.at(-1).content as string;
    assert.ok(!toDetector.includes("maria.test@example.invalid"), toDetector);
    assert.ok(!toDetector.includes(makeEmbg(12, 3, 990)), toDetector);
    assert.ok(!m.masked.includes("Марија Петровска"), "LLM name still located in the original text");
  } finally {
    det.close();
  }
});

test("R1b: LLM calls refuse redirects (raw text must not follow a 307 elsewhere)", async () => {
  const sink = await fake(reply("leaked"));
  const redirector = await fake((_b, _r, res) => {
    res.writeHead(307, { Location: `${sink.url}/chat/completions` });
    res.end();
  });
  try {
    await assert.rejects(chat(cfg(redirector.url), [{ role: "user", content: "Марија Петровска" }]));
    assert.equal(sink.bodies.length, 0);
  } finally {
    sink.close();
    redirector.close();
  }
});

// ---------- R2: detector failure must not reach the cloud ----------

test("R2a: malformed detector JSON is a failure, not an empty result", async () => {
  const det = await fake(reply("not JSON"));
  try {
    const m = await mask("Контакт: Шејла", { detector: cfg(det.url) });
    assert.equal(m.llmUsed, false);
    assert.ok(m.llmError);
  } finally {
    det.close();
  }
});

test("R2b: detector down -> cloud target skipped, local target answers, flagged for the UI", async () => {
  const cloud = await fake(reply("cloud answer"));
  const local = await fake(reply("local answer"));
  try {
    const r = await runChat("Контакт: Шејла", {
      detector: cfg("http://127.0.0.1:1/v1"), // connection refused
      chain: [tgt("TARGET", cloud.url, false), tgt("TARGET_LOCAL", local.url, true)],
    });
    assert.equal(r.status, 200);
    assert.equal(cloud.bodies.length, 0, "cloud must not receive text when detection failed");
    assert.equal(r.body.answer, "local answer");
    assert.equal(r.body.detectorFailed, true);
    assert.equal((r.body.answeredBy as { name: string }).name, "TARGET_LOCAL");
  } finally {
    cloud.close();
    local.close();
  }
});

test("R2c: detector down and no local target -> fail closed, nothing sent", async () => {
  const cloud = await fake(reply("cloud answer"));
  try {
    const r = await runChat("Контакт: Шејла", {
      detector: cfg("http://127.0.0.1:1/v1"),
      chain: [tgt("TARGET", cloud.url, false)],
    });
    assert.equal(r.status, 503);
    assert.equal(cloud.bodies.length, 0);
    assert.equal(r.body.detectorFailed, true);
  } finally {
    cloud.close();
  }
});

test("R2d: detector OK -> cloud target is used as before", async () => {
  const det = await fake(reply('{"entities":[]}'));
  const cloud = await fake(reply("cloud answer"));
  try {
    const r = await runChat("Здраво", { detector: cfg(det.url), chain: [tgt("TARGET", cloud.url, false)] });
    assert.equal(r.status, 200);
    assert.equal((r.body.answeredBy as { name: string }).name, "TARGET");
    assert.equal(r.body.detectorFailed, false);
  } finally {
    det.close();
    cloud.close();
  }
});

// ---------- R3: lowercase names / prefix-free addresses ----------

test("R3a: a lowercase multi-word name from the detector is kept; single lowercase words are still dropped", () => {
  assert.equal(isPlausibleLlmEntity("ИМЕ", "шејла тестова"), true);
  assert.equal(isPlausibleLlmEntity("ИМЕ", "кредитот"), false);
  assert.equal(isPlausibleLlmEntity("ИМЕ", "акутен бронхитис"), false); // diagnosis, see shield.test.ts
});

test("R3b: offline heuristic misses a Latin, prefix-free address", { todo: "deferred: needs blind-set evidence (see HANDOFF.md)" }, () => {
  assert.equal(detectAddressesHeuristic("Достава: Partizanska 12, Skopje").length, 1);
});

// ---------- R4: structured formats ----------

test("R4: structured identifiers in less common formats", () => {
  const embg = makeEmbg(12, 3, 990);
  const cases: [string, string, string][] = [
    [`ЕМБГ ${embg.slice(0, 7)}-${embg.slice(7)} на барателот.`, "ЕМБГ", `${embg.slice(0, 7)}-${embg.slice(7)}`],
    ["Пиши на тест@example.invalid денеска.", "ЕМАИЛ", "тест@example.invalid"],
    ["Возилото sk-0000-zz е паркирано.", "РЕГИСТАРСКА", "sk-0000-zz"],
    ["Фирмата 4400000000000 (ЕДБ) доцни.", "ЕДБ", "4400000000000"],
    ["ЕМБГ: 1234567890123 (можеби погрешно внесен).", "ЕМБГ", "1234567890123"],
    ["Уплата на DE89 3704 0044 0532 0130 00 до петок.", "IBAN", "DE89 3704 0044 0532 0130 00"],
  ];
  for (const [text, type, value] of cases) {
    const hits = detectRegex(text).filter((s) => s.type === type).map((s) => s.text);
    assert.deepEqual(hits, [value], text);
  }
  // still no false positives without a label
  assert.equal(detectRegex("Бројот на фактура е 1234567890123.").length, 0);
  assert.equal(detectRegex("Пешачеше те 100 km.").length, 0);
});

// ---------- R5: partial overlaps ----------

test("R5: partially overlapping spans keep every detected character covered", () => {
  const text = "Контакт: Марија Petrovska-test@example.invalid";
  const name = { type: "ИМЕ" as const, start: 9, end: 25, text: "Марија Petrovska", source: "llm" as const };
  const email = { type: "ЕМАИЛ" as const, start: 16, end: text.length, text: text.slice(16), source: "regex" as const };
  const kept = resolveOverlaps([name, email]);
  for (let i = name.start; i < email.end; i++) {
    if (text[i] === " ") continue;
    assert.ok(kept.some((k) => k.start <= i && i < k.end), `char ${i} "${text[i]}" left unmasked`);
  }
});

// ---------- R6: fabricated facts ----------

test("R6: the target is told not to invent missing facts", async () => {
  const cloud = await fake(reply("ok"));
  try {
    await runChat("Напиши барање. Датум не е даден.", { detector: null, chain: [tgt("TARGET", cloud.url, false)] });
    const system = cloud.bodies[0].messages[0].content as string;
    assert.match(system, /не измислувај/i);
  } finally {
    cloud.close();
  }
});

// ---------- R7: placeholder collisions ----------

test("R7a: a placeholder-looking string in the input does not collide with a real placeholder", async () => {
  const text = "Потпис: Марија Петровска. Во упатството пишува [ИМЕ_1].";
  const m = await mask(text);
  assert.equal(m.masked.match(/\[ИМЕ_1\]/g)?.length, 1, m.masked);
  assert.equal(restore(m.masked, m.map), text);
});

test("R7b: restore requires a token boundary after the number", () => {
  const map = { "[ИМЕ_1]": "Марија Петровска" };
  assert.equal(restore("ИМЕ_1abc", map), "ИМЕ_1abc");
  assert.equal(restore("ИМЕ_1.", map), "Марија Петровска.");
});

// ---------- R8: empty completions ----------

test("R8: an empty completion is a failure and falls back", async () => {
  const empty = await fake((_b, _r, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"choices":[]}');
  });
  const local = await fake(reply("local answer"));
  try {
    const r = await chatWithFallback(
      [tgt("TARGET", empty.url, false), tgt("TARGET_LOCAL", local.url, true)],
      [{ role: "user", content: "Напиши потврда." }],
    );
    assert.equal(r.answeredBy.name, "TARGET_LOCAL");
    assert.equal(r.text, "local answer");
  } finally {
    empty.close();
    local.close();
  }
});

// R9 (server listens on all interfaces) is a config line in src/server.ts; verified by reading the code, see HANDOFF.md.

test("sanity: nothing sensitive in a normal cloud payload", async () => {
  const cloud = await fake(reply("ok [ИМЕ_1]"));
  try {
    const embg = makeEmbg(12, 3, 990);
    const r = await runChat(`Марија Петровска, ЕМБГ ${embg}, тел. 070 123 456`, {
      detector: null,
      chain: [tgt("TARGET", cloud.url, false)],
    });
    const out = sent(cloud.bodies);
    for (const v of ["Марија Петровска", embg, "070 123 456"]) assert.ok(!out.includes(v), v);
    assert.equal(r.body.answer, "ok Марија Петровска");
  } finally {
    cloud.close();
  }
});

// ---------- Part A (2026-12-12 PM): trust allowlist + end-to-end payload checks ----------

test("A1: a detector on an untrusted host is refused before any network call", async () => {
  const { isTrustedEndpoint } = await import("../src/llm.js");
  const saved = { ...process.env };
  try {
    process.env.LITELLM_BASE_URL = "https://vezilka.example.invalid/v1";
    delete process.env.TRUSTED_DETECTOR_HOSTS;
    assert.equal(isTrustedEndpoint("http://localhost:11434/v1"), true);
    assert.equal(isTrustedEndpoint("https://vezilka.example.invalid/v1"), true);
    assert.equal(isTrustedEndpoint("https://api.openai.com/v1"), false);
    process.env.TRUSTED_DETECTOR_HOSTS = "ner.example.invalid";
    assert.equal(isTrustedEndpoint("https://ner.example.invalid/v1"), true);
    const m = await mask("Контакт: Марија Петровска", { detector: cfg("https://api.openai.com/v1") });
    assert.equal(m.llmUsed, false);
    assert.match(m.llmError ?? "", /not trusted/);
  } finally {
    process.env = saved;
  }
});

test("A2: overlap end-to-end: no fragment of the name or email reaches the cloud payload", async () => {
  const det = await fake(reply('{"entities":[{"type":"ИМЕ","text":"Марија Petrovska"}]}'));
  const cloud = await fake(reply("ok"));
  try {
    const text = "Контакт: Марија Petrovska-test@example.invalid";
    const r = await runChat(text, { detector: cfg(det.url), chain: [tgt("TARGET", cloud.url, false)] });
    assert.equal(r.status, 200);
    const out = sent(cloud.bodies);
    for (const v of ["Марија", "Petrovska", "example.invalid"]) assert.ok(!out.includes(v), `${v} leaked: ${out}`);
  } finally {
    det.close();
    cloud.close();
  }
});

test("A3: detector down end-to-end: cloud gets nothing, the local payload is still masked", async () => {
  const cloud = await fake(reply("cloud"));
  const local = await fake(reply("local"));
  try {
    const embg = makeEmbg(12, 3, 990);
    const r = await runChat(`Марија Петровска, ЕМБГ ${embg}, maria@example.invalid`, {
      detector: cfg("http://127.0.0.1:1/v1"),
      chain: [tgt("TARGET", cloud.url, false), tgt("TARGET_LOCAL", local.url, true)],
    });
    assert.equal(r.body.detectorFailed, true);
    assert.equal(cloud.bodies.length, 0);
    const out = sent(local.bodies);
    for (const v of ["Марија Петровска", embg, "maria@example.invalid"]) assert.ok(!out.includes(v), v);
  } finally {
    cloud.close();
    local.close();
  }
});
