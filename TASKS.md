# Tasks

Owners: `[claude]`, `[gpt]`, `[gugo]` (human), `[friend]` (human). Tick `[x]` when done and log it in `HANDOFF.md`.

## Now
- [x] [claude] Retry + fallback chain for /api/chat (TARGET → TARGET2 → local Ollama), show "answeredBy" in UI
- [x] [claude] Fix docs/review.md findings (failing test first); detector down → local target only, shown in UI
- [ ] [gugo] When the detector moves to VEZILKA, set TARGET_LOCAL_* to Ollama in .env (otherwise a detector outage = 503)
- [ ] [gugo] Get VEZILKA access guide, put Gemma 4 31B / Qwen3.8 27B in DETECTOR_*
- [ ] [claude] Run eval with the 31B detector, record numbers in STATUS.md
- [x] [gpt] Review the last commits for bugs and edge cases, write findings in docs/review.md and log them in HANDOFF.md

## Next
- [x] [gpt] Draft Macedonian submission in docs/SOLUTION.md
- [ ] [friend] Blind set: 15 messy texts in eval/blind/ without reading the code
- [x] [gpt] Pitch: 4-minute script with demo + slide outline + 10 likely judge questions with answers (docs/pitch.md)
- [ ] [gugo] Record a 60–90s backup demo video

## Stretch
- [ ] [claude] OCR: scanned form → text → mask (dots.mocr or PaddleOCR MK)
