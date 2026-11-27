/**
 * The single write path for all three ingestion channels.
 *
 *   form   -> one row submitted from the web UI
 *   upload -> CSV or XLSX parsed server-side
 *   api    -> JSON rows POSTed by a source system
 *
 * Each converges here: validate against the field registry, persist as a batch,
 * then flip the active pointer so scoring picks it up atomically. Provenance
 * (source, actor, file name) is recorded on every batch.
 */
import { BadRequestException, Injectable } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { getSheet, getSystem } from '../registry/registry';
import { hasDatabase, tx } from '../platform/db/pool';
import { validateRows, type IngestSource, type ValidationIssue } from './validate';
import type { SheetRow } from '../scoring/types';

export interface IngestOutcome {
  batchId: string | null;
  systemId: string;
  sheetName: string;
  source: IngestSource;
  accepted: number;
  rejected: number;
  issues: ValidationIssue[];
  persisted: boolean;
}

export interface IngestRequest {
  systemId: string;
  sheetName: string;
  rows: Record<string, unknown>[];
  source: IngestSource;
  actor?: string;
  fileName?: string;
  /** True replaces the live rows for this sheet; false appends to them. */
  replace?: boolean;
}

@Injectable()
export class IngestService {
  async ingest(req: IngestRequest): Promise<IngestOutcome> {
    const system = getSystem(req.systemId);
    if (!system) throw new BadRequestException(`Unknown system "${req.systemId}"`);

    const sheet = getSheet(req.systemId, req.sheetName);
    if (!sheet) {
      throw new BadRequestException(
        `Unknown sheet "${req.sheetName}" for ${system.label}. Expected one of: ${system.sheets.map((s) => s.name).join(', ')}`,
      );
    }
    if (!Array.isArray(req.rows)) throw new BadRequestException('rows must be an array');

    const { rows, issues, accepted, rejected } = validateRows(sheet, req.rows);

    if (!hasDatabase()) {
      return { batchId: null, systemId: system.id, sheetName: sheet.name, source: req.source, accepted, rejected, issues, persisted: false };
    }

    const replace = req.replace !== false;

    const batchId = await tx(async (c) => {
      const inserted = await c.query<{ id: string }>(
        `INSERT INTO ingest_batch
           (system_id, sheet_name, source, actor, file_name, row_count, accepted, rejected, issues, replaces_prior)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [system.id, sheet.name, req.source, req.actor ?? null, req.fileName ?? null,
         req.rows.length, accepted, rejected, JSON.stringify(issues), replace],
      );
      const id = inserted.rows[0].id;

      // Appending carries the current live rows into the new batch, so the
      // active pointer always addresses one complete set.
      let startIndex = 0;
      let carried: SheetRow[] = [];
      if (!replace) {
        const prior = await c.query<{ data: SheetRow }>(
          `SELECT r.data FROM active_batch a
             JOIN sor_row r ON r.batch_id = a.batch_id
            WHERE a.system_id = $1 AND a.sheet_name = $2
            ORDER BY r.row_index`,
          [system.id, sheet.name],
        );
        carried = prior.rows.map((r) => r.data);
        startIndex = carried.length;
      }

      for (const [i, data] of carried.entries()) {
        await c.query(
          'INSERT INTO sor_row (batch_id, system_id, sheet_name, row_index, data) VALUES ($1,$2,$3,$4,$5)',
          [id, system.id, sheet.name, i, JSON.stringify(data)],
        );
      }
      for (const [i, data] of rows.entries()) {
        await c.query(
          'INSERT INTO sor_row (batch_id, system_id, sheet_name, row_index, data) VALUES ($1,$2,$3,$4,$5)',
          [id, system.id, sheet.name, startIndex + i, JSON.stringify(data)],
        );
      }

      await c.query(
        `INSERT INTO active_batch (system_id, sheet_name, batch_id, updated_at)
         VALUES ($1,$2,$3,now())
         ON CONFLICT (system_id, sheet_name) DO UPDATE SET batch_id = $3, updated_at = now()`,
        [system.id, sheet.name, id],
      );

      return id;
    });

    return { batchId, systemId: system.id, sheetName: sheet.name, source: req.source, accepted, rejected, issues, persisted: true };
  }

  /**
   * Parses an uploaded workbook or CSV. A multi-sheet XLSX ingests every sheet
   * the registry recognises; a CSV carries one sheet, named by the caller or
   * inferred from the file name.
   */
  async ingestFile(
    systemId: string,
    buffer: Buffer,
    fileName: string,
    actor?: string,
    sheetNameHint?: string,
  ): Promise<IngestOutcome[]> {
    const system = getSystem(systemId);
    if (!system) throw new BadRequestException(`Unknown system "${systemId}"`);

    let wb: XLSX.WorkBook;
    try {
      wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    } catch (e) {
      throw new BadRequestException(`Could not parse ${fileName}: ${(e as Error).message}`);
    }

    const isCsv = /\.csv$/i.test(fileName);
    const outcomes: IngestOutcome[] = [];

    for (const wsName of wb.SheetNames) {
      const target = isCsv ? (sheetNameHint ?? inferSheetName(systemId, fileName) ?? wsName) : wsName;
      if (!getSheet(systemId, target)) continue; // unrecognised tab: skip, reported below

      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wsName], { defval: '' });
      outcomes.push(await this.ingest({ systemId, sheetName: target, rows, source: 'upload', actor, fileName, replace: true }));
    }

    if (!outcomes.length) {
      throw new BadRequestException(
        `No recognisable sheets in ${fileName}. Expected one of: ${system.sheets.map((s) => s.name).join(', ')}`,
      );
    }
    return outcomes;
  }
}

/** Best-effort match of a CSV file name against the system's sheet names. */
function inferSheetName(systemId: string, fileName: string): string | undefined {
  const system = getSystem(systemId);
  if (!system) return undefined;
  const stem = fileName.replace(/\.[^.]+$/, '').toLowerCase();
  return system.sheets.find((s) => s.hints.some((h) => stem.includes(h.toLowerCase())))?.name;
}
