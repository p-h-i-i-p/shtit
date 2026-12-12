/**
 * Detection eval: runs mask() over eval/dataset.json and scores the spans it found.
 *
 *   npm run eval              regex + offline heuristics only
 *   npm run eval -- --llm     also the detector LLM from .env (DETECTOR_*)
 *   npm run eval -- --partial count same-type overlapping spans as hits (default: exact boundaries)
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { mask } from "../src/shield.js";
import { configFromEnv, type LlmConfig } from "../src/llm.js";
import type { EntityType, Span } from "../src/types.js";

interface Item {
  id: string;
  domain: string;
  text: string;
  expected: { type: EntityType; text: string }[];
}
interface Gold {
  type: EntityType;
  text: string;
  start: number;
  end: number;
}
interface Counts {
  tp: number;
  fp: number;
  fn: number;
}

const args = new Set(process.argv.slice(2));
const useLlm = args.has("--llm");
const partial = args.has("--partial");

let detector: LlmConfig | null = null;
if (useLlm) {
  try {
    process.loadEnvFile?.(".env");
  } catch {
    /* fall through to the check below */
  }
  detector = configFromEnv("DETECTOR");
  if (!detector) {
    console.error("--llm needs DETECTOR_BASE_URL and DETECTOR_MODEL in .env (see .env.example)");
    process.exit(1);
  }
}

const dataset: Item[] = JSON.parse(
  readFileSync(fileURLToPath(new URL("./dataset.json", import.meta.url)), "utf8"),
);

/** Turn expected {type,text} into character offsets (repeated values map to successive occurrences). */
function locate(item: Item): Gold[] {
  const nextFrom = new Map<string, number>();
  return item.expected.map((e) => {
    const start = item.text.indexOf(e.text, nextFrom.get(e.text) ?? 0);
    if (start < 0) throw new Error(`${item.id}: expected "${e.text}" not found in text`);
    nextFrom.set(e.text, start + e.text.length);
    return { ...e, start, end: start + e.text.length };
  });
}

const hit = (g: Gold, s: Span) =>
  g.type === s.type && (partial ? s.start < g.end && g.start < s.end : s.start === g.start && s.end === g.end);

const perType = new Map<string, Counts>();
const bump = (type: string, k: keyof Counts) => {
  const c = perType.get(type) ?? { tp: 0, fp: 0, fn: 0 };
  c[k]++;
  perType.set(type, c);
};

const misses: string[] = [];
const falsePositives: string[] = [];
let totalMs = 0;
let llmFailures = 0;
let firstLlmError: string | undefined;

const mode = `${useLlm ? `regex + heuristics + LLM (${detector!.model})` : "regex + heuristics (no LLM)"}, ${partial ? "partial" : "exact"} match`;
console.log(`\nШтит eval: ${dataset.length} texts, ${mode}\n`);

for (const item of dataset) {
  const gold = locate(item);
  const t0 = performance.now();
  const res = await mask(item.text, { detector });
  totalMs += performance.now() - t0;
  if (useLlm && !res.llmUsed) {
    llmFailures++;
    firstLlmError ??= res.llmError;
  }

  const matched = new Set<Gold>();
  for (const s of res.spans) {
    const g = gold.find((g) => !matched.has(g) && hit(g, s));
    if (g) {
      matched.add(g);
      bump(s.type, "tp");
    } else {
      bump(s.type, "fp");
      // hint when the span overlaps a gold span (wrong type or wrong boundaries)
      const near = gold.find((g) => s.start < g.end && g.start < s.end);
      const why = near ? `  (gold: ${near.type} "${near.text}")` : "";
      falsePositives.push(`${item.id.padEnd(8)} ${s.type.padEnd(12)} "${s.text}" [${s.source}]${why}`);
    }
  }
  for (const g of gold) {
    if (matched.has(g)) continue;
    bump(g.type, "fn");
    misses.push(`${item.id.padEnd(8)} ${g.type.padEnd(12)} "${g.text}"`);
  }
}

// ---------------- report ----------------
const prf = ({ tp, fp, fn }: Counts) => {
  const p = tp + fp ? tp / (tp + fp) : 1;
  const r = tp + fn ? tp / (tp + fn) : 1;
  const f = p + r ? (2 * p * r) / (p + r) : 0;
  return { p, r, f };
};
const pct = (x: number) => (x * 100).toFixed(1).padStart(6) + "%";
const row = (name: string, c: Counts) => {
  const { p, r, f } = prf(c);
  return `${name.padEnd(13)} ${pct(p)} ${pct(r)} ${pct(f)}   ${String(c.tp).padStart(3)} ${String(c.fp).padStart(3)} ${String(c.fn).padStart(3)}`;
};

const total: Counts = { tp: 0, fp: 0, fn: 0 };
for (const c of perType.values()) {
  total.tp += c.tp;
  total.fp += c.fp;
  total.fn += c.fn;
}

console.log(`${"type".padEnd(13)} ${"prec".padStart(7)} ${"recall".padStart(7)} ${"F1".padStart(7)}    TP  FP  FN`);
console.log("-".repeat(54));
for (const [type, c] of [...perType].sort((a, b) => (b[1].tp + b[1].fn) - (a[1].tp + a[1].fn))) {
  console.log(row(type, c));
}
console.log("-".repeat(54));
console.log(row("OVERALL", total));

console.log(`\nMisses (${misses.length}):`);
console.log(misses.length ? misses.map((m) => "  " + m).join("\n") : "  none");
console.log(`\nFalse positives (${falsePositives.length}):`);
console.log(falsePositives.length ? falsePositives.map((m) => "  " + m).join("\n") : "  none");

const trapItems = dataset.filter((d) => d.expected.length === 0);
const cleanTraps = trapItems.filter((d) => !falsePositives.some((f) => f.startsWith(d.id.padEnd(8)))).length;
console.log(`\nTrap texts with no false positives: ${cleanTraps}/${trapItems.length}`);
console.log(`Average time per text: ${(totalMs / dataset.length).toFixed(2)} ms`);
if (useLlm && llmFailures) {
  console.log(`\n⚠ LLM failed on ${llmFailures}/${dataset.length} texts (scored with regex+heuristics only). First error: ${firstLlmError}`);
}
