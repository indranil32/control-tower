/**
 * Penalty evaluation — the only place a score is produced.
 *
 *   deduction = min(cap, max(0, factValue - floor) * weight)
 *   score     = clamp(100 - SUM(deductions), 0, 100)
 *
 * Returns the line-by-line breakdown alongside the number, because a score
 * nobody can interrogate is a score nobody should act on.
 */

import { clampScore, num } from './readers';
import type { BreakdownLine, DomainRules, PenaltyRule, ThresholdRule } from './types';

/**
 * Reads a threshold, falling back to a supplied default. A half-edited or
 * older ruleset can therefore never produce an undefined comparison.
 */
export function thr(rules: DomainRules | undefined, id: string, fallback: number): number {
  const t: ThresholdRule | undefined = (rules?.thresholds ?? []).find((x) => x.id === id);
  if (!t || t.value === null || t.value === undefined || (t.value as unknown) === '') return fallback;
  return num(t.value);
}

export function applyPenalties(
  facts: Record<string, number>,
  penalties: PenaltyRule[] | undefined,
): { score: number; breakdown: BreakdownLine[] } {
  let total = 100;
  const breakdown: BreakdownLine[] = [];

  for (const p of penalties ?? []) {
    const factValue = num(facts[p.fact]);
    const floor = num(p.floor);
    const weight = num(p.weight);
    const hasCap = p.cap !== undefined && p.cap !== null && (p.cap as unknown) !== '';
    const cap = hasCap ? num(p.cap) : Infinity;

    let deduction = Math.max(0, factValue - floor) * weight;
    const capped = deduction > cap;
    if (capped) deduction = cap;
    deduction = Math.round(deduction * 10) / 10;

    breakdown.push({
      id: p.id,
      label: p.label,
      owner: p.owner,
      fact: p.fact,
      unit: p.unit,
      factValue,
      floor,
      weight,
      cap: hasCap ? cap : null,
      capped,
      deduction,
    });

    total -= deduction;
  }

  return { score: clampScore(total), breakdown };
}
