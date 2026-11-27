/**
 * Server-side Anthropic client.
 *
 * The key never reaches the browser — which also permanently removes the
 * artifact-sandbox / corporate-proxy failure mode the prototype suffered from.
 *
 * Division of labour, deliberately: this layer reasons and narrates. It is
 * never asked to compute a score, a deduction or a figure — those come from
 * src/scoring and are passed in as facts. AI output is persisted separately
 * from deterministic output so its accuracy can be measured over time.
 */
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { config } from '../platform/config/config';

export interface AiReply {
  text: string;
  model: string;
  raw: unknown;
}

@Injectable()
export class AiService {
  get enabled(): boolean {
    return config.ai.enabled;
  }

  async complete(system: string, user: string, maxTokens = config.ai.maxTokens): Promise<AiReply> {
    if (!this.enabled) {
      throw new ServiceUnavailableException(
        'AI features are disabled because ANTHROPIC_API_KEY is not configured. Rule-based scoring, ingestion and alerts are unaffected.',
      );
    }

    let res: Response;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': config.ai.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: config.ai.model,
          max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: user }],
        }),
      });
    } catch (e) {
      throw new ServiceUnavailableException(`Could not reach the Anthropic API: ${(e as Error).message}`);
    }

    const bodyText = await res.text();
    if (!res.ok) {
      // Surface the upstream body rather than a generic message: diagnosing a
      // 400 from "request failed" wastes far more time than it saves.
      throw new ServiceUnavailableException(`Anthropic API ${res.status}: ${bodyText.slice(0, 600)}`);
    }

    const body = JSON.parse(bodyText) as { content?: { type: string; text?: string }[]; model?: string };
    const text = (body.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('\n')
      .trim();

    return { text: text || '(the model returned no text)', model: body.model ?? config.ai.model, raw: body };
  }
}

/** Prompts kept together so their claims and guardrails can be reviewed in one place. */
export const PROMPTS = {
  chat: (contextJson: string) =>
    `You are an AI Chief of Staff to the CEO of a Port Authority, embedded in the Ports Performance Control Tower.
Answer using ONLY the systems-of-record snapshot below. Where a system shows "no data ingested", say so rather than guessing.
All scores and deductions in the snapshot were computed deterministically by the platform — quote them, never recompute or adjust them.
Be direct and specific, cite concrete figures, and keep answers to a few short paragraphs or a tight bullet list.

Snapshot (JSON):
${contextJson}`,

  scenario: (contextJson: string) =>
    `You are an AI Chief of Staff running a scenario-planning simulation inside the Ports Performance Control Tower.
Given a hypothetical scenario and the systems-of-record snapshot below, reason step by step across domains (marine, terminal, customs, finance, asset, HSE, customer, risk, weather) about likely knock-on effects.
Respond with these markdown headers (##): Immediate Impact, Cascading Effects Across Systems, Recommended Executive Response.
Ground every claim in the snapshot. State plainly when you are extrapolating beyond the data rather than reading it.
Impact magnitudes you give are reasoned estimates, not computed figures — label them as such.

Snapshot (JSON):
${contextJson}`,

  insight: (contextJson: string) =>
    `You are an AI analyst in the Ports Performance Control Tower. Using ONLY the snapshot below, identify cross-system patterns that the platform's own rule-based flags would NOT catch — correlations spanning two or more systems, and causes that one system owner could not see alone.
Return 2 to 4 findings. For each, use exactly this shape:

TITLE: <one line>
SYSTEMS: <comma-separated system names involved>
FINDING: <two or three sentences, citing figures from the snapshot>

Do not restate a single-system flag that is already in the snapshot — those are covered. Do not invent figures.

Snapshot (JSON):
${contextJson}`,
};
