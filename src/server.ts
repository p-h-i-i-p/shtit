import express from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mask } from "./shield.js";
import { configFromEnv, targetChainFromEnv } from "./llm.js";
import { runChat } from "./gateway.js";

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

/** Full gateway (see runChat in gateway.ts, including the fail-closed rule when the detector is down). */
app.post("/api/chat", async (req, res) => {
  const text = String(req.body?.text ?? "");
  const chain = targets();
  if (!chain.length) return res.status(500).json({ error: "TARGET_* env vars are not set" });
  const { status, body } = await runChat(text, { detector: detector(), chain });
  res.status(status).json(body);
});

// Responses contain the user's real data (map, restored answer), so by default only this machine can connect.
// Set HOST=0.0.0.0 to expose it on the network (then put it behind HTTPS + auth).
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST || "127.0.0.1";
app.listen(port, host, () => {
  console.log(`Штит running on http://${host === "127.0.0.1" ? "localhost" : host}:${port}`);
  console.log(`  detector: ${detector()?.model ?? "OFF (regex + heuristic only)"}`);
  const chain = targets();
  console.log(`  targets:  ${chain.map((t) => `${t.cfg.model}${t.local ? " (local)" : ""}`).join(" -> ") || "NOT SET"}`);
});
