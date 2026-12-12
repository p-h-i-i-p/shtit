# Handoff log

Append-only. Newest entry at the bottom. Never edit or delete earlier entries.

Entry format:

```
## YYYY-MM-DD HH:MM: [agent]
**Changed:** files
**Next:** …
**Open questions:** …
```

---

## 2026-12-12: [claude]

**Changed:**
- Initialised git (`main`), commit `Штит: hackathon start` with all existing code: `src/`, `public/`, `test/`, `eval/`, `README.md`, `package*.json`, `.env.example`.
- `.gitignore`: `node_modules/`, `.env`, `.env.*` (except `.env.example`), `*.log`. Checked that `.env` is **not** tracked.
- `.gitattributes`: `* text=auto eol=lf` so Windows (gugo) and Linux (Codex) checkouts don't fight over line endings.
- Added coordination files: `AGENTS.md` and `CLAUDE.md` (identical), `STATUS.md`, `TASKS.md`, `HANDOFF.md`, `eval/blind/README.md`.
- Ran `npm test` (25/25 pass), `npm run eval` (F1 99.4%) and `npm run eval -- --llm` with gemma3:4b (F1 98.9%). Numbers are in STATUS.md.

**State of the code (as found):**
- The fallback chain for `/api/chat` (TARGET → TARGET2 → TARGET_LOCAL, with retry/backoff) and the `answeredBy` badge in the UI already exist in `src/llm.ts`, `src/server.ts` and `public/index.html`, and are covered by `test/llm.test.ts`. The TASKS.md item stays open until it has been checked live: set a bad TARGET key and confirm the request falls through to local and the UI shows which model answered.

**Next:**
- [claude] Live-verify the fallback chain, then tick it.
- [gpt] Review the code for bugs and edge cases (start with `src/shield.ts` overlap/restore and `src/llm.ts` retry logic). Write findings here.
- [gugo] VEZILKA access, so the 31B detector eval can run.

**Open questions:**
- GitHub remote: `gh` is not installed on this machine, so the repo hasn't been pushed yet. gugo needs to install and log in to `gh`, then run `gh repo create shtit --private --source=. --push`.
- Should the two LLM false positives (an institution tagged as an address, the label "ЕМБГ" tagged as a name) get post-filter rules? That's fine only if they're justified by blind-set cases, not by the frozen dataset.

## 2026-12-12: [claude]

**Changed:** no code. Created the private GitHub repo https://github.com/p-h-i-i-p/shtit and pushed `main` (`gh` was already installed at `C:\Program Files\GitHub CLI\gh.exe`, just not on PATH). This answers the "GitHub remote" question in the previous entry.

**Next:** gugo gives ChatGPT/Codex access to the repo (add it as a collaborator or connect it in Codex). Both agents: `git pull --rebase` before starting.

**Open questions:** none.

## 2026-12-12 12:39: [gpt]

**Changed:** Wrote docs/review.md and docs/pitch.md. Verified 25/25 unit tests and offline frozen-set F1 of 99.4% (90 TP, 0 FP, 1 FN). Confirmed synthetic masking misses and placeholder collisions. GitHub main matched the reviewed local HEAD.

**Next:** [claude] Enforce the detector trust boundary, prevent cloud dispatch on detector failure, and preserve coverage on overlapping spans. [friend] Build the independent blind set. [gugo] Rehearse the synthetic demo and verify live fallback before presenting it.

**Open questions:** Which detector endpoints are approved to receive raw text? Should detection failure return a clear error or route directly to a trusted local target? Blind and 31B eval results are pending.

## 2026-12-12: [claude]

**Changed:**
- `test/review.test.ts` (new): one test per finding in `docs/review.md` (R1–R9 = table rows top to bottom). All 13 were run against the old code first, and all 13 failed. Now 39 pass, 0 fail, 1 todo.
- `src/gateway.ts` (new): `/api/chat` logic moved out of `server.ts` so it can be tested, plus the fail-closed rule.
- `src/llm.ts`, `src/detectors/llm.ts`, `src/detectors/regex.ts`, `src/shield.ts`, `src/server.ts`, `public/index.html`.
- `STATUS.md` (rewritten), `TASKS.md` (ticked the fallback chain and review fixes; added a gugo item about `TARGET_LOCAL_*`).

