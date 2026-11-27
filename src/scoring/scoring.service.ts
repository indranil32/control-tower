/** Computes a score run from live data and the active ruleset, and persists it. */
import { Injectable } from '@nestjs/common';
import { hasDatabase, query, tx } from '../platform/db/pool';
import { RulesService } from '../rules/rules.service';
import { SystemsService } from '../systems/systems.service';
import { scoreAll, toAiContext, type PortScore } from './aggregate';
import { DOMAINS } from './summarizers';

@Injectable()
export class ScoringService {
  constructor(
    private readonly systems: SystemsService,
    private readonly rules: RulesService,
  ) {}

  /** Scores without writing. Used by read-only views and the AI layer. */
  async compute(): Promise<{ score: PortScore; rulesetId: string | null }> {
    const [data, ruleset] = await Promise.all([this.systems.allSystemData(), this.rules.active()]);
    return { score: scoreAll(data, ruleset.rules, ruleset.version), rulesetId: ruleset.id };
  }

  /** Scores and records the run, so the number stays reproducible later. */
  async computeAndPersist(): Promise<PortScore> {
    const { score, rulesetId } = await this.compute();
    if (!hasDatabase()) return score;

    await tx(async (c) => {
      const run = await c.query<{ id: string }>(
        `INSERT INTO score_run (ruleset_id, ruleset_version, overall_score, systems_loaded, payload)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [rulesetId, score.rulesetVersion, score.overall, score.systemsLoaded, JSON.stringify(score)],
      );
      const runId = run.rows[0].id;

      for (const d of DOMAINS) {
        const s = score.summaries[d.id];
        if (!s) continue;
        await c.query(
          `INSERT INTO score_system (score_run_id, system_id, score, headline, facts, breakdown)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [runId, d.id, s.score, s.headline, JSON.stringify(s.facts), JSON.stringify(s.breakdown)],
        );
      }

      // Rule-derived flags are persisted as insights with source='rule' and
      // carry no AI provenance — they are reproducible from data plus rules.
      for (const d of DOMAINS) {
        const s = score.summaries[d.id];
        if (!s) continue;
        for (const f of s.flags) {
          await c.query(
            `INSERT INTO insight (score_run_id, system_id, source, kind, severity, body)
             VALUES ($1,$2,'rule',$3,$4,$5)`,
            [runId, d.id, f.type, f.severity, f.text],
          );
        }
      }
    });

    return score;
  }

  async aiContext(): Promise<Record<string, unknown>> {
    const { score } = await this.compute();
    return toAiContext(score);
  }

  async history(limit = 60) {
    if (!hasDatabase()) return [];
    return query(
      `SELECT id, ruleset_version, overall_score, systems_loaded, created_at
         FROM score_run ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
  }
}
