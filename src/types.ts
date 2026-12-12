export type EntityType =
  | "ЕМБГ"
  | "ЕДБ"
  | "IBAN"
  | "КАРТИЧКА"
  | "ТЕЛЕФОН"
  | "ЕМАИЛ"
  | "РЕГИСТАРСКА"
  | "ИМЕ"
  | "АДРЕСА"
  | "ОРГАНИЗАЦИЈА";

export interface Span {
  type: EntityType;
  start: number; // inclusive
  end: number; // exclusive
  text: string;
  source: "regex" | "gliner" | "llm" | "heuristic";
}

export interface MaskResult {
  masked: string;
  /** placeholder -> original value, e.g. "[ИМЕ_1]" -> "Марија Петровска" */
  map: Record<string, string>;
  spans: Span[];
}
