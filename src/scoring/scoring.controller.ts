import { Controller, Get, Post } from '@nestjs/common';
import { ScoringService } from './scoring.service';

@Controller('api/score')
export class ScoringController {
  constructor(private readonly scoring: ScoringService) {}

  /** Current score without recording a run. */
  @Get()
  async current() {
    const { score } = await this.scoring.compute();
    return score;
  }

  /** Forces a recompute and records it. */
  @Post('recompute')
  recompute() {
    return this.scoring.computeAndPersist();
  }

  @Get('history')
  history() {
    return this.scoring.history();
  }
}
