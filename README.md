# 🛡️ Штит

Privacy gateway: masks Macedonian personal data **before** text reaches an LLM, then puts the real values back in the answer.

```
user text ──► [regex + checksum]  ──► masked text ──► target LLM (cloud)
              [detector LLM: имиња/адреси]                │
              [offline name+address heur.]                ▼
user ◄──────────────── restore([ИМЕ_1] → Марија…) ◄── answer
```

## Run

```bash
npm install
cp .env.example .env      # set the detector + target models
npm test                  # unit tests, no LLM needed
npm run eval              # P/R/F1 on eval/dataset.json (add -- --llm to include the detector LLM)
npm run dev               # http://localhost:3000
```

Without any LLM configured, `/api/mask` still works (regex + heuristic). `/api/chat` needs `TARGET_*`.

Quickest local setup: install Ollama → `ollama pull gemma3:4b` → `.env` as in `.env.example`.
**On the day:** change `DETECTOR_BASE_URL` / `DETECTOR_MODEL` to the VEZILKA endpoint (Gemma 4 31B or Qwen3.8 27B).

## What it detects

| Type | How | Validation |
|---|---|---|
| ЕМБГ | 13 digits | date + mod-11 control digit |
| ЕДБ | MK/4 + 12 digits | "МК" prefix or "ЕДБ/даночен" nearby |
| IBAN | MK + 17 digits | mod-97 |
| КАРТИЧКА | 15–19 digits | Luhn |
| ТЕЛЕФОН | +389 / 00389 / 0 + 7x, 02, 0xx | format |
| ЕМАИЛ | regex | — |
| РЕГИСТАРСКА | SK/СК, OH/ОХ… + digits + 2 letters | format |
| ИМЕ, АДРЕСА | detector LLM (few-shot) | whole-word match + post-filter (cities, institutions, digits, lowercase) |
| ИМЕ (fallback) | "Име Презиме-ски/-ов/-ев…" | stoplist |
| АДРЕСА (fallback) | ул./улица/бул./булевар + 1–4 words + [бр.] number [, city] | street prefix required |

Priority on overlap: regex > LLM > heuristic. The same value always gets the same placeholder.

## API

- `POST /api/mask` `{text}` → `{masked, map, spans, llmUsed, ms}`
- `POST /api/chat` `{text}` → the above + `answerMasked`, `answer` (restored)

## Files

- `src/detectors/validators.ts`: checksums + fake-data generators (`makeEmbg`, `makeMkIban`)
- `src/detectors/regex.ts`: structured detectors + name heuristic
- `src/detectors/llm.ts`: detector prompt for names/addresses
- `src/shield.ts`: merge spans, mask, restore
- `src/llm.ts`: OpenAI-compatible client
- `src/server.ts`, `public/index.html`: API + demo UI

All demo data is synthetic (hackathon rule).
