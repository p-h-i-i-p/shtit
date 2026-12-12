import { configFromEnv, modeFromEnv, targetChainFromEnv, targetKind, vezilkaConfig, type LlmConfig, type Mode, type NamedTarget } from "./llm.js";
import { glinerFromEnv, type GlinerConfig } from "./detectors/gliner.js";

export interface RuntimeConfig {
  mode: Mode;
  gliner: GlinerConfig | null;
  /** LLM detector for names/addresses: qwen on VEZILKA (DETECTOR_QWEN=on) or the legacy DETECTOR_* model. */
  detector: LlmConfig | null;
  chain: NamedTarget[];
}

/**
 * Read everything from process.env (call per request so .env edits apply after a restart only — cheap).
 * With VEZILKA configured (LITELLM_BASE_URL), the legacy DETECTOR_* model is ignored: GLiNER is the default
 * detector and qwen is opt-in (DETECTOR_QWEN=on). Without VEZILKA, DETECTOR_* works as before.
 */
export function runtimeConfig(): RuntimeConfig {
  const mode = modeFromEnv();
  const vezilka = !!process.env.LITELLM_BASE_URL;
  const qwenOn = (process.env.DETECTOR_QWEN ?? "off").toLowerCase() === "on";
  const detector = vezilka
    ? qwenOn
      ? vezilkaConfig(process.env.QWEN_MODEL || "qwen4-14")
      : null
    : configFromEnv("DETECTOR");
  return { mode, gliner: glinerFromEnv(), detector, chain: targetChainFromEnv(mode) };
}

/** What the UI may know: models and kinds, never URLs or keys. */
export function publicConfig(c: RuntimeConfig) {
  return {
    mode: c.mode,
    detectors: [
      ...(c.gliner ? [{ name: "gliner", model: c.gliner.model, minScore: c.gliner.minScore }] : []),
      ...(c.detector ? [{ name: "llm", model: c.detector.model }] : []),
    ],
    targets: c.chain.map((t) => ({ name: t.name, model: t.cfg.model, kind: targetKind(t) })),
  };
}
