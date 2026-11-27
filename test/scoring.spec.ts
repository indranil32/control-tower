/**
 * Golden-file tests for the scoring engine.
 *
 * A typo in a fact id silently yields undefined -> 0 -> the penalty vanishes ->
 * the score rises and nobody notices. These tests exist to make that loud:
 * fixed data in, exact scores and flags out, asserted in CI.
 *
 * Dates matter. Two domains derive facts from "now" (overdue maintenance,
 * expiring permits), so the fixture is evaluated against a frozen clock —
 * otherwise these expectations would rot and start failing on their own.
 */

import fixture from './fixtures/systems-of-record.json';
import { scoreAll, toAiContext } from '../src/scoring/aggregate';
import { isPastDate, isWithinDays } from '../src/scoring/readers';
import { applyPenalties, thr } from '../src/scoring/engine';
import { DEFAULT_RULES, DEFAULT_RULESET_VERSION, cloneRules } from '../src/scoring/rules';
import { DOMAINS } from '../src/scoring/summarizers';
import type { DomainId, Sheets } from '../src/scoring/types';

const DATA = fixture as unknown as Partial<Record<DomainId, Sheets>>;

/** Frozen so date-derived facts stay stable. The fixture's dates sit around Jul–Sep 2026. */
const NOW = new Date('2026-09-28T08:00:00Z');

function summarize(id: DomainId, rules = DEFAULT_RULES[id]) {
  const domain = DOMAINS.find((d) => d.id === id)!;
  return domain.summarize(DATA[id]!, rules);
}

describe('engine: applyPenalties', () => {
  it('starts at 100 and deducts nothing when no rules are configured', () => {
    expect(applyPenalties({}, []).score).toBe(100);
  });

  it('applies weight above the floor only', () => {
    const rules = [{ id: 'r', fact: 'f', label: 'R', owner: 'O', weight: 2, floor: 10, cap: null, unit: 'count' as const }];
    expect(applyPenalties({ f: 10 }, rules).score).toBe(100); // at the floor
    expect(applyPenalties({ f: 15 }, rules).score).toBe(90); // 5 over x 2
  });

  it('enforces the cap and marks the line as capped', () => {
    const rules = [{ id: 'r', fact: 'f', label: 'R', owner: 'O', weight: 1000, floor: 0, cap: 30, unit: 'count' as const }];
    const { score, breakdown } = applyPenalties({ f: 4 }, rules);
    expect(breakdown[0].deduction).toBe(30);
    expect(breakdown[0].capped).toBe(true);
    expect(score).toBe(70);
  });

  it('clamps to zero rather than going negative', () => {
    const rules = [{ id: 'r', fact: 'f', label: 'R', owner: 'O', weight: 500, floor: 0, cap: null, unit: 'count' as const }];
    expect(applyPenalties({ f: 10 }, rules).score).toBe(0);
  });

  it('treats a blank weight mid-edit as zero instead of NaN', () => {
    const rules = [{ id: 'r', fact: 'f', label: 'R', owner: 'O', weight: '' as unknown as number, floor: 0, cap: null, unit: 'count' as const }];
    expect(applyPenalties({ f: 5 }, rules).score).toBe(100);
  });

  it('falls back to the supplied default for a missing threshold', () => {
    expect(thr({ penalties: [], thresholds: [] }, 'nope', 42)).toBe(42);
    expect(thr(undefined, 'nope', 7)).toBe(7);
  });
});

describe('readers: date windows', () => {
  const now = new Date('2026-09-28T08:00:00Z');

  it('isPastDate is true only for elapsed dates', () => {
    expect(isPastDate('2026-08-04', now)).toBe(true);
    expect(isPastDate('2026-10-04', now)).toBe(false);
    expect(isPastDate('', now)).toBe(false);
    expect(isPastDate('not a date', now)).toBe(false);
  });

  it('isWithinDays covers the forward window only', () => {
    expect(isWithinDays('2026-10-02', 7, now)).toBe(true);   // 4 days ahead
    expect(isWithinDays('2026-10-20', 7, now)).toBe(false);  // beyond the window
    expect(isWithinDays('2026-08-04', 7, now)).toBe(false);  // already expired
  });
});

