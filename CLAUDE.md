# Штит: agent guide

This file is read by ChatGPT/Codex (`AGENTS.md`) and Claude (`CLAUDE.md`). The two files are identical: if you change one, copy the change to the other in the same commit.

## What Штит is

A privacy gateway for Macedonian text. It masks personal data (ЕМБГ, ЕДБ, IBAN, card numbers, phones, emails, licence plates, names, addresses) **before** the text reaches a cloud LLM, sends only the masked text, then puts the real values back into the answer.

```
user text ──► [regex + checksums] ──► masked text ──► target LLM (cloud)
              [detector LLM: names/addresses]               │
              [offline name + address heuristics]           ▼
user ◄──────────── restore([ИМЕ_1] → Марија…) ◄──────── answer
```

Overlap priority: regex > LLM > heuristic. The same value always gets the same placeholder. This is a hackathon project.

## How to run

```bash
npm install
cp .env.example .env        # set DETECTOR_*, TARGET_*, optional TARGET2_* / TARGET_LOCAL_*
npm test                    # unit tests, no LLM needed
npm run dev                 # http://localhost:3000 (demo UI + API)
npm run eval                # P/R/F1 on eval/dataset.json, regex + heuristics only
npm run eval -- --llm       # same, plus the detector LLM from .env
npm run eval -- --partial   # count same-type overlapping spans as hits
```

Without any LLM configured, `/api/mask` still works. `/api/chat` needs at least one `TARGET_*`.

## File map

| Path | What it does |
|---|---|
| `src/server.ts` | Express server: `POST /api/mask`, `POST /api/chat`, serves `public/` |
| `src/gateway.ts` | `runChat`: /api/chat logic, including fail-closed when the detector is down (cloud skipped, local only) |
| `src/shield.ts` | Merges spans from all detectors, resolves overlaps, masks, restores |
| `src/llm.ts` | OpenAI-compatible client, retry/backoff, target fallback chain (`TARGET` → `TARGET2` → local) |
| `src/types.ts` | Shared types (`EntityType`, `Span`, …) |
| `src/detectors/regex.ts` | Structured detectors (ЕМБГ, IBAN, phone…) and the address heuristic |
| `src/detectors/names.ts` | Offline name heuristic and stoplists |
| `src/detectors/validators.ts` | Checksums (mod-11, mod-97, Luhn) and fake-data generators |
| `src/detectors/llm.ts` | Detector prompt for names/addresses, plus the post-filter |
| `public/index.html` | Demo UI |
| `test/*.test.ts` | Unit tests (`node:test` via tsx). `test/review.test.ts` = regression tests for `docs/review.md` |
| `docs/review.md`, `docs/pitch.md` | Code review findings; pitch script + judge Q&A |
| `eval/dataset.json` | **Frozen** eval set (38 synthetic texts). Do not edit. |
| `eval/run.ts` | Eval runner |
| `eval/build-dataset.ts` | Script that generated the frozen dataset |
| `eval/blind/` | New, unseen test cases go here |
| `STATUS.md` / `TASKS.md` / `HANDOFF.md` | Coordination between agents (see below) |

## Rules

1. **Never commit `.env` or real personal data.** Synthetic data only (hackathon rule). Use `makeEmbg` / `makeMkIban` in `validators.ts` to generate valid-looking fakes.
2. **Run `npm test` before every commit. Never commit red tests.**
3. **Never tune rules against `eval/dataset.json`.** It is frozen. Put new cases in `eval/blind/`.
4. **Small commits.** Prefix the message with `[claude]` or `[gpt]`, e.g. `[gpt] fix phone regex for 02 landlines`.
5. **Before starting:** read `STATUS.md`, `TASKS.md` and the last 3 entries of `HANDOFF.md`.
6. **When done:** update `STATUS.md`, tick your item in `TASKS.md`, and append an entry to `HANDOFF.md`. Never rewrite earlier `HANDOFF.md` entries.
7. Pull before you start (`git pull --rebase`) and push when you finish, so the other agent sees your work.
