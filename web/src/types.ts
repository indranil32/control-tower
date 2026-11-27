export type DomainId =
  | 'pcs' | 'harbour' | 'terminal' | 'customs' | 'finance'
  | 'asset' | 'hse' | 'customer' | 'risk' | 'weather';

export interface BreakdownLine {
  id: string; label: string; owner: string; fact: string; unit: string;
  factValue: number; floor: number; weight: number; cap: number | null;
  capped: boolean; deduction: number;
}
export interface Flag { type: 'risk' | 'opportunity'; severity: 1 | 2 | 3; text: string }
export interface Metric { label: string; value: string | number }

export interface DomainSummary {
  headline: string; score: number; breakdown: BreakdownLine[];
  facts: Record<string, number>; metrics: Metric[]; flags: Flag[];
}
export interface RankedFlag extends Flag { domain: DomainId; domainShort: string }
export interface RankedDeduction extends BreakdownLine { domain: DomainId; domainShort: string }

export interface PortScore {
  overall: number | null;
  rulesetVersion: string;
  computedAt: string;
  systemsLoaded: number;
  systemsTotal: number;
  summaries: Partial<Record<DomainId, DomainSummary | null>>;
  topRisks: RankedFlag[];
  topOpportunities: RankedFlag[];
  topDeductions: RankedDeduction[];
}

export interface FieldDef {
  name: string; type: string; required?: boolean;
  values?: string[]; unit?: string; help?: string;
}
export interface SheetDef { name: string; hints: string[]; fields: FieldDef[] }
export interface SystemDef {
  id: DomainId; label: string; short: string; sourceSystem: string; sheets: SheetDef[];
}

export interface PenaltyRule {
  id: string; fact: string; label: string; owner: string;
  weight: number; floor: number; cap: number | null; unit: string;
}
export interface ThresholdRule { id: string; label: string; value: number; unit: string }
export interface DomainRules { penalties: PenaltyRule[]; thresholds: ThresholdRule[] }
export type RuleSet = Record<DomainId, DomainRules>;
export interface ActiveRuleset { id: string | null; version: string; rules: RuleSet }

export interface ValidationIssue {
  row: number; field?: string; message: string; severity: 'error' | 'warning';
}
export interface IngestOutcome {
  batchId: string | null; systemId: string; sheetName: string; source: string;
  accepted: number; rejected: number; issues: ValidationIssue[]; persisted: boolean;
}

export interface Alert {
  id: string; system_id: string | null; severity: number; title: string;
  body: string | null; observed: string | null; threshold: string | null;
  state: string; created_at: string;
}
export interface AiInsightRow {
  id: string; system_id: string | null; title: string | null; body: string;
  ai_model: string | null; review_state: string | null; created_at: string;
}
