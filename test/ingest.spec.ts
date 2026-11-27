/**
 * Tests for the ingestion validator and the field registry.
 *
 * The validator is the single gate all three channels pass through — web form,
 * CSV/XLSX upload and inbound API — so a defect here corrupts data from every
 * direction at once. It is pure, so it is cheap to cover properly.
 *
 * The registry tests also assert a cross-module invariant: every sheet the
 * scoring layer looks for must exist in the registry. If someone renames a
 * sheet in one place and not the other, scoring silently returns null for that
 * system and the score quietly rises. Nothing else would catch it.
 */

import { REGISTRY, getSheet, getSystem, type SheetDef } from '../src/registry/registry';
import { validateRows } from '../src/ingest/validate';
import { diffRules } from '../src/rules/rules.service';
import { parseInsights } from '../src/insights/insights.service';
import { dotStuff } from '../src/notify/notify.service';
import { DEFAULT_RULES, cloneRules } from '../src/scoring/rules';
import { DOMAINS } from '../src/scoring/summarizers';
import { findSheet } from '../src/scoring/readers';

const sheetOf = (systemId: string, name: string): SheetDef => getSheet(systemId, name)!;

describe('registry', () => {
  it('declares all ten systems with unique ids', () => {
    expect(REGISTRY).toHaveLength(10);
    expect(new Set(REGISTRY.map((s) => s.id)).size).toBe(10);
  });

  it('resolves a system by id and a sheet by exact name or hint', () => {
    expect(getSystem('pcs')?.label).toBe('Port Community System');
    expect(getSystem('nope')).toBeUndefined();
    expect(getSheet('pcs', 'Vessel Calls')?.name).toBe('Vessel Calls');
    expect(getSheet('pcs', 'vessel calls')?.name).toBe('Vessel Calls');   // case-insensitive
    expect(getSheet('pcs', 'VESSEL CALL LOG')?.name).toBe('Vessel Calls'); // hint match
    expect(getSheet('pcs', 'Payroll')).toBeUndefined();
  });

  it('gives every field a name and every enum its values', () => {
    for (const sys of REGISTRY) {
      expect(sys.sheets.length).toBeGreaterThan(0);
      for (const sheet of sys.sheets) {
        expect(sheet.hints.length).toBeGreaterThan(0);
        for (const f of sheet.fields) {
          expect(f.name.trim()).not.toBe('');
          if (f.type === 'enum') expect(f.values?.length).toBeGreaterThan(0);
        }
      }
    }
  });

  // The invariant that matters: registry and summarizers must agree.
  it('every registry sheet is discoverable by the scoring layer', () => {
    for (const sys of REGISTRY) {
      for (const sheet of sys.sheets) {
        // findSheet is what the summarizers use; feed it this sheet alone.
        const found = findSheet({ [sheet.name]: [{}] }, sheet.hints);
        expect(found.length).toBe(1);
      }
    }
  });

  it('a registry sheet name routes back to itself through getSheet', () => {
    for (const sys of REGISTRY) {
      for (const sheet of sys.sheets) {
        expect(getSheet(sys.id, sheet.name)?.name).toBe(sheet.name);
      }
    }
  });

  it('declares a source system for each domain, matching DOMAINS', () => {
    expect(REGISTRY.map((s) => s.id).sort()).toEqual(DOMAINS.map((d) => d.id).sort());
    for (const sys of REGISTRY) expect(sys.sourceSystem.trim()).not.toBe('');
  });
});

describe('validateRows: coercion', () => {
  const vessels = sheetOf('pcs', 'Vessel Calls');

  it('strips thousands separators and percent signs from numbers', () => {
    const { rows, rejected } = validateRows(vessels, [{ 'Vessel Name': 'MV A', 'Delay (Minutes)': '1,250' }]);
    expect(rejected).toBe(0);
    expect(rows[0]['Delay (Minutes)']).toBe(1250);
  });

  it('rounds integers and keeps decimals on number fields', () => {
    const berths = sheetOf('harbour', 'Berth Utilisation');
    const { rows } = validateRows(berths, [{ Berth: 'B1', 'Occupancy %': '91.4' }]);
    expect(rows[0]['Occupancy %']).toBe(91.4);

    const { rows: r2 } = validateRows(vessels, [{ 'Vessel Name': 'MV A', 'Delay (Minutes)': '12.7' }]);
    expect(r2[0]['Delay (Minutes)']).toBe(13);
  });

  it('matches a column by its declared alias', () => {
    const { rows } = validateRows(vessels, [{ 'Vessel Name': 'MV A', Delay: '45' }]);
    expect(rows[0]['Delay (Minutes)']).toBe(45);
  });

  it('matches a column case- and whitespace-insensitively', () => {
    const { rows } = validateRows(vessels, [{ '  vessel name  ': 'MV A' }]);
    expect(rows[0]['Vessel Name']).toBe('MV A');
  });

  it('normalises dates and datetimes', () => {
    const permits = sheetOf('hse', 'Permit to Work');
    const { rows } = validateRows(permits, [{ 'Permit Number': 'PTW-1', Expiry: '2026-08-04T00:00:00Z' }]);
    expect(rows[0].Expiry).toBe('2026-08-04');
  });

  it('canonicalises an enum to its declared casing', () => {
    const { rows, issues } = validateRows(vessels, [{ 'Vessel Name': 'MV A', 'Current Status': 'berthed' }]);
    expect(rows[0]['Current Status']).toBe('Berthed');
    expect(issues.filter((i) => i.field === 'Current Status')).toHaveLength(0);
  });
});

