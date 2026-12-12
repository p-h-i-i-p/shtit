import { mask, restore, findUnfilled } from "./shield.js";
import { chatWithFallback, type Attempt, type LlmConfig, type NamedTarget } from "./llm.js";

export const SYSTEM_PROMPT =
  "Текстот содржи заменети лични податоци во облик [ТИП_N]. Задржи ги тие ознаки точно како што се во одговорот. " +
  "Ако некој податок (датум, износ, број, име на институција…) не е даден во текстот, не измислувај го: " +
  "остави празно поле во загради, на пр. [датум].";

/**
 * Full gateway: mask -> target LLM sees only placeholders -> restore real values.
 *
 * Fail-closed rule: if a detector is configured but did not answer (error, timeout, broken JSON), names and
 * addresses may be unmasked, so the text must not go to a cloud target. Only targets on this machine
 * (`local`) are tried; with none available, nothing is sent and the caller gets a 503.
 * With no detector configured at all, regex + heuristics is the chosen mode and the full chain is used.
 */
export async function runChat(
  text: string,
  opts: { detector: LlmConfig | null; chain: NamedTarget[] },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const t0 = Date.now();
  const m = await mask(text, { detector: opts.detector });
  const detectorFailed = !!opts.detector && !m.llmUsed;
  const chain = detectorFailed ? opts.chain.filter((t) => t.local) : opts.chain;
  const base = { masked: m.masked, map: m.map, spans: m.spans, llmUsed: m.llmUsed, llmError: m.llmError, detectorFailed };

  if (!chain.length) {
    return {
      status: 503,
      body: {
        ...base,
        error: "Детекторот не одговори, а нема локален модел: текстот не е испратен во облак.",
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
        answeredBy: { name: answeredBy.name, model: answeredBy.cfg.model, local: answeredBy.local },
        attempts,
        ms: Date.now() - t0,
      },
    };
  } catch (e) {
    const attempts = (e as Error & { attempts?: Attempt[] }).attempts ?? [];
    return { status: 502, body: { ...base, error: (e as Error).message, attempts, ms: Date.now() - t0 } };
  }
}
