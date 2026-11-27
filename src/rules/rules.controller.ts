import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { ScoringService } from '../scoring/scoring.service';
import { RulesService } from './rules.service';
import type { RuleSet } from '../scoring/types';

@Controller('api/rules')
export class RulesController {
  constructor(
    private readonly rules: RulesService,
    private readonly scoring: ScoringService,
  ) {}

  @Get()
  active() {
    return this.rules.active();
  }

  @Get('versions')
  versions() {
    return this.rules.versions();
  }

  @Get('audit')
  audit() {
    return this.rules.auditTrail();
  }

  /** Saving a ruleset creates a new version and re-scores immediately. */
  @Put()
  async update(@Body() body: { rules: RuleSet; actor?: string; note?: string }) {
    const saved = await this.rules.update(body.rules, body.actor ?? 'web', body.note ?? 'Edited via Scoring Rules');
    const score = await this.scoring.computeAndPersist();
    return { ruleset: saved, portHealthScore: score.overall };
  }

  @Post('reset')
  async reset(@Body() body: { actor?: string }) {
    const saved = await this.rules.resetToDefaults(body.actor ?? 'web');
    const score = await this.scoring.computeAndPersist();
    return { ruleset: saved, portHealthScore: score.overall };
  }
}
