/**
 * Detector selection for the eval scripts, from command-line flags:
 *   --gliner   gliner-ner on VEZILKA (LITELLM_*)
 *   --qwen     qwen4-14 on VEZILKA as the LLM detector (QWEN_MODEL)
 *   --llm      the legacy DETECTOR_* model (e.g. Ollama gemma3:4b)
 * Flags combine (--gliner --qwen). With none: regex + offline heuristics only.
 */
import { configFromEnv, vezilkaConfig, type LlmConfig } from "../src/llm.js";
import { glinerFromEnv, type GlinerConfig } from "../src/detectors/gliner.js";

export function detectorsFromArgs(args: Set<string>): { detector: LlmConfig | null; gliner: GlinerConfig | null; label: string } {
  if (args.has("--gliner") || args.has("--qwen") || args.has("--llm")) {
    try {
      process.loadEnvFile?.(".env");
    } catch {
      /* checked below */
    }
  }
  let gliner: GlinerConfig | null = null;
  let detector: LlmConfig | null = null;
  if (args.has("--gliner")) {
    gliner = glinerFromEnv();
    if (!gliner) fail("--gliner needs LITELLM_BASE_URL and LITELLM_API_KEY in .env (and DETECTOR_GLINER not off)");
  }
  if (args.has("--qwen")) {
    detector = vezilkaConfig(process.env.QWEN_MODEL || "qwen4-14");
    if (!detector) fail("--qwen needs LITELLM_BASE_URL and LITELLM_API_KEY in .env");
  } else if (args.has("--llm")) {
    detector = configFromEnv("DETECTOR");
    if (!detector) fail("--llm needs DETECTOR_BASE_URL and DETECTOR_MODEL in .env (see .env.example)");
  }
  const parts = ["regex + heuristics"];
  if (gliner) parts.push(`${gliner.model} (score ≥ ${gliner.minScore})`);
  if (detector) parts.push(detector.model);
  return { detector, gliner, label: parts.join(" + ") };
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}
