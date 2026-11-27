/**
 * Rule-based alerting.
 *
 * Alert conditions are data (alert_rule), like scoring rules, so thresholds are
 * tuned without a deploy. The evaluator runs on a scheduler and on demand after
 * each ingest, because an alert that arrives a polling-interval late is an alert
 * that arrives after the decision.
 *
 * Cooldown is enforced per rule so a sustained breach notifies once, not every
 * cycle — alert fatigue is how real alerts get ignored.
 */
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { config } from '../platform/config/config';
import { hasDatabase, one, query } from '../platform/db/pool';
import { NotifyService } from '../notify/notify.service';
import { ScoringService } from '../scoring/scoring.service';
import { DOMAINS } from '../scoring/summarizers';
import type { PortScore } from '../scoring/aggregate';

type Operator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq';

interface AlertRuleRow {
  id: string;
  name: string;
  system_id: string | null;
  subject: 'fact' | 'system_score' | 'overall_score' | 'flag_severity';
  subject_key: string | null;
  operator: Operator;
  threshold: string;
  severity: number;
  channels: string[];
  cooldown_sec: number;
  enabled: boolean;
}

function compare(observed: number, op: Operator, threshold: number): boolean {
  switch (op) {
    case 'gt': return observed > threshold;
    case 'gte': return observed >= threshold;
    case 'lt': return observed < threshold;
    case 'lte': return observed <= threshold;
    case 'eq': return observed === threshold;
  }
}

const OP_TEXT: Record<Operator, string> = { gt: 'above', gte: 'at or above', lt: 'below', lte: 'at or below', eq: 'equal to' };

