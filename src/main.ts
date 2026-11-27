/**
 * Bootstrap.
 *
 * Schema and seed run in the BACKGROUND so the port opens immediately. Over a
 * slow database link the first migration can outlast the platform's startup
 * probe, and Container Apps would restart the container in a loop.
 */
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AlertsService } from './alerts/alerts.service';
import { RulesService } from './rules/rules.service';
import { SystemsService } from './systems/systems.service';
import { ScoringService } from './scoring/scoring.service';
import { assertConfig, config } from './platform/config/config';
import { closePool, hasDatabase } from './platform/db/pool';
import { migrate } from './platform/db/migrate';

const log = new Logger('Bootstrap');

async function initData(app: Awaited<ReturnType<typeof NestFactory.create>>): Promise<void> {
  if (!hasDatabase()) {
    log.warn('No DATABASE_URL — running without persistence. Scoring works; nothing is stored.');
    return;
  }

  for (let attempt = 1; attempt <= 40; attempt += 1) {
    try {
      log.log(await migrate());
      await app.get(SystemsService).syncRegistry();
      await app.get(RulesService).ensureSeeded();
      await app.get(AlertsService).ensureSeeded();
      app.get(AlertsService).start();
      // One score on boot so the dashboard is populated before first use.
      await app.get(ScoringService).computeAndPersist();
      log.log('Initial data ready');
      return;
    } catch (e) {
      log.warn(`Database not ready (${(e as Error).message}); retry ${attempt}/40`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  log.error('Gave up initialising the database after 40 attempts');
}

async function bootstrap(): Promise<void> {
  process.env.TZ = config.tz;

  const app = await NestFactory.create(AppModule, { bodyParser: true });
  // No global ValidationPipe: request shapes are validated against the field
  // registry (src/ingest/validate.ts), which is also what the CSV and API
  // channels use. One validator, not two.
  app.enableShutdownHooks();

  for (const w of assertConfig()) log.warn(w);

  void initData(app);

  await app.listen(config.port, '0.0.0.0');
  log.log(`Ports Performance Control Tower listening on :${config.port}`);
}

bootstrap().catch(async (e) => {
  log.error(`Failed to start: ${e.message}`);
  await closePool().catch(() => undefined);
  process.exit(1);
});
