/** Part B: VEZILKA (LiteLLM) integration — qwen4 thinking model, gliner-ner detector, SOVEREIGN/HYBRID modes. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { chat, chatWithFallback, stripThink, targetChainFromEnv, type NamedTarget } from "../src/llm.js";
import { detectGliner, mapGlinerEntity, type GlinerConfig } from "../src/detectors/gliner.js";
import { mask, resolveOverlaps } from "../src/shield.js";
import { runChat } from "../src/gateway.js";
import { createApp } from "../src/app.js";
import { makeEmbg } from "../src/detectors/validators.js";

type Handler = (body: any, req: IncomingMessage, res: ServerResponse) => void;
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
const reply = (content: string, delayMs = 0) => (_b: any, _r: IncomingMessage, res: ServerResponse) =>
  setTimeout(() => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  }, delayMs);
const gliner = (url: string, minScore = 0.5): GlinerConfig => ({ baseUrl: url, apiKey: "x", model: "gliner-ner", minScore });
const entities = (list: object[]) => JSON.stringify({ entities: list });

// ---------- 4. qwen4 thinking model ----------

test("B4a: qwen4-* always gets max_tokens 32768; other models get none", async () => {
  const s = await fake(reply("ok"));
  try {
    await chat({ baseUrl: s.url, apiKey: "x", model: "qwen4-14" }, [{ role: "user", content: "hi" }]);
    await chat({ baseUrl: s.url, apiKey: "x", model: "gemma3:4b" }, [{ role: "user", content: "hi" }]);
    assert.equal(s.bodies[0].max_tokens, 32768);
    assert.equal(s.bodies[1].max_tokens, undefined);
  } finally {
    s.close();
  }
});

test("B4b: <think> blocks are stripped; an answer that is only thinking counts as empty", async () => {
  assert.equal(stripThink("<think>hmm\nok</think>\nЗдраво [ИМЕ_1]"), "Здраво [ИМЕ_1]");
  assert.equal(stripThink("<think>never closed"), "");
  const s = await fake(reply("<think>reasoning</think>Одговор"));
  try {
    assert.equal(await chat({ baseUrl: s.url, apiKey: "x", model: "qwen4-14" }, [{ role: "user", content: "hi" }]), "Одговор");
  } finally {
    s.close();
  }
});

test("B4c: one request at a time per model (queue), different models run in parallel", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const s = await fake((_b, _r, res) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    setTimeout(() => {
      inFlight--;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
    }, 40);
  });
  try {
    const q = { baseUrl: s.url, apiKey: "x", model: "qwen4-14" };
    await Promise.all([1, 2, 3].map(() => chat(q, [{ role: "user", content: "hi" }])));
    assert.equal(maxInFlight, 1);
    assert.equal(s.bodies.length, 3);
    maxInFlight = 0;
    await Promise.all(["a", "b"].map((m) => chat({ ...q, model: m }, [{ role: "user", content: "hi" }])));
    assert.equal(maxInFlight, 2);
  } finally {
    s.close();
  }
});

test("B4d: the fallback chain does not wait twice for a target that timed out", async () => {
  const hang = await fake(() => {}); // never answers
  const local = await fake(reply("local"));
  try {
    const t0 = Date.now();
    const r = await chatWithFallback(
      [
        { name: "TARGET", cfg: { baseUrl: hang.url, apiKey: "x", model: "gemini" }, local: false, kind: "cloud", timeoutMs: 200 },
        { name: "TARGET_LOCAL", cfg: { baseUrl: local.url, apiKey: "x", model: "gemma" }, local: true, timeoutMs: 2000 },
      ],
      [{ role: "user", content: "hi" }],
    );
    assert.equal(r.answeredBy.name, "TARGET_LOCAL");
    assert.equal(hang.bodies.length, 1);
    assert.ok(Date.now() - t0 < 1000);
  } finally {
    hang.close();
    local.close();
  }
});

// ---------- 5. gliner detector ----------

test("B5a: gliner labels map to our types; cities, low scores and unknown labels are dropped", async () => {
  const s = await fake(
    reply(
      entities([
        { text: "Марија Петровска", label: "person", start: 0, end: 16, score: 0.97 },
        { text: "ул. Илинденска 5", label: "location", start: 26, end: 42, score: 0.89 },
        { text: "Тетово", label: "location", start: 44, end: 50, score: 0.97 },
        { text: "Горан Стојанов", label: "person", start: 59, end: 73, score: 0.3 },
        { text: "Основен суд", label: "organization", start: 0, end: 0, score: 0.9 },
      ]),
    ),
  );
  try {
    const text = "Марија Петровска живее на ул. Илинденска 5, Тетово. Судија Горан Стојанов. Основен суд.";
    const spans = await detectGliner(text, gliner(s.url, 0.5));
    assert.deepEqual(spans.map((x) => [x.type, x.text, x.source]), [
      ["ИМЕ", "Марија Петровска", "gliner"],
      ["АДРЕСА", "ул. Илинденска 5", "gliner"],
    ]);
    const low = await detectGliner(text, gliner(s.url, 0.2)); // threshold is configurable
    assert.ok(low.some((x) => x.text === "Горан Стојанов"));
    assert.equal(mapGlinerEntity("location", "Скопје"), null);
  } finally {
    s.close();
  }
});

test("B5b: gliner gets pre-masked text and broken output is a failure", async () => {
  const ok = await fake(reply(entities([])));
  const bad = await fake(reply("not json"));
  try {
    const m = await mask("Марија, maria@example.invalid", { gliner: gliner(ok.url) });
    assert.ok(!ok.bodies[0].messages[0].content.includes("maria@example.invalid"));
    assert.equal(m.llmUsed, true);
    const f = await mask("Марија", { gliner: gliner(bad.url) });
    assert.equal(f.llmUsed, false);
    assert.equal(f.detectors[0].name, "gliner");
  } finally {
    ok.close();
    bad.close();
  }
});

test("B5c: priority regex > gliner > llm > heuristic; a longer same-type span is not split", () => {
  const text = "Марија Петровска Стојанова";
  const g = { type: "ИМЕ" as const, start: 0, end: 16, text: "Марија Петровска", source: "gliner" as const };
  const l = { type: "ИМЕ" as const, start: 7, end: 26, text: "Петровска Стојанова", source: "llm" as const };
  const kept = resolveOverlaps([l, g]);
  assert.equal(kept[0].source, "gliner");
  assert.deepEqual([kept[0].text, kept[1]?.text], ["Марија Петровска", "Стојанова"]); // llm keeps its uncovered part
  const addr = "бул. Партизански Одреди 21, Битола";
  const h = { type: "АДРЕСА" as const, start: 0, end: addr.length, text: addr, source: "heuristic" as const };
  const gi = { type: "АДРЕСА" as const, start: 0, end: 26, text: addr.slice(0, 26), source: "gliner" as const };
  assert.deepEqual(resolveOverlaps([gi, h]).map((s) => s.source), ["heuristic"]);
});

// ---------- 6. modes ----------

function withEnv(env: Record<string, string>, fn: () => void) {
  const saved = { ...process.env };
  try {
    for (const k of Object.keys(process.env))
      if (/^(TARGET|TARGET2|TARGET_LOCAL|DETECTOR|LITELLM|QWEN|MODE|GLINER)/.test(k)) delete process.env[k];
    Object.assign(process.env, env);
    fn();
  } finally {
    process.env = saved;
  }
}
const ENV = {
  TARGET_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai",
  TARGET_MODEL: "gemini",
  LITELLM_BASE_URL: "https://vezilka.example.invalid/v1",
  QWEN_MODEL: "qwen4-14",
  TARGET_LOCAL_BASE_URL: "http://localhost:11434/v1",
  TARGET_LOCAL_MODEL: "gemma3:4b",
};

test("B6a: HYBRID = cloud first, then VEZILKA, then local; SOVEREIGN = nothing leaves VEZILKA", () => {
  withEnv({ ...ENV, MODE: "HYBRID" }, () => {
    assert.deepEqual(targetChainFromEnv().map((t) => [t.name, t.kind]), [
      ["TARGET", "cloud"],
      ["VEZILKA", "sovereign"],
      ["TARGET_LOCAL", "local"],
    ]);
  });
  withEnv({ ...ENV, MODE: "SOVEREIGN" }, () => {
    assert.deepEqual(targetChainFromEnv().map((t) => [t.name, t.kind]), [
      ["VEZILKA", "sovereign"],
      ["TARGET_LOCAL", "local"],
    ]);
  });
});

test("B6b: detector down in HYBRID -> VEZILKA (sovereign) answers, cloud gets nothing", async () => {
  const cloud = await fake(reply("cloud"));
  const vez = await fake(reply("<think>x</think>vezilka"));
  try {
    const chain: NamedTarget[] = [
      { name: "TARGET", cfg: { baseUrl: cloud.url, apiKey: "x", model: "gemini" }, local: false, kind: "cloud", timeoutMs: 2000 },
      { name: "VEZILKA", cfg: { baseUrl: vez.url, apiKey: "x", model: "qwen4-14" }, local: false, kind: "sovereign", timeoutMs: 2000 },
    ];
    const embg = makeEmbg(12, 3, 990);
    const r = await runChat(`Марија Петровска, ЕМБГ ${embg}`, { detector: null, gliner: gliner("http://127.0.0.1:1/v1"), chain, mode: "HYBRID" });
    assert.equal(r.status, 200);
    assert.equal(cloud.bodies.length, 0);
    assert.equal(r.body.answer, "vezilka");
    assert.equal((r.body.answeredBy as { kind: string }).kind, "sovereign");
    assert.ok(!JSON.stringify(vez.bodies).includes(embg));
  } finally {
    cloud.close();
    vez.close();
  }
});

// ---------- 9. deploy ----------

test("B9: GET /health answers without touching any model; /api/config has no URLs or keys", async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { ...ENV, LITELLM_API_KEY: "secret-key-for-test" });
  const server = createApp().listen(0, "127.0.0.1");
  try {
    await new Promise((r) => server.once("listening", r));
    const { port } = server.address() as AddressInfo;
    const h = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(h.status, 200);
    assert.deepEqual(await h.json(), { ok: true });
    const c = await (await fetch(`http://127.0.0.1:${port}/api/config`)).text();
    assert.ok(!c.includes("vezilka.example.invalid") && !c.includes("secret-key-for-test"), c);
    assert.match(c, /"mode"/);
  } finally {
    server.close();
    process.env = saved;
  }
});
