import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { InsightsService } from './insights.service';

@Controller('api/insights')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  /** Deterministic flags — reproducible from data plus rules. */
  @Get('rule')
  rule() {
    return this.insights.listRuleInsights();
  }

  /** AI-generated cross-system findings, kept separate by design. */
  @Get('ai')
  ai() {
    return this.insights.listAiInsights();
  }

  @Post('ai/generate')
  generate(@Body() body: { actor?: string }) {
    return this.insights.generateAiInsights(body.actor);
  }

  @Post('ai/:id/review')
  review(
    @Param('id') id: string,
    @Body() body: { state: 'accepted' | 'rejected' | 'amended'; reviewer?: string; note?: string },
  ) {
    return this.insights.review(id, body.state, body.reviewer ?? 'web', body.note);
  }
}
