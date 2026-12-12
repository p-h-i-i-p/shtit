# Status

_Last updated: 2026-12-12 by [gpt]_

## What works now
- `POST /api/mask`: regex + checksums (ЕМБГ mod-11, IBAN mod-97, card Luhn), phone/email/plate/ЕДБ formats, offline name + address heuristics, optional detector LLM for names/addresses. Same value always gets the same placeholder.
- `POST /api/chat`: masks, sends to the target LLM, restores real values into the answer. The fallback chain `TARGET → TARGET2 → TARGET_LOCAL` (2 retries per step, 1s then 3s backoff) is already **in the code** (`src/llm.ts` `chatWithFallback`), and the UI shows `answeredBy` (`public/index.html`). It has not been tested live with a failing TARGET yet. See TASKS.md.
- Restore handles case changes, Latin transliteration, separators and wrappers around placeholders.
- Demo UI at `http://localhost:3000` (`npm run dev`).
- `npm test`: 25/25 passing.

## Eval numbers (`eval/dataset.json`, 38 texts, exact match)

| Mode | Precision | Recall | F1 | TP / FP / FN | Avg time/text |
|---|---|---|---|---|---|
| Regex + heuristics (`npm run eval`) | 100.0% | 98.9% | 99.4% | 90 / 0 / 1 | 0.75 ms |
| + LLM gemma3:4b (`npm run eval -- --llm`) | 97.8% | 100.0% | 98.9% | 91 / 2 / 0 | 2137 ms |
| + LLM Gemma 4 31B (VEZILKA) | _not run yet_ | | | | |

Trap texts with no false positives: 8/8 in both modes.

Note: the dataset was written by the same people who wrote the rules, so these numbers are optimistic. The blind set (`eval/blind/`) is what will show real-world accuracy.

## Known bugs / weak spots
- **Regex-only misses a lone first name**: `ins-03` "Весна" (no surname, so the heuristic doesn't fire). The LLM catches it.
- **LLM false positives (gemma3:4b)**:
  - `med-02` АДРЕСА "Упат до ЈЗУ Клиничка болница Битола" (an institution, not an address)
  - `gov-03` ИМЕ "ЕМБГ" (the label itself, tagged as a name)
  - Both could be fixed in the post-filter in `src/detectors/llm.ts`, but **don't tune against the frozen dataset**: add similar cases to `eval/blind/` first.
- The LLM detector adds about 2 s per text with a local 4B model.
- README still says "11 tests"; there are now 25.

## Models configured (local `.env`, not committed)
| Role | Endpoint | Model |
|---|---|---|
| DETECTOR | local Ollama (`localhost:11434`) | `gemma3:4b` |
| TARGET | Google Gemini (OpenAI-compatible endpoint) | `gemini-3.8-flash` |
| TARGET2 | not set | |
| TARGET_LOCAL | not set, falls back to the detector (gemma3:4b on localhost) | |

Planned for the day: DETECTOR → VEZILKA Gemma 4 31B or Qwen3.8 27B.

## Review and pitch

- Review in `docs/review.md`. Priority: enforce detector trust boundary, fail closed before cloud calls, and cover partial overlaps.
- Македонски pitch, seven slides, and ten judge questions in `docs/pitch.md`.
- Reviewer rerun: 25/25 unit tests and 99.4% F1 offline on the frozen set. Blind set and live fallback verification are pending.