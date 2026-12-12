import { mask, restore, findUnfilled } from "./shield.js";
import {
  chatWithFallback,
  isTrustedTarget,
  targetKind,
  type Attempt,
  type LlmConfig,
  type Mode,
  type NamedTarget,
} from "./llm.js";
import type { GlinerConfig } from "./detectors/gliner.js";

export const SYSTEM_PROMPT =
  "Текстот содржи заменети лични податоци во облик [ТИП_N]. Задржи ги тие ознаки точно како што се во одговорот. " +
  "Ако некој податок (датум, износ, број, име на институција…) не е даден во текстот, не измислувај го: " +
  "остави празно поле во загради, на пр. [датум].";

/**
 * Full gateway: mask -> target LLM sees only placeholders -> restore real values.
 *
 * Fail-closed rule: if any configured detector (GLiNER, qwen/LLM) did not answer (error, timeout, broken JSON,
 * untrusted host), names and addresses may be unmasked, so the text must not go to a cloud target. Only
 * trusted targets (VEZILKA = sovereign, or this machine = local) are tried; with none, nothing is sent (503).
 * With no detector configured at all, regex + heuristics is the chosen mode and the full chain is used.
 */
export async function runChat(
  text: string,
  opts: { detector: LlmConfig | null; gliner?: GlinerConfig | null; chain: NamedTarget[]; mode?: Mode },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const t0 = Date.now();
  const m = await mask(text, { detector: opts.detector, gliner: opts.gliner });
  const detectorFailed = m.detectors.some((d) => !d.ok);
  const chain = detectorFailed ? opts.chain.filter(isTrustedTarget) : opts.chain;
  const base = {
    mode: opts.mode,
    masked: m.masked,
    map: m.map,
    spans: m.spans,
    llmUsed: m.llmUsed,
    llmError: m.llmError,
    detectors: m.detectors,
    detectorFailed,
  };

  if (!chain.length) {
    return {
      status: 503,
      body: {
        ...base,
        error: "Детекторот не одговори, а нема локален/суверен модел: текстот не е испратен во облак.",
        attempts: [],
        ms: Date.now() - t0,
      },
    };
  }
  try {
    const { text: answerMasked, answeredBy, attempts } = await chatWithFallback(chain, [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: m.masked },
    ]);
    const answer = restore(answerMasked, m.map);
    return {
      status: 200,
      body: {
        ...base,
        answerMasked,
        answer,
        unfilled: findUnfilled(answer),
        answeredBy: {
          name: answeredBy.name,
          model: answeredBy.cfg.model,
          local: answeredBy.local,
          kind: targetKind(answeredBy),
        },
        attempts,
        ms: Date.now() - t0,
      },
    };
  } catch (e) {
    const attempts = (e as Error & { attempts?: Attempt[] }).attempts ?? [];
    return { status: 502, body: { ...base, error: (e as Error).message, attempts, ms: Date.now() - t0 } };
  }
}
