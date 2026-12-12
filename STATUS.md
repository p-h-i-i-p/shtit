# Status

_Last updated: 2026-12-12 by [claude] (after Part A `dfa0853`, Part B `dfa0d62`, timeout fix `f1b0e2f`)_

## What works now
- **Detection, in priority order regex > gliner > qwen > heuristic:**
  - Regex + checksums: ЕМБГ (also hyphenated, and labelled ones with a bad checksum), ЕДБ, IBAN (MK + foreign), cards, phones, emails, plates.
  - **gliner-ner on VEZILKA** is the default detector for names/addresses (`GLINER_MIN_SCORE`, default 0.5).
  - **qwen4-14** as an LLM detector is opt-in (`DETECTOR_QWEN=on`).
  - Offline name/address heuristics fill the gaps.
  - A shorter span inside a longer one of the same type never splits it. A partial overlap keeps the part that sticks out, so nothing detected leaks.
- **Detector trust boundary:**
  - Detectors only see text with the structured values already masked.
  - Detectors may only run on localhost, the VEZILKA host (`LITELLM_BASE_URL`) or `TRUSTED_DETECTOR_HOSTS`. Any other host is refused before any request is made.
  - LLM calls refuse redirects.
- **Modes (`MODE` in .env):**
  - `SOVEREIGN`: target = qwen4-14 on VEZILKA → local Ollama. Nothing leaves VEZILKA.
  - `HYBRID`: Gemini (cloud) → VEZILKA qwen → local Ollama. Only masked text leaves.
  - The UI header shows the active mode and detectors (`GET /api/config`, no URLs/keys). The answer badge shows who answered (cloud / VEZILKA, суверено / local).
- **Fail closed:** if any configured detector fails (error, 429, timeout, broken JSON, untrusted host), cloud targets are skipped. Only VEZILKA/local are tried; with none, it returns 503 and sends nothing. The UI says "детекторот не одговори → одговор од локален/суверен модел".
- **qwen4-14 handling:**
  - `max_tokens: 32768` is always sent, and `<think>` blocks are stripped.
  - One request at a time per model (an in-process queue).
  - 503/429 are retried with backoff (1s/3s for targets, 1/2/4/8s for gliner).
- **Fallback timing:** a target that times out is skipped, not retried. Cloud timeout is 60 s, since Gemini took 47 s on the court sample.
- **Court decision demo sample (Theme 5):** the "Судска одлука" button. Names, ЕМБГ, addresses, phone and case number are all synthetic.
- **Deployed on RepoRun:** https://team79--ajhak.reporun.finki.net.mk (team-only access: open it signed in to RepoRun as a team79 member). Stack `stk_01M9K5695RQ8RNKXNJK8NV6DX3`, status running, validation valid, MODE=SOVEREIGN, gliner-ner detector, qwen4-14 target. Env values (LITELLM_API_KEY, QWEN_MODEL, MODE) live in RepoRun only.
- `npm test`: 52 pass, 0 fail, 1 todo (R3b).

### Verified live on VEZILKA (court sample)
- **HYBRID:** gliner-ner found all 7 name mentions; regex/heuristic found 2 ЕМБГ, 3 addresses and the phone. Gemini only got placeholders.
  - That run: Gemini timed out at 25 s ×3 (since fixed: 60 s, no retry). qwen returned 429 (my eval was using it), so local gemma answered.
  - Direct check: Gemini answers the masked court text in about 47 s and sometimes returns 503 "high demand".
- **SOVEREIGN while gliner was busy (429):** `detectorFailed: true`, cloud was not tried, heuristics still masked every name, and local gemma answered.

## Eval numbers

### Frozen synthetic set (`eval/dataset.json`, 38 texts, exact match)
| Mode | P | R | F1 | TP / FP / FN | Traps clean | Time/text |
|---|---|---|---|---|---|---|
| Regex + heuristics (`npm run eval`) | 100.0% | 98.9% | 99.4% | 90 / 0 / 1 | 8/8 | 0.6 ms |
| + gliner-ner (`-- --gliner`) | 97.8% | 100.0% | 98.9% | 91 / 2 / 0 | 6/8 | 1086 ms |
| + gemma3:4b local (`-- --llm`, earlier run) | 100.0% | 100.0% | 100.0% | 91 / 0 / 0 | 8/8 | 1091 ms |

gliner false positives: `trap-03` "Студентите" (a capitalised sentence start, as ИМЕ) and `trap-04` "4 кат" (as АДРЕСА). These are **not fixed**: the dataset is frozen, so similar cases must come from the blind set first.

### WikiANN mk (independent; first 300 test rows; PER only; `npm run eval:wikiann`)
| Mode | Exact P | Exact R | Exact F1 | Overlap P | Overlap R | Overlap F1 | FP | Time |
|---|---|---|---|---|---|---|---|---|
| Regex + heuristics | 61.8% | 18.8% | 28.8% | 82.4% | 25.0% | 38.4% | 6 | <1 s |
| + gliner-ner (`-- --gliner`) | 77.1% | 81.3% | 79.1% | 83.1% | 87.5% | 85.2% | 20 (9 on ORG/LOC) | 251 s |
| + qwen4-14 (`-- --qwen`) | 74.7% | 52.7% | 61.8% | 81.0% | 57.1% | 67.0% | 15 (13 on ORG/LOC) | 482 s |

112 gold PER spans. WikiANN is short Wikipedia fragments about mostly famous/foreign people. The offline heuristics are built for Macedonian private persons, hence the low regex-only recall. **GLiNER is the clear winner, and it's why it's the default detector.** The rows are real Wikipedia text, so they're cached in the gitignored `eval/.cache/` and never committed.

## Known bugs / weak spots
- gliner false positives on capitalised common nouns and "N кат" (see above).
- Offline heuristic misses Latin, prefix-free addresses ("Partizanska 12, Skopje"), tracked as todo test R3b.
- No detector configured = regex + heuristics only, and the cloud is still used (deliberate).
- **VEZILKA allows one running request per key and model (429 otherwise).** Our queue only serializes within one process, so a second process with the same key (an eval run, a second server) causes 429s. Don't run evals during the demo.
- The target can still invent facts (the prompt asks it not to).
- Foreign IBAN followed directly by a Latin uppercase word ("… 00 EUR") is not matched.
- `/health` cannot be checked from outside: the ingress returns 401 to anything not signed in to RepoRun (API keys don't count). Check it in a signed-in browser. The container has a wget healthcheck on /health.

## Models configured (local `.env`, values never committed)
| Role | Where | Model |
|---|---|---|
| Detector | VEZILKA LiteLLM | `gliner-ner` (default), `qwen4-14` opt-in via `DETECTOR_QWEN=on` |
| Sovereign target | VEZILKA LiteLLM | `qwen4-14` (`QWEN_MODEL`) |
| Cloud target (HYBRID) | Google Gemini | `gemini-3.8-flash` |
| Local fallback | Ollama on the laptop | `gemma3:4b` (from `DETECTOR_*`, which is otherwise ignored once VEZILKA is set) |

`MODE` is not set in `.env`, so it defaults to HYBRID because TARGET_* is set. Set `MODE=SOVEREIGN` for the "nothing leaves VEZILKA" demo.

## Review and pitch
- Review: `docs/review.md`. All findings have tests in `test/review.test.ts` (R1–R9, A1–A3); verdicts are in HANDOFF.md.
- Pitch: `docs/pitch.md`. Submission: `docs/SOLUTION.md`. Its numbers and "[TODO: потврди по интеграција]" can now be filled from this file.
