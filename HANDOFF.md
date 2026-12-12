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
