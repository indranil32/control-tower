import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { AiController } from './ai/ai.controller';
import { AiService } from './ai/ai.service';
import { AlertsController } from './alerts/alerts.controller';
import { AlertsService } from './alerts/alerts.service';
import { HealthController } from './health/health.controller';
import { IngestController } from './ingest/ingest.controller';
import { IngestService } from './ingest/ingest.service';
import { InsightsController } from './insights/insights.controller';
import { InsightsService } from './insights/insights.service';
import { NotifyService } from './notify/notify.service';
import { RegistryController } from './registry/registry.controller';
import { RulesController } from './rules/rules.controller';
import { RulesService } from './rules/rules.service';
import { ScoringController } from './scoring/scoring.controller';
import { ScoringService } from './scoring/scoring.service';
import { SystemsController } from './systems/systems.controller';
import { SystemsService } from './systems/systems.service';

// The built SPA is served by the API in the container, so there is one origin
// and no CORS surface. Absent in dev, where Vite serves it on its own port.
const webDist = join(__dirname, '..', 'web', 'dist');
const staticModules = existsSync(webDist)
  ? [ServeStaticModule.forRoot({ rootPath: webDist, exclude: ['/api/{*splat}'] })]
  : [];

@Module({
  imports: [...staticModules],
  controllers: [
    HealthController,
    RegistryController,
    SystemsController,
    IngestController,
    ScoringController,
    RulesController,
    InsightsController,
    AlertsController,
    AiController,
  ],
  providers: [
    SystemsService,
    IngestService,
    ScoringService,
    RulesService,
    InsightsService,
    AlertsService,
    NotifyService,
    AiService,
  ],
})
export class AppModule {}
