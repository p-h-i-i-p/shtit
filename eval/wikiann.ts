/**
 * Independent name eval on Macedonian WikiANN (unimelb-nlp/wikiann, config "mk", test split).
 * Scores only PER (our ИМЕ). WikiANN is written by other people, unlike eval/dataset.json.
 *
 *   npm run eval:wikiann                     regex + heuristics
 *   npm run eval:wikiann -- --gliner         + gliner-ner (VEZILKA)
 *   npm run eval:wikiann -- --qwen           + qwen4-14 as LLM detector (VEZILKA)
 *   npm run eval:wikiann -- --limit 100      fewer rows (default 300)
 *
 * The rows are real Wikipedia text (public figures), so they are cached in eval/.cache/ (gitignored) and never
 * committed: the repo only holds synthetic data.
 * Caveat: WikiANN sentences are short Wikipedia fragments (titles, lists), not documents, and most PER are
 * famous/historical people; Штит is tuned for private persons in forms. Treat this as a stress test.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mask } from "../src/shield.js";
import { detectorsFromArgs } from "./detectors.js";

const argv = process.argv.slice(2);
const args = new Set(argv);
const limitIdx = argv.indexOf("--limit");
const LIMIT = limitIdx >= 0 ? Number(argv[limitIdx + 1]) : 300;
const { detector, gliner, label } = detectorsFromArgs(args);

interface Row {
  tokens: string[];
  ner_tags: number[];
}
const TAGS = ["O", "B-PER", "I-PER", "B-ORG", "I-ORG", "B-LOC", "I-LOC"];

const cacheDir = fileURLToPath(new URL("./.cache/", import.meta.url));
const cacheFile = `${cacheDir}wikiann-mk-test-${LIMIT}.json`;

async function loadRows(): Promise<Row[]> {
  if (existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, "utf8"));
  const rows: Row[] = [];
  for (let offset = 0; offset < LIMIT; offset += 100) {
    const length = Math.min(100, LIMIT - offset);
    const url = `https://datasets-server.huggingface.co/rows?dataset=unimelb-nlp/wikiann&config=mk&split=test&offset=${offset}&length=${length}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`WikiANN download failed: HTTP ${res.status}`);
    const data = (await res.json()) as { rows: { row: Row }[] };
    rows.push(...data.rows.map((r) => ({ tokens: r.row.tokens, ner_tags: r.row.ner_tags })));
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cacheFile, JSON.stringify(rows));
  return rows;
}

/** text = tokens joined by spaces; PER spans as character offsets in that text. */
function toExample(row: Row) {
  const starts: number[] = [];
  let text = "";
  for (const t of row.tokens) {
    if (text) text += " ";
    starts.push(text.length);
    text += t;
  }
  const gold: { start: number; end: number; text: string }[] = [];
  const other: { start: number; end: number; text: string }[] = []; // ORG/LOC spans (for the error breakdown)
  let cur: { start: number; end: number; per: boolean } | null = null;
  const flush = () => {
    if (!cur) return;
    (cur.per ? gold : other).push({ start: cur.start, end: cur.end, text: text.slice(cur.start, cur.end) });
    cur = null;
  };
  row.ner_tags.forEach((tag, i) => {
    const name = TAGS[tag] ?? "O";
    const end = starts[i] + row.tokens[i].length;
    if (name.startsWith("B-") || (name.startsWith("I-") && !cur)) {
      flush();
      cur = { start: starts[i], end, per: name.endsWith("PER") };
    } else if (name.startsWith("I-") && cur) {
      cur.end = end;
    } else flush();
  });
  flush();
  return { text, gold, other };
}

const rows = await loadRows();
const t0 = Date.now();
let tpExact = 0, tpOverlap = 0, fp = 0, fpOnOrgLoc = 0, nGold = 0, nPred = 0, detFail = 0;
const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;

for (const [i, row] of rows.entries()) {
  const ex = toExample(row);
  const res = await mask(ex.text, { detector, gliner });
  if (res.detectors.some((d) => !d.ok)) detFail++;
  const pred = res.spans.filter((s) => s.type === "ИМЕ");
  nGold += ex.gold.length;
  nPred += pred.length;
  const usedExact = new Set<number>();
  const usedOverlap = new Set<number>();
  for (const p of pred) {
    const e = ex.gold.findIndex((g, gi) => !usedExact.has(gi) && g.start === p.start && g.end === p.end);
    if (e >= 0) usedExact.add(e);
    const o = ex.gold.findIndex((g, gi) => !usedOverlap.has(gi) && overlaps(g, p));
    if (o >= 0) usedOverlap.add(o);
    else {
      fp++;
      if (ex.other.some((x) => overlaps(x, p))) fpOnOrgLoc++;
    }
  }
  tpExact += usedExact.size;
  tpOverlap += usedOverlap.size;
  if ((i + 1) % 50 === 0) process.stderr.write(`  ${i + 1}/${rows.length}\n`);
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const f1 = (p: number, r: number) => (p + r ? (2 * p * r) / (p + r) : 0);
const pE = nPred ? tpExact / nPred : 1, rE = nGold ? tpExact / nGold : 1;
const pO = nPred ? (nPred - fp) / nPred : 1, rO = nGold ? tpOverlap / nGold : 1;

console.log(`\nWikiANN mk (test, first ${rows.length} rows), PER only: ${label}`);
console.log(`gold PER spans: ${nGold}, predicted ИМЕ spans: ${nPred}`);
console.log(`exact   P ${pct(pE)}  R ${pct(rE)}  F1 ${pct(f1(pE, rE))}`);
console.log(`overlap P ${pct(pO)}  R ${pct(rO)}  F1 ${pct(f1(pO, rO))}`);
console.log(`false positives: ${fp} (of which on ORG/LOC: ${fpOnOrgLoc})`);
console.log(`time: ${((Date.now() - t0) / 1000).toFixed(0)} s${detFail ? `, detector failed on ${detFail} rows` : ""}`);