describe('validateRows: policy', () => {
  const vessels = sheetOf('pcs', 'Vessel Calls');
  const incidents = sheetOf('hse', 'Safety Incidents');

  it('rejects a row missing a required field, and only that row', () => {
    const { rows, accepted, rejected, issues } = validateRows(vessels, [
      { 'Vessel Name': 'MV Good', 'Delay (Minutes)': 10 },
      { 'Delay (Minutes)': 20 },
    ]);
    expect(accepted).toBe(1);
    expect(rejected).toBe(1);
    expect(rows[0]['Vessel Name']).toBe('MV Good');
    expect(issues.some((i) => i.severity === 'error' && i.field === 'Vessel Name')).toBe(true);
  });

  it('rejects a row whose number cannot be parsed', () => {
    const { accepted, rejected, issues } = validateRows(vessels, [{ 'Vessel Name': 'MV A', 'Delay (Minutes)': 'soon' }]);
    expect(accepted).toBe(0);
    expect(rejected).toBe(1);
    expect(issues.some((i) => i.severity === 'error' && /not a number/.test(i.message))).toBe(true);
  });

  // Source systems add columns without telling anyone; losing the batch for one
  // extra header would lose real data.
  it('keeps an unrecognised column and warns rather than failing', () => {
    const { rows, accepted, issues } = validateRows(vessels, [
      { 'Vessel Name': 'MV A', 'Berth Productivity Index': '31.2' },
    ]);
    expect(accepted).toBe(1);
    expect(rows[0]['Berth Productivity Index']).toBe('31.2');
    expect(issues.some((i) => i.severity === 'warning' && /Unrecognised column/.test(i.message))).toBe(true);
  });

  it('keeps an out-of-set enum value and warns, because scoring matches by regex', () => {
    const { rows, accepted, issues } = validateRows(incidents, [
      { 'Incident ID': 'INC-1', Severity: 'Catastrophic' },
    ]);
    expect(accepted).toBe(1);
    expect(rows[0].Severity).toBe('Catastrophic');
    expect(issues.some((i) => i.severity === 'warning' && i.field === 'Severity')).toBe(true);
  });

  it('warns but keeps an unparseable date', () => {
    const permits = sheetOf('hse', 'Permit to Work');
    const { rows, accepted, issues } = validateRows(permits, [{ 'Permit Number': 'PTW-1', Expiry: 'next Tuesday' }]);
    expect(accepted).toBe(1);
    expect(rows[0].Expiry).toBe('next Tuesday');
    expect(issues.some((i) => i.severity === 'warning' && /not a recognisable date/.test(i.message))).toBe(true);
  });

  it('treats a blank optional field as empty, not as an error', () => {
    const { accepted, issues } = validateRows(vessels, [{ 'Vessel Name': 'MV A', ETA: '', Agent: '   ' }]);
    expect(accepted).toBe(1);
    expect(issues.filter((i) => i.severity === 'error')).toHaveLength(0);
  });

  it('reports issues against 1-based row numbers', () => {
    const { issues } = validateRows(vessels, [
      { 'Vessel Name': 'MV A' },
      { 'Delay (Minutes)': 5 },
    ]);
    expect(issues.find((i) => i.severity === 'error')?.row).toBe(2);
  });

  it('handles an empty batch without throwing', () => {
    expect(validateRows(vessels, [])).toMatchObject({ accepted: 0, rejected: 0, rows: [], issues: [] });
  });

  it('accepts rows for every declared sheet when given only required fields', () => {
    for (const sys of REGISTRY) {
      for (const sheet of sys.sheets) {
        const row: Record<string, unknown> = {};
        for (const f of sheet.fields.filter((x) => x.required)) {
          row[f.name] = f.type === 'number' || f.type === 'integer' ? 1 : 'x';
        }
        const { rejected } = validateRows(sheet, [row]);
        expect({ sheet: sheet.name, rejected }).toEqual({ sheet: sheet.name, rejected: 0 });
      }
    }
  });
});