describe('summarizers: no data', () => {
  it('returns null rather than a zero score when a system has no sheets', () => {
    for (const d of DOMAINS) {
      expect(d.summarize({}, DEFAULT_RULES[d.id])).toBeNull();
    }
  });
});

describe('summarizers: golden values against the fixture', () => {
  it('PCS scores 36 from a breakdown that sums correctly', () => {
    const s = summarize('pcs')!;
    expect(s.facts.vesselCount).toBe(12);
    expect(s.facts.delayed).toBe(7);
    expect(s.facts.avgDelay).toBe(88);
    expect(s.facts.maxDelay).toBe(230);
    expect(s.facts.missingDocs).toBe(4);
    expect(s.facts.inspectionReq).toBe(4);

    const byId = Object.fromEntries(s.breakdown.map((b) => [b.id, b.deduction]));
    expect(byId.delayRatio).toBeCloseTo(32.1, 1);
    expect(byId.missingDocs).toBe(24);
    expect(byId.inspectionReq).toBe(8);
    expect(s.score).toBe(36);

    // Severity escalates on the worst vessel, not the average — 230 > 180.
    expect(s.flags.find((f) => f.text.includes('vessel calls delayed'))!.severity).toBe(3);
  });

  it('Harbour counts only berths above the configured limit', () => {
    const s = summarize('harbour')!;
    expect(s.facts.berthCount).toBe(8);
    expect(s.facts.overUtilised).toBe(2); // 96% and 94% exceed 90%
    expect(s.facts.anchorageCount).toBe(3);
  });

  it('Terminal derives averages across all crane and gate rows', () => {
    const s = summarize('terminal')!;
    expect(s.facts.craneCount).toBe(6);
    expect(s.facts.yardOcc).toBeCloseTo(88, 0);
    expect(s.score).toBeGreaterThan(0);
  });

  it('Customs separates high-risk declarations from the backlog', () => {
    const s = summarize('customs')!;
    expect(s.facts.declarations).toBe(12);
    expect(s.facts.highRisk).toBe(3);
    expect(s.facts.delayedInsp).toBe(2);
  });

  it('Finance sums revenue across all six categories', () => {
    const s = summarize('finance')!;
    expect(s.facts.totalRevenue).toBe(4_770_000);
    expect(s.facts.highRiskRecv).toBe(2);
    expect(s.facts.negativeVariance).toBe(2);
  });

  it('Asset health floor is read from the ruleset, not hardcoded', () => {
    const base = summarize('asset')!;
    expect(base.facts.lowHealth).toBe(3); // below 50

    const raised = cloneRules(DEFAULT_RULES.asset);
    raised.thresholds.find((t) => t.id === 'healthFloor')!.value = 80;
    const after = summarize('asset', raised)!;

    expect(after.facts.lowHealth).toBeGreaterThan(base.facts.lowHealth);
    expect(after.score).toBeLessThan(base.score);
    // The threshold also reaches the metric label — proof it moved the facts.
    expect(after.metrics[1].label).toContain('80');
  });

  it('HSE escalates high severity to 3', () => {
    const s = summarize('hse')!;
    expect(s.facts.highSeverity).toBe(1);
    expect(s.flags.some((f) => f.severity === 3)).toBe(true);
  });

  it('HSE separates expired permits from those expiring soon', () => {
    // Every fixture permit expires before the frozen clock, so all are expired
    // and none are "expiring". Counting an August expiry as "expiring within 7
    // days" was the original defect this guards.
    const s = summarize('hse')!;
    expect(s.facts.expiredPermits).toBe(3);
    expect(s.facts.expiringPermits).toBe(0);

    const expiredFlag = s.flags.find((f) => f.text.includes('EXPIRED'));
    expect(expiredFlag).toBeDefined();
    expect(expiredFlag!.severity).toBe(3); // a live compliance breach, not a reminder
    expect(s.flags.some((f) => f.text.includes('expiring within'))).toBe(false);
  });

  it('Customer applies the SLA floor from the ruleset', () => {
    const s = summarize('customer')!;
    expect(s.facts.servicesTracked).toBe(5);
    expect(s.facts.breaching).toBe(2); // 84% and 82% fall below 90%
  });

  it('Risk treats both high and critical as critical', () => {
    const s = summarize('risk')!;
    expect(s.facts.riskCount).toBe(6);
    expect(s.facts.criticalRisks).toBe(3);
    expect(s.facts.notReady).toBe(2);
  });

  it('Weather counts any truthy external event column', () => {
    const s = summarize('weather')!;
    expect(s.facts.activeEvents).toBe(1);
  });
});

