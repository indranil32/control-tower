import { BadRequestException, Body, Controller, Get, Post } from '@nestjs/common';
import { hasDatabase, query } from '../platform/db/pool';
import { ScoringService } from '../scoring/scoring.service';
import { AiService, PROMPTS } from './ai.service';

@Controller('api/ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly scoring: ScoringService,
  ) {}

  @Get('status')
  status() {
    return { enabled: this.ai.enabled };
  }

  /** Ask the Chief of Staff. History is sent by the client and persisted here. */
  @Post('chat')
  async chat(@Body() body: { message: string; history?: { role: 'user' | 'assistant'; content: string }[]; actor?: string }) {
    if (!body.message?.trim()) throw new BadRequestException('message is required');

    const ctx = await this.scoring.aiContext();
    const system = PROMPTS.chat(JSON.stringify(ctx));
    const transcript = [...(body.history ?? []), { role: 'user' as const, content: body.message }]
      .map((m) => `${m.role === 'user' ? 'CEO' : 'Chief of Staff'}: ${m.content}`)
      .join('\n\n');

    const reply = await this.ai.complete(system, `${transcript}\n\nRespond as the Chief of Staff to the latest CEO message.`);
    await this.persist('chat', body.actor, body.message, reply.text, reply.model);
    return { reply: reply.text, model: reply.model };
  }

  /** Scenario Planner. */
  @Post('scenario')
  async scenario(@Body() body: { scenario: string; actor?: string }) {
    if (!body.scenario?.trim()) throw new BadRequestException('scenario is required');

    const ctx = await this.scoring.aiContext();
    const system = PROMPTS.scenario(JSON.stringify(ctx));
    const reply = await this.ai.complete(system, `Executive what-if scenario: "${body.scenario}"\n\nSimulate the impact.`);
    await this.persist('scenario', body.actor, body.scenario, reply.text, reply.model);
    return { reply: reply.text, model: reply.model };
  }

  private async persist(kind: 'chat' | 'scenario', actor: string | undefined, userText: string, replyText: string, model: string) {
    if (!hasDatabase()) return;
    try {
      const conv = await query<{ id: string }>(
        'INSERT INTO ai_conversation (kind, actor) VALUES ($1,$2) RETURNING id',
        [kind, actor ?? null],
      );
      const id = conv[0].id;
      await query('INSERT INTO ai_message (conversation_id, role, content) VALUES ($1,$2,$3)', [id, 'user', userText]);
      await query('INSERT INTO ai_message (conversation_id, role, content, model) VALUES ($1,$2,$3,$4)', [id, 'assistant', replyText, model]);
    } catch {
      // Transcript persistence is best-effort; never fail the user's request for it.
    }
  }
}
