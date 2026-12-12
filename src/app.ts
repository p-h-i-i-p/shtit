import express from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mask } from "./shield.js";
import { runChat } from "./gateway.js";
import { runtimeConfig, publicConfig } from "./config.js";

export function createApp() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), "../public")));

  /** Liveness for RepoRun: no model calls, no config details. */
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  /** Active mode, detectors and target chain (models + kinds only) for the UI badge. */
  app.get("/api/config", (_req, res) => {
    res.json(publicConfig(runtimeConfig()));
  });

  /** Mask only — shows what Штит finds. */
  app.post("/api/mask", async (req, res) => {
    const text = String(req.body?.text ?? "");
    const c = runtimeConfig();
    const t0 = Date.now();
    const result = await mask(text, { detector: c.detector, gliner: c.gliner });
    res.json({ ...result, mode: c.mode, ms: Date.now() - t0 });
  });

  /** Full gateway (see runChat in gateway.ts, including the fail-closed rule when a detector is down). */
  app.post("/api/chat", async (req, res) => {
    const text = String(req.body?.text ?? "");
    const c = runtimeConfig();
    if (!c.chain.length) return res.status(500).json({ error: "No target configured (TARGET_* or LITELLM_*)" });
    const { status, body } = await runChat(text, { detector: c.detector, gliner: c.gliner, chain: c.chain, mode: c.mode });
    res.status(status).json(body);
  });

  return app;
}
