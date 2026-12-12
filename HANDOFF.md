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
