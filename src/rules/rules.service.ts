/**
 * Ruleset persistence with versioning and an audit trail.
 *
 * Weights are editable by design, which makes "why did the score change?" an
 * operational question. Every edit is therefore recorded field by field with an
 * actor, and every score carries the version that produced it.
 */
import { Injectable } from '@nestjs/common';
import { hasDatabase, one, query, tx } from '../platform/db/pool';
import { DEFAULT_RULES, DEFAULT_RULESET_VERSION, cloneRules } from '../scoring/rules';
import type { DomainId, PenaltyRule, RuleSet } from '../scoring/types';

export interface ActiveRuleset {
  id: string | null;
  version: string;
  rules: RuleSet;
}

@Injectable()
export class RulesService {
  /** In-memory fallback so the app is usable with no database attached. */
  private memory: ActiveRuleset = { id: null, version: DEFAULT_RULESET_VERSION, rules: cloneRules(DEFAULT_RULES) };

  async ensureSeeded(): Promise<void> {
    if (!hasDatabase()) return;
    const existing = await one<{ id: string }>('SELECT id FROM ruleset WHERE is_active LIMIT 1');
    if (existing) return;
    await query(
      `INSERT INTO ruleset (version, rules, is_active, created_by, change_note)
       VALUES ($1,$2,TRUE,$3,$4)`,
      [DEFAULT_RULESET_VERSION, JSON.stringify(DEFAULT_RULES), 'system', 'Shipped defaults (hand-set, not cost-calibrated)'],
    );
  }

  async active(): Promise<ActiveRuleset> {
    if (!hasDatabase()) return this.memory;
    const row = await one<{ id: string; version: string; rules: RuleSet }>(
      'SELECT id, version, rules FROM ruleset WHERE is_active LIMIT 1',
    );
    if (!row) return this.memory;
    // Merge onto the defaults so a partial or older stored document can never
    // leave a system without penalties — a missing ruleset would score 100.
    const merged = cloneRules(DEFAULT_RULES);
    for (const key of Object.keys(merged) as DomainId[]) {
      const incoming = row.rules?.[key];
      if (incoming && Array.isArray(incoming.penalties)) merged[key] = incoming;
    }
    return { id: row.id, version: row.version, rules: merged };
  }

  /**
   * Writes a new active ruleset version and records what changed. The previous
   * version is retained, so a historical score stays reproducible.
   */
  async update(next: RuleSet, actor: string, note: string, version?: string): Promise<ActiveRuleset> {
    const current = await this.active();
    const diffs = diffRules(current.rules, next);
    const newVersion = version ?? bumpVersion(current.version);

    if (!hasDatabase()) {
      this.memory = { id: null, version: newVersion, rules: cloneRules(next) };
      return this.memory;
    }

    return tx(async (c) => {
      await c.query('UPDATE ruleset SET is_active = FALSE WHERE is_active');
      const inserted = await c.query<{ id: string }>(
        `INSERT INTO ruleset (version, rules, is_active, created_by, change_note)
         VALUES ($1,$2,TRUE,$3,$4) RETURNING id`,
        [newVersion, JSON.stringify(next), actor, note],
      );
      const id = inserted.rows[0].id;

      for (const d of diffs) {
        await c.query(
          `INSERT INTO ruleset_audit (ruleset_id, system_id, rule_id, field, old_value, new_value, actor, change_note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [id, d.systemId, d.ruleId, d.field, d.oldValue, d.newValue, actor, note],
        );
      }
      return { id, version: newVersion, rules: next };
    });
  }

  async resetToDefaults(actor: string): Promise<ActiveRuleset> {
    return this.update(cloneRules(DEFAULT_RULES), actor, 'Reset to shipped defaults', DEFAULT_RULESET_VERSION);
  }

  async auditTrail(limit = 100) {
    if (!hasDatabase()) return [];
    return query('SELECT * FROM ruleset_audit ORDER BY created_at DESC LIMIT $1', [limit]);
  }

  async versions(limit = 50) {
    if (!hasDatabase()) return [];
    return query(
      'SELECT id, version, is_active, created_by, change_note, created_at FROM ruleset ORDER BY created_at DESC LIMIT $1',
      [limit],
    );
  }
}

interface RuleDiff {
  systemId: string;
  ruleId: string;
  field: string;
  oldValue: string;
  newValue: string;
}

/** Field-level diff, so the audit row says exactly which number moved. */
export function diffRules(before: RuleSet, after: RuleSet): RuleDiff[] {
  const diffs: RuleDiff[] = [];

  for (const systemId of Object.keys(after) as DomainId[]) {
    const a = before[systemId];
    const b = after[systemId];
    if (!b) continue;

    for (const p of b.penalties ?? []) {
      const prev = (a?.penalties ?? []).find((x: PenaltyRule) => x.id === p.id);
      for (const field of ['weight', 'floor', 'cap'] as const) {
        const oldV = prev ? String(prev[field]) : '(new rule)';
        const newV = String(p[field]);
        if (oldV !== newV) diffs.push({ systemId, ruleId: p.id, field, oldValue: oldV, newValue: newV });
      }
    }

    for (const t of b.thresholds ?? []) {
      const prev = (a?.thresholds ?? []).find((x) => x.id === t.id);
      const oldV = prev ? String(prev.value) : '(new threshold)';
      const newV = String(t.value);
      if (oldV !== newV) diffs.push({ systemId, ruleId: t.id, field: 'value', oldValue: oldV, newValue: newV });
    }
  }

  return diffs;
}

function bumpVersion(current: string): string {
  const m = current.match(/^(\d{4})\.(\d{2})\.(\d+)$/);
  const now = new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  if (m && m[1] === yyyy && m[2] === mm) return `${yyyy}.${mm}.${parseInt(m[3], 10) + 1}`;
  return `${yyyy}.${mm}.1`;
}
