import express from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mask, restore, findUnfilled } from "./shield.js";
import { chatWithFallback, configFromEnv, targetChainFromEnv, type Attempt } from "./llm.js";

try {
  process.loadEnvFile?.(".env");
} catch {
  /* no .env yet — fine */
}

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), "../public")));

const detector = () => configFromEnv("DETECTOR");
const targets = () => targetChainFromEnv();

/** Mask only — shows what Штит finds. */
app.post("/api/mask", async (req, res) => {
  const text = String(req.body?.text ?? "");
  const t0 = Date.now();
  const result = await mask(text, { detector: detector() });
  res.json({ ...result, ms: Date.now() - t0 });
});

/** Full gateway: mask -> target LLM sees only placeholders -> restore real values. */
app.post("/api/chat", async (req, res) => {
  const text = String(req.body?.text ?? "");
  const chain = targets();
  if (!chain.length) return res.status(500).json({ error: "TARGET_* env vars are not set" });

  const t0 = Date.now();
  const m = await mask(text, { detector: detector() });
  try {
    const { text: answerMasked, answeredBy, attempts } = await chatWithFallback(chain, [
      {
        role: "system",
        content:
          "Текстот содржи заменети лични податоци во облик [ТИП_N]. Задржи ги тие ознаки точно како што се во одговорот.",
      },
      { role: "user", content: m.masked },
    ]);
    const answer = restore(answerMasked, m.map);
    res.json({
      masked: m.masked,
      map: m.map,
      spans: m.spans,
      llmUsed: m.llmUsed,
      llmError: m.llmError,
      answerMasked,
      answer,
      unfilled: findUnfilled(answer),
      answeredBy: { name: answeredBy.name, model: answeredBy.cfg.model, local: answeredBy.local },
      attempts,
      ms: Date.now() - t0,
    });
  } catch (e) {
    const attempts = (e as Error & { attempts?: Attempt[] }).attempts ?? [];
    res.status(502).json({ error: (e as Error).message, masked: m.masked, attempts });
  }
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
  console.log(`Штит running on http://localhost:${port}`);
  console.log(`  detector: ${detector()?.model ?? "OFF (regex + heuristic only)"}`);
  const chain = targets();
  console.log(`  targets:  ${chain.map((t) => `${t.cfg.model}${t.local ? " (local)" : ""}`).join(" -> ") || "NOT SET"}`);
});