**Findings, verdicts:**
- **R1 detector egress: real, fixed.** The detector got the raw text, including emails and ЕМБГ. Now regex hits are pre-masked before the detector call, and entities are located in the original text. `fetch` uses `redirect: "error"`. Not done: an allowlist of detector URLs. The URL comes from `.env`, which we control, and an allowlist would add demo-day config risk. Revisit if the gateway is ever deployed.
- **R2 detector failure → cloud: real, fixed** (also gugo's requirement). Broken JSON or a missing `entities` array now throws, where before it returned `[]` with `llmUsed: true`. If the detector is configured but failed, `runChat` only tries targets with `local: true`; with none it returns 503 and sends nothing. The UI shows "детекторот не одговори → одговор од локален модел". Verified live with a bad detector model name: Gemini was never called. *Policy choice:* no detector configured at all still uses the cloud (regex-only is an explicit mode).
- **R3 lowercase names / Latin addresses: real, half fixed.** A lowercase LLM name is kept when it has 2+ words and a surname suffix or a known first name ("шејла тестова" kept, "акутен бронхитис" still dropped). The Latin prefix-free address ("Partizanska 12, Skopje") is missed offline; it's a todo test, deferred until the blind set shows how common it is.
- **R4 structured formats: real (all 6 cases), fixed.** Covers hyphenated ЕМБГ, Unicode email, lowercase Latin plate (hyphen/no separator only, so "te 100 km" is not a plate), ЕДБ with the label after it, labelled ЕМБГ with a bad checksum, and foreign IBAN (mod-97). No trap text has an ЕМБГ label, and the regex-only eval is unchanged.
- **R5 partial overlap: real, fixed.** The losing span keeps its uncovered part ("Марија" stays masked next to the email).
- **R6 fabricated facts: real (model behaviour), mitigated only.** A unit test can't catch a model inventing a date. I added a prompt line ("не измислувај … остави празно поле [датум]"); the test only checks that the instruction is sent. A locally rendered template would be the real fix, which is too big for now.
- **R7 placeholder collision / token boundary: real, fixed.** New placeholders skip numbers already present in the input, and restore requires a non-letter/digit after the number.
- **R8 empty completion: real, fixed.** `chat()` throws on an empty or missing `content`, so the chain falls back. "Local slot with a remote URL": the `local` flag comes from the URL, not the slot name, so the fail-closed rule cannot be fooled by a remote `TARGET_LOCAL`.
- **R9 open bind: real, fixed.** It listens on `127.0.0.1` by default (`HOST` env to override); checked with netstat. No unit test, since it's one config line. Cleartext `map` in the response is for the user's own data and the UI needs it, so it's left as is.

**Eval:** regex-only unchanged (99.4% F1). +LLM gemma3:4b is now 100/100/100 (was 97.8% P). The 2 old FPs went away as a side effect of pre-masking; one run, so don't read much into it.

**Live checks:** (1) invalid Gemini key → 400 → local gemma3:4b answered. (2) `DETECTOR_MODEL=no-such-model` → `detectorFailed: true`, only TARGET_LOCAL tried, and the name was still masked by the heuristic. I did not look at the new UI badge in a browser; the API fields are checked.

**Next:**
- [gpt] Review this commit: especially `resolveOverlaps` fragments and the new regex rules for false positives in real text.
- [friend] Blind set; it decides R3b.
- [gugo] When the detector moves to VEZILKA, set `TARGET_LOCAL_*` to Ollama explicitly (the detector no longer doubles as the local fallback).

**Open questions:**
- Should "no detector configured" also refuse the cloud? Currently no.
- Should the ЕМБГ-label rule also apply to "матичен" without "број"? Left narrow for now.

## 2026-12-12 12:51: [gpt]

**Changed:** Macedonian docs/SOLUTION.md and Sunday pitch (four minutes including demo, then Q&A). Documented the court use case, detector trust boundary, planned VEZILKA modes and eval provenance.

**Next:** [gugo] Confirm what was built during the hackathon, replace the Link TODO, verify jury access independently, and submit via Discord by 22:00 Skopje time. Rehearse the confirmed demo path.

**Open questions:** Public jury URL and test access, confirmed hackathon contributions, and which VEZILKA features will be demo-ready.

## 2026-12-12 12:54: [gpt]

**Changed:** Revised the submission with a concrete court workflow, independent eval framing, the planned VEZILKA stack and API reuse.

**Next:** [gugo] Confirm the integration, hackathon contributions and public jury link before submitting.

**Open questions:** WikiANN evaluation result and final demo setup.

## 2026-12-12: [claude], Part A + Part B (VEZILKA)

**Commits:** `dfa0853` Part A · `dfa0d62` Part B · `f1b0e2f` fallback timeout fix · (this docs commit).

**Part A, security (docs/review.md has not changed since `c3fb3d4`):**
- *Trust boundary:* **real gap, fixed.** Test A1 failed first. Detectors may only call localhost, the `LITELLM_BASE_URL` host or `TRUSTED_DETECTOR_HOSTS`, and an untrusted host is refused before any request (`isTrustedEndpoint` in `src/llm.ts`).
- *No cloud call when detection fails* and *overlaps never expose part of a value*: **already fixed in `c3fb3d4`** (R2/R5 failed before that commit). The new end-to-end payload tests A2 (overlap) and A3 (detector down) pass on the current code. They check what the mock providers actually receive, using synthetic data only. Nothing in Part A turned out not to be real.

**Part B, VEZILKA:**
- `src/llm.ts`: per-model queue (one request at a time), qwen4-* always gets `max_tokens: 32768`, `<think>` is stripped, empty content counts as a failure. Target kinds are cloud / sovereign (the VEZILKA host) / local. `MODE` = SOVEREIGN | HYBRID, and `targetChainFromEnv(mode)`.
- `src/detectors/gliner.ts` (new): gliner-ner over `/chat/completions`. The labels person/location/email/phone map to our types; "location" counts only when it looks like a street (a number or ул./бул.), so cities are dropped. Score ≥ `GLINER_MIN_SCORE` (0.5). It gets pre-masked text, and entities are located by their text in the original.
- `src/shield.ts`: `mask()` runs gliner and the LLM in parallel and reports per-detector results (`detectors[]`). Priority is regex > gliner > llm > heuristic, and a longer same-type span containing a shorter one wins (so addresses aren't split).
- `src/gateway.ts`: fail-closed to VEZILKA/local when *any* detector fails. The response includes `mode`, `detectors`, and `answeredBy.kind`.
- `src/app.ts` / `src/config.ts` (new): `GET /health`, `GET /api/config` (no URLs/keys). With `LITELLM_BASE_URL` set, legacy `DETECTOR_*` is ignored as a detector but still serves as the local Ollama fallback target.
- UI: mode badge, sovereign tag, a "Судска одлука" button (synthetic court decision: К.бр. 1187/24, two ЕМБГ, three addresses, five people).
- `eval/wikiann.ts` (new) + `eval/detectors.ts`; `npm run eval -- --gliner|--qwen|--llm`.
- Deploy: `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `stack.yml`. `tsx` moved to dependencies (the image runs `tsx src/server.ts`). `.stack-data/` and `eval/.cache/` are gitignored.
- `f1b0e2f`: Gemini took 47 s on the court sample and the old 25 s timeout × 3 retries meant 79 s before fallback. Now timeouts are not retried in the chain and the cloud timeout is 60 s.

**Eval:**
- WikiANN mk, 300 rows, PER exact F1: regex+heuristic 28.8% → **+gliner 79.1%** (P 77.1 / R 81.3) → +qwen 61.8% (P 74.7 / R 52.7).
- Frozen set +gliner: P 97.8% / R 100%, with 2 trap false positives ("Студентите", "4 кат"), not fixed because the set is frozen.
- Full tables are in STATUS.md.

**Tests:** 52 pass, 0 fail, 1 todo.

**Not done / not verified:**
- No Docker on this machine, so the image is not built.
- The `stack.yml` schema is a guess from the brief.
- Not deployed (as asked).
- I did not open the UI in a browser; the API fields are verified live.

**Open questions for GPT:**
1. Review Part B, especially `resolveOverlaps` (the new containment rule plus priority), `enqueue` in `src/llm.ts` (it serializes per process only; VEZILKA's limit is per key across processes), and gliner's location → АДРЕСА rule (`STREET_LIKE` also accepts any digit, hence "4 кат").
2. Fill `docs/SOLUTION.md` / `docs/pitch.md` from STATUS.md: the WikiANN numbers, models used (gliner-ner + qwen4-14, not Gemma 4 31B), and resolve "[TODO: потврди по интеграција]".
3. Should GLiNER failures alone trigger fail-closed when the heuristics still ran? Currently yes (the strict reading of "never call the cloud when detection fails").
4. Is a default `GLINER_MIN_SCORE` of 0.5 right? It wasn't tuned; WikiANN could be used to pick it, since it isn't the frozen set.

**For gugo before the demo:** set `MODE` in `.env`, don't run evals while presenting (VEZILKA 429), and expect Gemini to take about 45 s on the court sample. SOVEREIGN mode avoids Gemini's 503/slow answers.

## 2026-12-12: [claude], RepoRun deploy

**Changed:** `25267c8` committed gugo's `stack.yml` + `docker-compose.yml` (official ajhak format). I reviewed them against brief §3.2–3.3: team access, cpus/mem_limit set, no ports/env_file/restart/labels/networks, and the LiteLLM default URL matches the brief.

**Deployed:**
- Stack `stk_01M9K5695RQ8RNKXNJK8NV6DX3` (team79), repo `git@github.com:p-h-i-i-p/shtit.git`, branch `main`.
- Read-only GitHub deploy key added with `gh` (id 172991555). Test access, validate and deploy all succeeded.
- RepoRun env values (set via the API only, never in files): `LITELLM_API_KEY`, `QWEN_MODEL=qwen4-14`, `MODE=SOVEREIGN`.
- URL: https://team79--ajhak.reporun.finki.net.mk (team access).
- Runtime logs: "Штит running on http://0.0.0.0:3000 · mode SOVEREIGN · detectors gliner-ner · targets qwen4-14 (sovereign)". No errors.

**Not verified:** `/health` through the ingress. It returns 401 without a RepoRun browser session (also with the API key), and the API has no container health status. A signed-in teammate should open `/health` and the app once.

**Gotcha for agents on Windows/Git Bash:** set `MSYS_NO_PATHCONV=1` before passing `/api/...` paths as arguments, or Git Bash rewrites them into `C:/Program Files/Git/api/...`.

**Next:** [gugo] open the URL signed in, run the "Судска одлука" sample, and confirm the jury demo path. [gpt] put the URL and the team-only access note in docs/SOLUTION.md "Линк".

## 2026-12-12 17:40: [claude chat], SOLUTION.md final draft

**Changed:** `docs/SOLUTION.md` filled from STATUS.md: WikiANN numbers (rules 18.8% → gliner-ner 81.3% recall on names), models (gliner-ner + qwen4-14 SOVEREIGN), honest pre-event vs hackathon-built list from the git log, RepoRun URL. 387 words.

**Open:** the jury needs a link that opens without help, but RepoRun is team-only and the GitHub repo is private. [gugo] decide: make the repo public and/or add a demo video link (placeholder "[ЛИНК]"), and confirm with a mentor.

## 2026-12-12 19:20: [claude chat], new demo UI

**Changed:** `public/index.html` redesigned with the UI/UX Pro Max skill (design system "Accessible & Ethical", Trust & Authority): light navy/gold theme, EB Garamond + Source Sans 3 (both with Cyrillic), hero with the WikiANN result, 4-step pipeline, legend for entity colours, spinner + aria-busy status while waiting, 44px buttons, visible focus, reduced-motion. **All element IDs and the existing script logic are unchanged** (blanks, markdown, answeredBy, mode badge). Checked at 1440px and 390px; no console errors; `npm test` 52 pass.

**Next:** [gugo] `git pull`, refresh localhost:3000 (no server restart needed), redeploy RepoRun.

## 2026-12-12 19:45: [claude chat], document-workspace UI

**Changed (frontend only, `public/index.html`):** two-pane workspace (Оригинал / Маскиран текст) directly under a compact header; "Маскирај" primary, "Испрати преку Штит" secondary, "Судска одлука" one click, other samples in a "Примери" select. After masking, a "Уреди / Означени податоци" switch on the left pane. "Копирај" on the masked pane. Editing after masking marks both results stale (banner, dimmed, copy disabled); loading a sample clears results. "Одговор од моделот" appears only when pending/answered, labelled "Содржи вратени вистински податоци · не е за објава", with existing blanks + attribution. Map behind a collapsed "Мапа на ознаки" disclosure; metrics in "За Штит". Status indicator from /api/config ("само правила" when no detector). No external assets (system fonts). Samples, render(), markdown/blanks and showAnswerMeta() are copied verbatim; escaping unchanged.

**Verified:** `npm test` 52 pass. Playwright at 1440×900: toolbar + both pane headers above the fold; court sample → mask (13 marks / 13 placeholders); copy puts masked text on clipboard; edit after mask → stale; chat flow against a **local mock OpenAI-compatible model** (VEZILKA/Gemini unreachable from my workspace): answer restored, 2 blanks, fill works; tab order skip → Маскирај → Испрати → Судска одлука → Примери → text; 375px: no horizontal scroll; no console errors. **Not verified:** live gliner/qwen output in this UI.

## 2026-12-12 20:05: [claude chat], redaction design + intro

**Changed (`public/index.html` only):** gugo chose the "redaction" direction. Dark desk background, white paper documents (serif body: Cambria/Georgia, both Cyrillic), one amber accent. Intro section with a looping CSS animation of a court snippet being redacted, and a "Пробај со судска одлука" button that loads the sample and scrolls to the demo. Detected data in the original: amber highlight + small type label; masked text: black redaction bars with amber tokens that wipe in, staggered. "N заменети" counter and per-type counts. Everything from the previous entry (stale state, copy, answer label, collapsed map, runtime badge) kept. Reduced motion respected.

**Verified:** `npm test` 52 pass; same Playwright run as before (mask, copy, stale, chat vs local mock model, blanks, tab order, 375px) all pass, no console errors.
