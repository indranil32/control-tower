/**
 * Schema bootstrap and migrations.
 *
 * Applied idempotently at startup. The base schema uses IF NOT EXISTS
 * throughout; numbered files in db/migrations run once each and are recorded
 * in schema_migration.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { query, tx } from './pool';

function dbDir(): string {
  // dist/platform/db -> ../../../db at runtime; src/platform/db -> ../../../db in dev.
  const candidates = [join(__dirname, '../../../db'), join(process.cwd(), 'db')];
  return candidates.find((p) => existsSync(p)) ?? candidates[1];
}

export async function migrate(): Promise<string> {
  const dir = dbDir();

  await query(`CREATE TABLE IF NOT EXISTS schema_migration (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

  const base = readFileSync(join(dir, '01_schema.sql'), 'utf8');
  await tx(async (c) => {
    await c.query(base);
  });

  const migDir = join(dir, 'migrations');
  const applied = new Set((await query<{ name: string }>('SELECT name FROM schema_migration')).map((r) => r.name));
  const pending = existsSync(migDir)
    ? readdirSync(migDir).filter((f) => f.endsWith('.sql') && !applied.has(f)).sort()
    : [];

  for (const file of pending) {
    const sql = readFileSync(join(migDir, file), 'utf8');
    await tx(async (c) => {
      await c.query(sql);
      await c.query('INSERT INTO schema_migration (name) VALUES ($1)', [file]);
    });
  }

  return `base schema applied; ${pending.length} migration(s) run`;
}