describe('aggregate: scoreAll', () => {
  it('averages only the systems that have data', () => {
    const partial = scoreAll({ pcs: DATA.pcs }, DEFAULT_RULES, DEFAULT_RULESET_VERSION, NOW);
    expect(partial.systemsLoaded).toBe(1);
    expect(partial.systemsTotal).toBe(10);
    expect(partial.overall).toBe(36);
  });

  it('returns a null overall when nothing is ingested', () => {
    const empty = scoreAll({}, DEFAULT_RULES, DEFAULT_RULESET_VERSION, NOW);
    expect(empty.overall).toBeNull();
    expect(empty.systemsLoaded).toBe(0);
  });

  it('ranks risks, opportunities and deductions', () => {
    const full = scoreAll(DATA, DEFAULT_RULES, DEFAULT_RULESET_VERSION, NOW);
    expect(full.systemsLoaded).toBe(10);
    expect(full.overall).toBeGreaterThan(0);
    expect(full.overall).toBeLessThan(100);

    expect(full.topRisks.length).toBeGreaterThan(0);
    expect(full.topRisks[0].severity).toBeGreaterThanOrEqual(full.topRisks[full.topRisks.length - 1].severity);

    expect(full.topDeductions[0].deduction).toBeGreaterThanOrEqual(full.topDeductions[1].deduction);
    expect(full.topDeductions[0].owner).toBeTruthy(); // every deduction is accountable
    expect(full.rulesetVersion).toBe(DEFAULT_RULESET_VERSION);
  });

  it('moves every score when a weight changes', () => {
    const before = scoreAll(DATA, DEFAULT_RULES, DEFAULT_RULESET_VERSION, NOW).overall!;
    const edited = cloneRules(DEFAULT_RULES);
    edited.pcs.penalties.find((p) => p.id === 'delayRatio')!.weight = 0;
    const after = scoreAll(DATA, edited, 'test', NOW).overall!;
    expect(after).toBeGreaterThan(before);
  });
});

describe('aggregate: toAiContext', () => {
  const ctx = toAiContext(scoreAll(DATA, DEFAULT_RULES, DEFAULT_RULESET_VERSION, NOW));

  it('exposes derived facts, not raw sheet rows', () => {
    const serialised = JSON.stringify(ctx);
    expect(serialised).toContain('Port Community System');
    expect(serialised).toContain('healthScore');

    // Named entities inside a composed flag sentence are intended — the CEO
    // needs to know *which* vessels. What must not leak is raw row structure:
    // source columns the summarizers never chose to surface.
    for (const rawColumn of ['IMO Number', 'Voyage Number', 'Pilot Assigned', 'Root Cause', 'Mitigation']) {
      expect(serialised).not.toContain(rawColumn);
    }
  });

  it('labels systems with no data instead of implying a zero', () => {
    const partial = toAiContext(scoreAll({ pcs: DATA.pcs }, DEFAULT_RULES, DEFAULT_RULESET_VERSION, NOW));
    expect(JSON.stringify(partial['Enterprise Risk'])).toContain('no data ingested');
  });

  it('carries the ruleset version so a score can be traced to its rules', () => {
    expect(ctx.rulesetVersion).toBe(DEFAULT_RULESET_VERSION);
  });
});