@Injectable()
export class AlertsService implements OnModuleDestroy {
  private readonly log = new Logger('Alerts');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly scoring: ScoringService,
    private readonly notify: NotifyService,
  ) {}

  /** Default rules, seeded once so the system alerts on something out of the box. */
  async ensureSeeded(): Promise<void> {
    if (!hasDatabase()) return;
    const existing = await one<{ c: string }>('SELECT count(*)::text AS c FROM alert_rule');
    if (existing && parseInt(existing.c, 10) > 0) return;

    const defaults: Array<[string, string | null, AlertRuleRow['subject'], string | null, Operator, number, number, string[]]> = [
      ['Port health score below 60', null, 'overall_score', null, 'lt', 60, 2, ['webhook']],
      ['Any system scoring below 40', null, 'system_score', null, 'lt', 40, 3, ['webhook', 'email']],
      ['Severity-3 flag raised', null, 'flag_severity', null, 'gte', 3, 3, ['webhook', 'email']],
      ['High-severity HSE incident', 'hse', 'fact', 'highSeverity', 'gte', 1, 3, ['webhook', 'email']],
      ['Berths over occupancy limit', 'harbour', 'fact', 'overUtilised', 'gte', 3, 2, ['webhook']],
      ['Overdue maintenance work orders', 'asset', 'fact', 'overdueMaint', 'gte', 5, 2, ['webhook']],
    ];

    for (const [name, systemId, subject, key, operator, threshold, severity, channels] of defaults) {
      await query(
        `INSERT INTO alert_rule (name, system_id, subject, subject_key, operator, threshold, severity, channels, owner)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'system')`,
        [name, systemId, subject, key, operator, threshold, severity, channels],
      );
    }
    this.log.log(`Seeded ${defaults.length} default alert rules`);
  }

  async listRules() {
    if (!hasDatabase()) return [];
    return query('SELECT * FROM alert_rule ORDER BY severity DESC, name');
  }

  async listAlerts(state?: string, limit = 100) {
    if (!hasDatabase()) return [];
    const where = state ? 'WHERE state = $2' : '';
    return query(
      `SELECT * FROM alert ${where} ORDER BY created_at DESC LIMIT $1`,
      state ? [limit, state] : [limit],
    );
  }

  async acknowledge(id: string, actor: string) {
    if (!hasDatabase()) return null;
    const rows = await query(
      `UPDATE alert SET state='acknowledged', acknowledged_by=$2 WHERE id=$1 RETURNING id, state`,
      [id, actor],
    );
    return rows[0] ?? null;
  }

  /** Evaluates every enabled rule against the current score. Returns what fired. */
  async evaluate(score?: PortScore): Promise<number> {
    if (!hasDatabase()) return 0;
    const current = score ?? (await this.scoring.compute()).score;
    const rules = (await query<AlertRuleRow>('SELECT * FROM alert_rule WHERE enabled')) ?? [];
    let fired = 0;

    for (const rule of rules) {
      const threshold = parseFloat(rule.threshold);
      const hits = this.observationsFor(rule, current);

      for (const hit of hits) {
        if (!compare(hit.observed, rule.operator, threshold)) continue;
        if (await this.inCooldown(rule)) continue;

        const title = `${rule.name}${hit.systemLabel ? ` — ${hit.systemLabel}` : ''}`;
        const body =
          `${hit.description}\n\n` +
          `Observed ${hit.observed} (${OP_TEXT[rule.operator]} threshold ${threshold}).\n` +
          `Ruleset ${current.rulesetVersion}, evaluated ${current.computedAt}.\n` +
          `This is a rule-based alert computed from systems-of-record data.`;

        const inserted = await query<{ id: string }>(
          `INSERT INTO alert (alert_rule_id, system_id, severity, title, body, observed, threshold)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [rule.id, hit.systemId, rule.severity, title, body, hit.observed, threshold],
        );
        const alertId = inserted[0].id;
        fired += 1;

        await this.notify.dispatch(
          { alertId, title, body, severity: rule.severity, systemId: hit.systemId },
          rule.channels ?? ['webhook'],
        );
      }
    }

    if (fired) this.log.log(`${fired} alert(s) fired`);
    return fired;
  }

  private observationsFor(
    rule: AlertRuleRow,
    score: PortScore,
  ): Array<{ observed: number; systemId: string | null; systemLabel: string | null; description: string }> {
    const domainsInScope = rule.system_id ? DOMAINS.filter((d) => d.id === rule.system_id) : DOMAINS;

    switch (rule.subject) {
      case 'overall_score':
        return score.overall === null
          ? []
          : [{ observed: score.overall, systemId: null, systemLabel: null, description: 'Overall Port Health Score across all ingested systems.' }];

      case 'system_score':
        return domainsInScope.flatMap((d) => {
          const s = score.summaries[d.id];
          return s ? [{ observed: s.score, systemId: d.id, systemLabel: d.short, description: s.headline }] : [];
        });

      case 'fact':
        return domainsInScope.flatMap((d) => {
          const s = score.summaries[d.id];
          if (!s || !rule.subject_key) return [];
          const v = s.facts[rule.subject_key];
          return typeof v === 'number'
            ? [{ observed: v, systemId: d.id, systemLabel: d.short, description: `${rule.subject_key} = ${v}. ${s.headline}` }]
            : [];
        });

      case 'flag_severity':
        return domainsInScope.flatMap((d) => {
          const s = score.summaries[d.id];
          if (!s) return [];
          const worst = s.flags.filter((f) => f.type === 'risk').reduce((m, f) => Math.max(m, f.severity), 0);
          if (!worst) return [];
          const text = s.flags.find((f) => f.severity === worst)?.text ?? s.headline;
          return [{ observed: worst, systemId: d.id, systemLabel: d.short, description: text }];
        });
    }
  }

  private async inCooldown(rule: AlertRuleRow): Promise<boolean> {
    const recent = await one<{ id: string }>(
      `SELECT id FROM alert
        WHERE alert_rule_id = $1 AND created_at > now() - make_interval(secs => $2)
        LIMIT 1`,
      [rule.id, rule.cooldown_sec],
    );
    return recent !== null;
  }

  /** Background loop. ALERT_INTERVAL_SEC=0 disables it (used in CI). */
  start(): void {
    const seconds = config.alerts.intervalSec;
    if (seconds <= 0 || !hasDatabase()) return;
    this.timer = setInterval(() => {
      this.evaluate().catch((e) => this.log.warn(`Alert evaluation failed: ${e.message}`));
    }, seconds * 1000);
    this.log.log(`Alert scheduler running every ${seconds}s`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
