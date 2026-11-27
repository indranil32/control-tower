import {
  BadRequestException, Body, Controller, Headers, Param, Post,
  UnauthorizedException, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { config } from '../platform/config/config';
import { AlertsService } from '../alerts/alerts.service';
import { ScoringService } from '../scoring/scoring.service';
import { IngestService } from './ingest.service';

/**
 * Three channels, one service. Each re-scores immediately after a successful
 * write and re-evaluates alerts, so the dashboard and alerting reflect the new
 * data without waiting for the next scheduler tick.
 */
@Controller('api/ingest')
export class IngestController {
  constructor(
    private readonly ingest: IngestService,
    private readonly scoring: ScoringService,
    private readonly alerts: AlertsService,
  ) {}

  private async refresh() {
    const score = await this.scoring.computeAndPersist();
    await this.alerts.evaluate(score).catch(() => undefined);
    return score;
  }

  /** Channel 1: a single row from the web data-entry form. */
  @Post('form/:systemId/:sheetName')
  async form(
    @Param('systemId') systemId: string,
    @Param('sheetName') sheetName: string,
    @Body() body: { row?: Record<string, unknown>; rows?: Record<string, unknown>[]; actor?: string; replace?: boolean },
  ) {
    const rows = body.rows ?? (body.row ? [body.row] : []);
    if (!rows.length) throw new BadRequestException('Provide "row" or "rows"');

    const outcome = await this.ingest.ingest({
      systemId,
      sheetName: decodeURIComponent(sheetName),
      rows,
      source: 'form',
      actor: body.actor ?? 'web-form',
      // A form submission appends by default — it is one more record, not a
      // replacement for the whole sheet.
      replace: body.replace ?? false,
    });
    const score = await this.refresh();
    return { ...outcome, portHealthScore: score.overall };
  }

  /** Channel 2: CSV or XLSX upload. */
  @Post('upload/:systemId')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  async upload(
    @Param('systemId') systemId: string,
    @UploadedFile() file: { originalname: string; buffer: Buffer } | undefined,
    @Body() body: { actor?: string; sheetName?: string },
  ) {
    if (!file) throw new BadRequestException('No file uploaded under field "file"');
    const outcomes = await this.ingest.ingestFile(
      systemId, file.buffer, file.originalname, body.actor ?? 'upload', body.sheetName,
    );
    const score = await this.refresh();
    return { outcomes, portHealthScore: score.overall };
  }

  /** Channel 3: inbound API for source systems. Key-authenticated. */
  @Post('api/:systemId/:sheetName')
  async api(
    @Param('systemId') systemId: string,
    @Param('sheetName') sheetName: string,
    @Headers('x-ingest-key') key: string,
    @Body() body: { rows?: Record<string, unknown>[]; replace?: boolean; actor?: string },
  ) {
    const allowed = config.ingest.apiKeys;
    if (!allowed.length) {
      throw new UnauthorizedException('Inbound API ingestion is disabled: INGEST_API_KEYS is not configured');
    }
    if (!key || !allowed.includes(key)) throw new UnauthorizedException('Invalid or missing X-Ingest-Key');
    if (!body.rows?.length) throw new BadRequestException('Provide a non-empty "rows" array');

    const outcome = await this.ingest.ingest({
      systemId,
      sheetName: decodeURIComponent(sheetName),
      rows: body.rows,
      source: 'api',
      actor: body.actor ?? 'api-client',
      replace: body.replace ?? true,
    });
    const score = await this.refresh();
    return { ...outcome, portHealthScore: score.overall };
  }
}
