/**
 * Insights come from two engines and are never blended.
 *
 *   source='rule' — deterministic flags from the scoring engine. Reproducible.
 *   source='ai'   — cross-system patterns the rules do not encode. Stored with
 *                   model, prompt and raw response so accuracy can be measured
 *                   and a claim can be traced back.
 *
 * The UI labels them distinctly. An executive should always be able to tell
 * which half of a briefing is arithmetic and which half is inference.
 */
import { Injectable } from '@nestjs/common';
import { hasDatabase, query } from '../platform/db/pool';
import { AiService, PROMPTS } from '../ai/ai.service';
import { ScoringService } from '../scoring/scoring.service';

export interface AiInsight {
  title: string;
  systems: string;
  finding: string;
}

@Injectable()
export class InsightsService {
  constructor(
    private readonly ai: AiService,
    private readonly scoring: ScoringService,
  ) {}

  async listRuleInsights(limit = 100) {
    if (!hasDatabase()) return [];
    return query(
      `SELECT * FROM insight WHERE source = 'rule' ORDER BY severity DESC NULLS LAST, created_at DESC LIMIT $1`,
      [limit],
    );
  }

  async listAiInsights(limit = 50) {
    if (!hasDatabase()) return [];
    return query(
      `SELECT id, system_id, kind, title, body, ai_model, review_state, created_at
         FROM insight WHERE source = 'ai' ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
  }

  /** Generates AI insights against the current snapshot and records them. */
  async generateAiInsights(actor?: string): Promise<AiInsight[]> {
    const ctx = await this.scoring.aiContext();
    const json = JSON.stringify(ctx, null, 1);
    const prompt = PROMPTS.insight(json);
    const reply = await this.ai.complete(prompt, 'Identify the cross-system findings now.');
    const parsed = parseInsights(reply.text);

    if (hasDatabase()) {
      for (const p of parsed) {
        await query(
          `INSERT INTO insight (source, kind, title, body, ai_model, ai_prompt, ai_raw, review_state, reviewed_by)
           VALUES ('ai','narrative',$1,$2,$3,$4,$5,'pending',$6)`,
          [p.title, `${p.finding}\n\nSystems: ${p.systems}`, reply.model, prompt.slice(0, 4000), JSON.stringify(reply.raw), actor ?? null],
        );
      }
    }
    return parsed;
  }

  /** Human review is recorded beside the AI output, never over it. */
  async review(id: string, state: 'accepted' | 'rejected' | 'amended', reviewer: string, note?: string) {
    if (!hasDatabase()) return null;
    const rows = await query(
      `UPDATE insight SET review_state = $2, reviewed_by = $3, review_note = $4
        WHERE id = $1 AND source = 'ai' RETURNING id, review_state`,
      [id, state, reviewer, note ?? null],
    );
    return rows[0] ?? null;
  }
}

/** Parses the fixed TITLE/SYSTEMS/FINDING shape, tolerating prose around it. */
export function parseInsights(text: string): AiInsight[] {
  const out: AiInsight[] = [];
  const blocks = text.split(/\n(?=TITLE:)/i);

  for (const block of blocks) {
    const title = block.match(/TITLE:\s*(.+)/i)?.[1]?.trim();
    const systems = block.match(/SYSTEMS:\s*(.+)/i)?.[1]?.trim();
    const finding = block.match(/FINDING:\s*([\s\S]+?)(?=\n[A-Z]+:|$)/i)?.[1]?.trim();
    if (title && finding) out.push({ title, systems: systems ?? 'unspecified', finding });
  }
  return out;
}
