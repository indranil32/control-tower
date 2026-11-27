/**
 * Cross-system aggregation: the Port Health Score and the ranked views that sit
 * on top of the per-domain summaries.
 *
 * Pure functions, no I/O — so the whole scoring path is testable without a
 * database and produces identical numbers in CI, the API and the UI.
 */

import { DOMAINS } from './summarizers';
import type { BreakdownLine, DomainId, DomainSummary, Flag, RuleSet, Sheets } from './types';

export interface RankedFlag extends Flag {
  domain: DomainId;
  domainShort: string;
}

export interface RankedDeduction extends BreakdownLine {
  domain: DomainId;
  domainShort: string;
}

export interface PortScore {
  /** Mean of the sub-scores for systems that have data; null when none do. */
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

export function scoreAll(
  dataBySystem: Partial<Record<DomainId, Sheets>>,
  rules: RuleSet,
  rulesetVersion: string,
  now: Date = new Date(),
): PortScore {
  const summaries: Partial<Record<DomainId, DomainSummary | null>> = {};

  for (const d of DOMAINS) {
    const sheets = dataBySystem[d.id];
    summaries[d.id] = sheets ? d.summarize(sheets, rules[d.id]) : null;
  }

  const scores = DOMAINS.map((d) => summaries[d.id]?.score).filter((s): s is number => typeof s === 'number');

  const allFlags: RankedFlag[] = [];
  const allDeductions: RankedDeduction[] = [];

  for (const d of DOMAINS) {
    const s = summaries[d.id];
    if (!s) continue;
    for (const f of s.flags) allFlags.push({ ...f, domain: d.id, domainShort: d.short });
    for (const b of s.breakdown) {
      if (b.deduction > 0) allDeductions.push({ ...b, domain: d.id, domainShort: d.short });
    }
  }

  return {
    overall: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    rulesetVersion,
    computedAt: now.toISOString(),
    systemsLoaded: scores.length,
    systemsTotal: DOMAINS.length,
    summaries,
    topRisks: allFlags.filter((f) => f.type === 'risk').sort((a, b) => b.severity - a.severity).slice(0, 5),
    topOpportunities: allFlags.filter((f) => f.type === 'opportunity').sort((a, b) => b.severity - a.severity).slice(0, 5),
    topDeductions: allDeductions.sort((a, b) => b.deduction - a.deduction).slice(0, 5),
  };
}

/**
 * The compact snapshot handed to the AI layer. Raw rows never leave the server
 * for a prompt: the model reasons over derived facts, scores and flags only.
 */
export function toAiContext(score: PortScore): Record<string, unknown> {
  const ctx: Record<string, unknown> = {
    portHealthScore: score.overall ?? 'insufficient data',
    rulesetVersion: score.rulesetVersion,
    systemsLoaded: `${score.systemsLoaded} of ${score.systemsTotal}`,
  };

  for (const d of DOMAINS) {
    const s = score.summaries[d.id];
    ctx[d.label] = s
      ? {
          status: 'data loaded',
          healthScore: s.score,
          headline: s.headline,
          metrics: s.metrics,
          scoreBreakdown: s.breakdown
            .filter((b) => b.deduction > 0)
            .map((b) => `-${b.deduction} ${b.label} (owner: ${b.owner})`),
          flags: s.flags.map((f) => `[${f.type} sev${f.severity}] ${f.text}`),
        }
      : { status: 'no data ingested for this system' };
  }

  return ctx;
}