describe('diffRules', () => {
  it('reports nothing when the rulesets are identical', () => {
    expect(diffRules(DEFAULT_RULES, cloneRules(DEFAULT_RULES))).toHaveLength(0);
  });

  it('records a weight change with its old and new value', () => {
    const after = cloneRules(DEFAULT_RULES);
    after.pcs.penalties.find((p) => p.id === 'delayRatio')!.weight = 40;
    const diffs = diffRules(DEFAULT_RULES, after);
    expect(diffs).toEqual([
      { systemId: 'pcs', ruleId: 'delayRatio', field: 'weight', oldValue: '55', newValue: '40' },
    ]);
  });

  it('records floor, cap and threshold changes', () => {
    const after = cloneRules(DEFAULT_RULES);
    after.terminal.penalties.find((p) => p.id === 'yardOcc')!.floor = 70;
    after.terminal.penalties.find((p) => p.id === 'gateQueue')!.cap = 25;
    after.asset.thresholds.find((t) => t.id === 'healthFloor')!.value = 60;

    const diffs = diffRules(DEFAULT_RULES, after);
    expect(diffs).toHaveLength(3);
    expect(diffs.map((d) => d.field).sort()).toEqual(['cap', 'floor', 'value']);
    expect(diffs.find((d) => d.ruleId === 'healthFloor')).toMatchObject({ oldValue: '50', newValue: '60' });
  });

  it('marks a rule absent from the previous ruleset as new', () => {
    const before = cloneRules(DEFAULT_RULES);
    before.hse.penalties = before.hse.penalties.filter((p) => p.id !== 'expiredPermits');
    const diffs = diffRules(before, DEFAULT_RULES);
    expect(diffs.some((d) => d.ruleId === 'expiredPermits' && d.oldValue === '(new rule)')).toBe(true);
  });
});

describe('parseInsights', () => {
  it('parses the TITLE/SYSTEMS/FINDING shape', () => {
    const out = parseInsights(
      `TITLE: Berth congestion is an asset problem\n` +
      `SYSTEMS: Marine Ops, Enterprise Asset Management\n` +
      `FINDING: Berth 1 is at 96% while its fender system sits at health 35.\n\n` +
      `TITLE: Clearance backlog is pushing dwell\n` +
      `SYSTEMS: Customs, Terminal Operations\n` +
      `FINDING: 20 pending inspections against 88% yard occupancy.`,
    );
    expect(out).toHaveLength(2);
    expect(out[0].title).toBe('Berth congestion is an asset problem');
    expect(out[0].systems).toContain('Marine Ops');
    expect(out[1].finding).toContain('20 pending inspections');
  });

  it('tolerates surrounding prose and missing SYSTEMS', () => {
    const out = parseInsights(`Here is what I found.\n\nTITLE: One thing\nFINDING: A short finding.`);
    expect(out).toHaveLength(1);
    expect(out[0].systems).toBe('unspecified');
  });

  it('returns nothing for unparseable output rather than throwing', () => {
    expect(parseInsights('I was unable to identify any cross-system findings.')).toHaveLength(0);
    expect(parseInsights('')).toHaveLength(0);
  });
});

describe('dotStuff (RFC 5321 §4.5.2)', () => {
  it('doubles a leading dot so DATA is not terminated early', () => {
    expect(dotStuff('Hello\r\n.hidden line\r\n')).toBe('Hello\r\n..hidden line\r\n');
  });

  it('doubles a dot on the very first line', () => {
    expect(dotStuff('.leading')).toBe('..leading');
  });

  it('doubles a lone dot line, which would otherwise end the message', () => {
    expect(dotStuff('a\r\n.\r\nb\r\n')).toBe('a\r\n..\r\nb\r\n');
  });

  it('leaves dots that are not line-initial alone', () => {
    const body = 'Observed 58 (below threshold 60).\r\nRuleset 2026.11.2.\r\n';
    expect(dotStuff(body)).toBe(body);
  });

  it('handles an empty message', () => {
    expect(dotStuff('')).toBe('');
  });
});
