/**
 * One validation and coercion path, shared by all three ingestion channels.
 *
 * Whatever the source — a web form, a CSV/XLSX upload, or a source system
 * POSTing JSON — rows arrive here first. Keeping this single means the three
 * channels cannot drift apart in what they accept.
 *
 * Policy: coerce what is unambiguous, warn on what is recoverable, reject only
 * what would corrupt a score. An unknown column is a warning, not a failure —
 * source systems add columns without telling anyone, and refusing the whole
 * batch for one extra header loses real data.
 */

import type { FieldDef, SheetDef } from '../registry/registry';
import type { SheetRow } from '../scoring/types';

export type IngestSource = 'form' | 'upload' | 'api' | 'seed';

export interface ValidationIssue {
  row: number;
  field?: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ValidationResult {
  rows: SheetRow[];
  issues: ValidationIssue[];
  accepted: number;
  rejected: number;
}

const TRUE_WORDS = new Set(['yes', 'y', 'true', '1']);
const FALSE_WORDS = new Set(['no', 'n', 'false', '0', '']);

function matchField(sheet: SheetDef, header: string): FieldDef | undefined {
  const h = header.trim().toLowerCase();
  return (
    sheet.fields.find((f) => f.name.toLowerCase() === h) ??
    sheet.fields.find((f) => (f.aliases ?? []).some((a) => a.toLowerCase() === h))
  );
}

function coerce(
  field: FieldDef,
  raw: unknown,
  rowIndex: number,
  issues: ValidationIssue[],
): string | number | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    if (field.required) {
      issues.push({ row: rowIndex, field: field.name, message: `${field.name} is required`, severity: 'error' });
      return null;
    }
    return '';
  }

  const s = String(raw).trim();

  switch (field.type) {
    case 'number':
    case 'integer': {
      const n = parseFloat(s.replace(/[,%\s]/g, ''));
      if (Number.isNaN(n)) {
        issues.push({ row: rowIndex, field: field.name, message: `${field.name}: "${s}" is not a number`, severity: 'error' });
        return null;
      }
      return field.type === 'integer' ? Math.round(n) : n;
    }
    case 'boolean': {
      const l = s.toLowerCase();
      if (TRUE_WORDS.has(l)) return 'Yes';
      if (FALSE_WORDS.has(l)) return 'No';
      issues.push({ row: rowIndex, field: field.name, message: `${field.name}: "${s}" is not yes/no`, severity: 'warning' });
      return s;
    }
    case 'date':
    case 'datetime': {
      const d = new Date(s);
      if (Number.isNaN(d.getTime())) {
        // Dates are read tolerantly downstream; a bad one degrades a fact, not the row.
        issues.push({ row: rowIndex, field: field.name, message: `${field.name}: "${s}" is not a recognisable date`, severity: 'warning' });
        return s;
      }
      return field.type === 'date' ? d.toISOString().slice(0, 10) : d.toISOString().slice(0, 16).replace('T', ' ');
    }
    case 'enum': {
      const allowed = field.values ?? [];
      const hit = allowed.find((v) => v.toLowerCase() === s.toLowerCase());
      if (!hit) {
        // Kept, not dropped: scoring matches these by regex, so an unexpected
        // label still carries signal. Flagged so data owners can clean it up.
        issues.push({
          row: rowIndex,
          field: field.name,
          message: `${field.name}: "${s}" is outside the expected set (${allowed.join(', ')})`,
          severity: 'warning',
        });
        return s;
      }
      return hit;
    }
    default:
      return s;
  }
}

export function validateRows(sheet: SheetDef, input: Record<string, unknown>[]): ValidationResult {
  const issues: ValidationIssue[] = [];
  const rows: SheetRow[] = [];

  input.forEach((raw, i) => {
    const rowNo = i + 1;
    const out: SheetRow = {};
    let fatal = false;

    // Unknown headers are preserved verbatim so nothing is silently lost.
    for (const header of Object.keys(raw)) {
      const field = matchField(sheet, header);
      if (!field) {
        if (String(raw[header] ?? '').trim() !== '') {
          issues.push({ row: rowNo, field: header, message: `Unrecognised column "${header}" kept as-is`, severity: 'warning' });
          out[header] = String(raw[header]);
        }
        continue;
      }
      const before = issues.length;
      const value = coerce(field, raw[header], rowNo, issues);
      if (issues.slice(before).some((x) => x.severity === 'error')) fatal = true;
      out[field.name] = value;
    }

    // Required fields missing from the payload entirely.
    for (const field of sheet.fields.filter((f) => f.required)) {
      if (!(field.name in out) || out[field.name] === '' || out[field.name] === null) {
        issues.push({ row: rowNo, field: field.name, message: `${field.name} is required`, severity: 'error' });
        fatal = true;
      }
    }

    if (fatal) return;
    rows.push(out);
  });

  return { rows, issues, accepted: rows.length, rejected: input.length - rows.length };
}
