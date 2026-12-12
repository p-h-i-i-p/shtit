import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chatWithRetry, chatWithFallback, targetChainFromEnv, LlmError, type NamedTarget } from "../src/llm.js";

/** Fake OpenAI-compatible server: answers each request with the next status in `script` (200 = ok). */
async function fakeLlm(script: (number | "hang")[]): Promise<{ url: string; calls: () => number; close: () => void }> {
  let calls = 0;
  const server: Server = createServer((req, res) => {
    const step = script[Math.min(calls++, script.length - 1)];
    req.resume();
    if (step === "hang") return; // never answers -> client timeout
    res.writeHead(step, { "Content-Type": "application/json" });
    res.end(
      step === 200
        ? JSON.stringify({ choices: [{ message: { content: `ok from :${(server.address() as AddressInfo).port}` } }] })
        : JSON.stringify({ error: { code: step, message: "This model is currently experiencing high demand." } }),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    calls: () => calls,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
const cfg = (baseUrl: string, model = "m") => ({ baseUrl, model, apiKey: "x" });
const target = (name: string, baseUrl: string, timeoutMs = 2000): NamedTarget => ({
  name, cfg: cfg(baseUrl, name.toLowerCase()), local: true, timeoutMs,
});
const FAST = [5, 10]; // backoff delays for tests (real default: 1000, 3000)

test("retry: 503 then 429 then success", async () => {
  const s = await fakeLlm([503, 429, 200]);
  try {
    const text = await chatWithRetry(cfg(s.url), [{ role: "user", content: "hi" }], { delaysMs: FAST });
    assert.match(text, /^ok from/);
    assert.equal(s.calls(), 3);
  } finally {
    s.close();
  }
});

test("retry: gives up after 2 retries", async () => {
  const s = await fakeLlm([503]);
  try {
    await assert.rejects(
      chatWithRetry(cfg(s.url), [{ role: "user", content: "hi" }], { delaysMs: FAST }),
      (e: unknown) => e instanceof LlmError && e.status === 503,
    );
    assert.equal(s.calls(), 3); // 1 try + 2 retries
  } finally {
    s.close();
  }
});

test("retry: timeouts are retried, 401 is not", async () => {
  const hang = await fakeLlm(["hang", 200]);
  const auth = await fakeLlm([401]);
  try {
    const text = await chatWithRetry(cfg(hang.url), [{ role: "user", content: "hi" }], { delaysMs: FAST, timeoutMs: 150 });
    assert.match(text, /^ok from/);
    assert.equal(hang.calls(), 2);
    await assert.rejects(chatWithRetry(cfg(auth.url), [{ role: "user", content: "hi" }], { delaysMs: FAST }));
    assert.equal(auth.calls(), 1);
  } finally {
    hang.close();
    auth.close();
  }
});

test("fallback: busy TARGET -> unreachable TARGET2 -> local answers", async () => {
  const busy = await fakeLlm([503]);
  const local = await fakeLlm([200]);
  try {
    const chain = [
      target("TARGET", busy.url),
      target("TARGET2", "http://127.0.0.1:1/v1"), // connection refused: no retries, straight to next
      target("TARGET_LOCAL", local.url),
    ];
    // chatWithFallback uses the real 1s/3s backoff, so the busy target costs ~4s
    const r = await chatWithFallback(chain, [{ role: "user", content: "hi" }]);
    assert.equal(r.answeredBy.name, "TARGET_LOCAL");
    assert.deepEqual(r.attempts.map((a) => [a.name, a.ok, a.retries]), [
      ["TARGET", false, 2],
      ["TARGET2", false, 0],
      ["TARGET_LOCAL", true, 0],
    ]);
    assert.equal(busy.calls(), 3);
  } finally {
    busy.close();
    local.close();
  }
});

test("fallback: all targets down -> error carries the attempts", async () => {
  const chain = [target("TARGET", "http://127.0.0.1:1/v1"), target("TARGET_LOCAL", "http://127.0.0.1:2/v1")];
  await assert.rejects(chatWithFallback(chain, [{ role: "user", content: "hi" }]), (e: Error & { attempts?: unknown[] }) => {
    assert.equal(e.attempts?.length, 2);
    return /All targets failed/.test(e.message);
  });
});

test("targetChainFromEnv: order, local detection, detector as local fallback, no duplicates", () => {
  const saved = { ...process.env };
  try {
    for (const k of Object.keys(process.env)) if (/^(TARGET|TARGET2|TARGET_LOCAL|DETECTOR)_/.test(k)) delete process.env[k];
    Object.assign(process.env, {
      TARGET_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai",
      TARGET_MODEL: "gemini-big",
      TARGET2_BASE_URL: "https://api.openai.com/v1",
      TARGET2_MODEL: "gpt-small",
      DETECTOR_BASE_URL: "http://localhost:11434/v1",
      DETECTOR_MODEL: "gemma3:4b",
    });
    const chain = targetChainFromEnv();
    assert.deepEqual(chain.map((t) => [t.name, t.cfg.model, t.local]), [
      ["TARGET", "gemini-big", false],
      ["TARGET2", "gpt-small", false],
      ["TARGET_LOCAL", "gemma3:4b", true],
    ]);
    assert.equal(chain[0].timeoutMs, 60_000); // Gemini took 47 s on the court sample
    assert.equal(chain[2].timeoutMs, 120_000);

    // TARGET already is the local detector model -> not added twice
    Object.assign(process.env, { TARGET_BASE_URL: "http://localhost:11434/v1", TARGET_MODEL: "gemma3:4b" });
    delete process.env.TARGET2_BASE_URL;
    assert.deepEqual(targetChainFromEnv().map((t) => t.name), ["TARGET"]);
  } finally {
    process.env = saved;
  }
});
