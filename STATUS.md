# Status

_Last updated: 2026-12-12 by [gpt]_

## What works now
- `POST /api/mask`: regex + checksums (ЕМБГ mod-11, IBAN mod-97 for MK and foreign, card Luhn), phone/email (Unicode)/plate (incl. lowercase Latin `sk-1234-ab`)/ЕДБ (label before or after), hyphenated ЕМБГ, and labelled ЕМБГ even when the checksum fails. Also offline name + address heuristics and the optional detector LLM for names/addresses. The same value always gets the same placeholder, and placeholders never collide with `[ИМЕ_1]`-like text already in the input.
- **The detector never sees structured values.** Regex hits are replaced before the text goes to the detector (`mask()` in `src/shield.ts`). LLM calls refuse HTTP redirects.
- `POST /api/chat` (`src/gateway.ts` `runChat`): mask → target → restore. Fallback chain `TARGET → TARGET2 → TARGET_LOCAL` (2 retries, 1s/3s backoff). An empty completion counts as a failure. **Verified live:** with an invalid Gemini key, the request fell through to the local gemma3:4b, and the UI badge shows who answered.
- **Fail closed when the detector is down.** If a detector is configured but errors, times out, or returns broken JSON, cloud targets are skipped and only `local` targets are tried. With no local target, nothing is sent (503). The response has `detectorFailed: true`, and the UI shows "детекторот не одговори → одговор од локален модел (облакот е прескокнат)". **Verified live** with `DETECTOR_MODEL=no-such-model`: Gemini was never called.
- Partial span overlaps keep the non-overlapping part masked. Restore needs a token boundary (`ИМЕ_1abc` stays as is).
- The target system prompt says not to invent missing facts and to leave `[датум]`-style blanks (`findUnfilled` highlights them).
- The server binds to `127.0.0.1` by default (`HOST=0.0.0.0` to expose it).
- `npm test`: 39 pass, 0 fail, 1 todo (R3b, deferred).

## Eval numbers (`eval/dataset.json`, 38 texts, exact match)

| Mode | Precision | Recall | F1 | TP / FP / FN | Avg time/text |
|---|---|---|---|---|---|
| Regex + heuristics (`npm run eval`) | 100.0% | 98.9% | 99.4% | 90 / 0 / 1 | 0.6 ms |
| + LLM gemma3:4b (`npm run eval -- --llm`) | 100.0% | 100.0% | 100.0% | 91 / 0 / 0 | 1091 ms |
| + LLM Gemma 4 31B (VEZILKA) | _not run yet_ | | | | |

Trap texts with no false positives: 8/8 in both modes.

- Before the review fixes, +LLM was 97.8% / 100% / 98.9% (FP: `med-02` institution as АДРЕСА, `gov-03` the label "ЕМБГ" as ИМЕ). Both went away once the detector stopped seeing raw structured values. That is a side effect of the R1 fix, not tuning, and it is one run of a 4B model, so treat it as noise-level.
- The dataset was written by the same people who wrote the rules, so these numbers are optimistic. The blind set (`eval/blind/`) is what will show real-world accuracy.

## Known bugs / weak spots
- Regex-only misses a lone first name: `ins-03` "Весна". The LLM catches it.
- **Offline heuristic misses Latin, prefix-free addresses** ("Partizanska 12, Skopje"). It is a todo test (R3b), deferred until the blind set shows how common it is.
- **No detector configured = regex + heuristics only, and the cloud is still used.** This is deliberate (an explicit config choice); only a *failing* detector fails closed.
- The target can still invent facts. The prompt asks it not to, but that's not enforced (R6).
- The foreign-IBAN rule fails (no match) if a Latin uppercase word follows the IBAN directly, e.g. "... 00 EUR".
- README still says "11 tests".

## Models configured (local `.env`, not committed)
| Role | Endpoint | Model |
|---|---|---|
| DETECTOR | local Ollama (`localhost:11434`) | `gemma3:4b` |
| TARGET | Google Gemini (OpenAI-compatible endpoint) | `gemini-3.8-flash` |
| TARGET2 | not set | |
| TARGET_LOCAL | not set, falls back to the detector (gemma3:4b on localhost) | |

Planned for the day: DETECTOR → VEZILKA Gemma 4 31B or Qwen3.8 27B. **Note:** once the detector is remote, it no longer doubles as the local fallback. Set `TARGET_LOCAL_*` to Ollama explicitly, or a detector outage means a 503 instead of a local answer.

## Review and pitch
- Review: `docs/review.md`. All 9 findings were checked with failing tests in `test/review.test.ts`; outcome per finding in HANDOFF.md.
- Pitch: `docs/pitch.md` (Macedonian, four minutes including demo, seven slides, ten judge questions).

- Submission: docs/SOLUTION.md revised with the court workflow and VEZILKA integration plan. Jury link, integration confirmation, and hackathon contributions are pending.
