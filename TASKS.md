# Tasks

Owners: `[claude]`, `[gpt]`, `[gugo]` (human), `[friend]` (human). Tick `[x]` when done and log it in `HANDOFF.md`.

## Now
- [x] [claude] Retry + fallback chain for /api/chat (TARGET → TARGET2 → local Ollama), show "answeredBy" in UI
- [x] [claude] Fix docs/review.md findings (failing test first); detector down → local target only, shown in UI
- [x] [gugo] When the detector moves to VEZILKA, keep a local Ollama fallback (current .env: DETECTOR_* = Ollama is used as TARGET_LOCAL)
- [x] [gugo] Get VEZILKA access (LiteLLM: gliner-ner, qwen4-14)
- [x] [claude] Part A: detector host allowlist + end-to-end payload tests
- [x] [claude] Part B: gliner-ner detector, qwen4-14 (queue, think, max_tokens), SOVEREIGN/HYBRID modes, court sample, RepoRun files
- [x] [claude] WikiANN mk eval (regex vs +gliner vs +qwen), numbers in STATUS.md
- [ ] [gugo] Set MODE=SOVEREIGN or HYBRID in .env for the demo; don't run evals during the demo (VEZILKA 429)
- [ ] [gugo] Deploy to RepoRun (check stack.yml fields against RepoRun docs first)
- [ ] [gpt] Update docs/SOLUTION.md + pitch numbers from STATUS.md (WikiANN, gliner); review Part B commits
- [x] [claude] ~~Run eval with the 31B detector~~ VEZILKA offers qwen4-14, not 31B: evaluated gliner-ner and qwen4-14 instead (STATUS.md)
- [x] [gpt] Review the last commits for bugs and edge cases, write findings in docs/review.md and log them in HANDOFF.md

## Next
- [x] [gpt] Draft Macedonian submission in docs/SOLUTION.md
- [ ] [friend] Blind set: 15 messy texts in eval/blind/ without reading the code
- [x] [gpt] Pitch: 4-minute script with demo + slide outline + 10 likely judge questions with answers (docs/pitch.md)
- [ ] [gugo] Record a 60–90s backup demo video

## Stretch
- [ ] [claude] OCR: scanned form → text → mask (dots.mocr or PaddleOCR MK)
