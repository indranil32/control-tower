/**
 * Tolerant readers for spreadsheet data.
 *
 * Workbooks exported from real systems of record arrive with renamed headers,
 * stray whitespace, thousands separators and blank cells. Every read goes
 * through these so a single messy column can never crash a domain module.
 */

import type { SheetRow, Sheets } from './types';

/** Reads the first populated value among candidate column names, case/space-insensitively. */
export function pick(row: SheetRow | undefined, keys: string[]): string | number | undefined {
  if (!row) return undefined;
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  const rowKeys = Object.keys(row);
  for (const k of keys) {
    const found = rowKeys.find((rk) => rk.trim().toLowerCase() === k.trim().toLowerCase());
    if (found) {
      const v = row[found];
      if (v !== undefined && v !== null && v !== '') return v;
    }
  }
  return undefined;
}

/** Never returns NaN: unparseable or absent values read as 0. */
export function num(v: unknown): number {
  if (v === undefined || v === null || v === '') return 0;
  const n = parseFloat(String(v).replace(/[,%]/g, ''));
  return Number.isNaN(n) ? 0 : n;
}

/** "No", "None", "0", "false" and blanks are all falsey; any other text is a value. */
export function truthy(v: unknown): boolean {
  if (v === undefined || v === null) return false;
  const s = String(v).trim().toLowerCase();
  return s !== '' && s !== 'no' && s !== 'none' && s !== '0' && s !== 'false';
}

export function avg(arr: number[]): number {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

export function sum(arr: number[]): number {
  return arr.reduce((a, b) => a + b, 0);
}

export function round(v: number): number {
  return Math.round(v || 0);
}

export function round1(v: number): number {
  return Math.round((v || 0) * 10) / 10;
}

export function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

/** Resolves a worksheet by fuzzy name so renamed tabs still match. */
export function findSheet(sheets: Sheets | undefined, hints: string[]): SheetRow[] {
  if (!sheets) return [];
  const names = Object.keys(sheets);
  for (const hint of hints) {
    const found = names.find((n) => n.toLowerCase().includes(hint.toLowerCase()));
    if (found) return sheets[found] ?? [];
  }
  return [];
}

export function fmtMoney(v: number): string {
  return '$' + Math.round(v || 0).toLocaleString('en-US');
}

export function isPastDate(v: unknown, now: Date = new Date()): boolean {
  if (!v) return false;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() < now.getTime();
}

/**
 * True only for dates in the FUTURE within `days`. An already-elapsed date is
 * deliberately excluded: "expires soon" and "expired" are different operational
 * conditions and must not share a count or a severity. Use isPastDate for the
 * elapsed case.
 */
export function isWithinDays(v: unknown, days: number, now: Date = new Date()): boolean {
  if (!v) return false;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return false;
  const t = d.getTime();
  return t >= now.getTime() && t <= now.getTime() + days * 86_400_000;
}
