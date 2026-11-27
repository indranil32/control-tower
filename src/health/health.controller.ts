import { Controller, Get } from '@nestjs/common';
import { config, assertConfig } from '../platform/config/config';
import { hasDatabase, one } from '../platform/db/pool';

@Controller('api/health')
export class HealthController {
  /** Shape kept stable: the CI smoke test and Container Apps probe read status==='ok'. */
  @Get()
  async health() {
    let database = 'not configured';
    if (hasDatabase()) {
      try {
        await one('SELECT 1');
        database = 'ok';
      } catch (e) {
        database = `error: ${(e as Error).message}`;
      }
    }
    return {
      status: 'ok',
      service: 'ports-performance-control-tower',
      env: config.env,
      database,
      ai: config.ai.enabled ? `enabled (${config.ai.model})` : 'disabled',
      warnings: assertConfig(),
      at: new Date().toISOString(),
    };
  }
}
