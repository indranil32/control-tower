/** Reads ingested rows back out as the Sheets shape the scoring engine expects. */
import { Injectable } from '@nestjs/common';
import { REGISTRY } from '../registry/registry';
import { hasDatabase, query } from '../platform/db/pool';
import type { DomainId, SheetRow, Sheets } from '../scoring/types';

@Injectable()
export class SystemsService {
  /** Ensures the reference table matches the registry. Safe to call repeatedly. */
  async syncRegistry(): Promise<void> {
    if (!hasDatabase()) return;
    for (const [i, s] of REGISTRY.entries()) {
      await query(
        `INSERT INTO systems (id, label, short_label, source_system, display_order)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET label=$2, short_label=$3, source_system=$4, display_order=$5`,
        [s.id, s.label, s.short, s.sourceSystem, i],
      );
    }
  }

  /** Current rows for one sheet, from whichever batch is active. */
  async sheetRows(systemId: string, sheetName: string): Promise<SheetRow[]> {
    if (!hasDatabase()) return [];
    const rows = await query<{ data: SheetRow }>(
      `SELECT r.data
         FROM active_batch a
         JOIN sor_row r ON r.batch_id = a.batch_id
        WHERE a.system_id = $1 AND a.sheet_name = $2
        ORDER BY r.row_index`,
      [systemId, sheetName],
    );
    return rows.map((r) => r.data);
  }

  /** Everything currently live, keyed the way scoreAll() wants it. */
  async allSystemData(): Promise<Partial<Record<DomainId, Sheets>>> {
    const out: Partial<Record<DomainId, Sheets>> = {};
    if (!hasDatabase()) return out;

    const rows = await query<{ system_id: DomainId; sheet_name: string; data: SheetRow }>(
      `SELECT a.system_id, a.sheet_name, r.data
         FROM active_batch a
         JOIN sor_row r ON r.batch_id = a.batch_id
        ORDER BY a.system_id, a.sheet_name, r.row_index`,
    );

    for (const row of rows) {
      const sheets = (out[row.system_id] ??= {});
      (sheets[row.sheet_name] ??= []).push(row.data);
    }
    return out;
  }

  async batches(systemId?: string) {
    if (!hasDatabase()) return [];
    const where = systemId ? 'WHERE b.system_id = $1' : '';
    return query(
      `SELECT b.*, (a.batch_id IS NOT NULL) AS is_active
         FROM ingest_batch b
         LEFT JOIN active_batch a
           ON a.batch_id = b.id
        ${where}
        ORDER BY b.created_at DESC
        LIMIT 200`,
      systemId ? [systemId] : [],
    );
  }
}
