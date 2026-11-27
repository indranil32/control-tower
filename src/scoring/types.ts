/**
 * Shared types for the scoring domain.
 *
 * The engine is deliberately the only place scores are produced. The AI layer
 * reasons over the output of this module; it never computes a figure itself.
 */

export type SheetRow = Record<string, string | number | null | undefined>;
export type Sheets = Record<string, SheetRow[]>;

export type PenaltyUnit = 'ratio' | 'count' | '%' | 'trucks' | 'score' | 'min' | 'days' | 'items';

/**
 * One deduction rule.
 *   deduction = min(cap, max(0, factValue - floor) * weight)
 * `label` and `owner` exist so a score can be explained line by line and each
 * line has somebody accountable for its weight.
 */
export interface PenaltyRule {
  id: string;
  fact: string;
  label: string;
  owner: string;
  weight: number;
  floor: number;
  cap: number | null;
  unit: PenaltyUnit;
}

/** Thresholds change what counts as a breach, so they move the facts themselves. */
export interface ThresholdRule {
  id: string;
  label: string;
  value: number;
  unit: PenaltyUnit;
}

export interface DomainRules {
  penalties: PenaltyRule[];
  thresholds: ThresholdRule[];
}

export type RuleSet = Record<DomainId, DomainRules>;

export interface BreakdownLine {
  id: string;
  label: string;
  owner: string;
  fact: string;
  unit: PenaltyUnit;
  factValue: number;
  floor: number;
  weight: number;
  cap: number | null;
  capped: boolean;
  deduction: number;
}

export type FlagType = 'risk' | 'opportunity';

export interface Flag {
  type: FlagType;
  /** 1 = informational, 2 = material, 3 = escalate. */
  severity: 1 | 2 | 3;
  text: string;
}

export interface Metric {
  label: string;
  value: string | number;
}

export interface DomainSummary {
  headline: string;
  score: number;
  breakdown: BreakdownLine[];
  facts: Record<string, number>;
  metrics: Metric[];
  flags: Flag[];
}

export type DomainId =
  | 'pcs'
  | 'harbour'
  | 'terminal'
  | 'customs'
  | 'finance'
  | 'asset'
  | 'hse'
  | 'customer'
  | 'risk'
  | 'weather';

export interface DomainDefinition {
  id: DomainId;
  label: string;
  short: string;
  sheetHint: string;
  summarize: (sheets: Sheets, rules: DomainRules) => DomainSummary | null;
}
