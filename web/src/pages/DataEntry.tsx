import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { DomainId, FieldDef, IngestOutcome, SystemDef, ValidationIssue } from '../types';

/**
 * Channels 1 and 2: manual web form and file upload.
 *
 * The form is GENERATED from the field registry the server validates against,
 * so the two can never disagree about what a sheet contains.
 */
export function DataEntry({ registry, onChanged }: { registry: SystemDef[]; onChanged: () => void }) {
  const [systemId, setSystemId] = useState<string>(registry[0]?.id ?? '');
  const [sheetName, setSheetName] = useState<string>('');
  const [system, setSystem] = useState<SystemDef | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; issues?: ValidationIssue[] } | null>(null);

  useEffect(() => {
    if (!systemId) return;
    api.system(systemId).then((s) => {
      setSystem(s);
      setSheetName(s.sheets[0]?.name ?? '');
      setValues({});
      setResult(null);
    }).catch((e) => setResult({ ok: false, text: e.message }));
  }, [systemId]);

  const sheet = useMemo(() => system?.sheets.find((s) => s.name === sheetName), [system, sheetName]);

  const submit = async () => {
    if (!sheet) return;
    setBusy(true);
    setResult(null);
    try {
      const row: Record<string, unknown> = {};
      for (const f of sheet.fields) if (values[f.name]?.trim()) row[f.name] = values[f.name].trim();
      const out = await api.submitForm(systemId, sheet.name, row);
      setResult({
        ok: out.accepted > 0,
        text: out.accepted > 0
          ? `Record added to ${out.sheetName}. Port Health Score is now ${out.portHealthScore ?? '—'}.`
          : `Record rejected — nothing was saved.`,
        issues: out.issues,
      });
      if (out.accepted > 0) { setValues({}); onChanged(); }
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid cols-3">
      <div className="span-2 card">
        <h3>Manual data entry</h3>
        <p className="tiny dim">
          Fields are generated from the platform field registry — the same definition the CSV and API
          channels validate against. A submission appends one record to the sheet.
        </p>

        <div className="form-grid" style={{ marginTop: 14 }}>
          <div className="field">
            <label>System of record</label>
            <select value={systemId} onChange={(e) => setSystemId(e.target.value)}>
              {registry.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Sheet</label>
            <select value={sheetName} onChange={(e) => { setSheetName(e.target.value); setValues({}); setResult(null); }}>
              {system?.sheets.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
            </select>
          </div>
        </div>

        {sheet && (
          <>
            <div className="form-grid">
              {sheet.fields.map((f) => <Field key={f.name} field={f} value={values[f.name] ?? ''} onChange={(v) => setValues((p) => ({ ...p, [f.name]: v }))} />)}
            </div>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn btn-primary" onClick={submit} disabled={busy}>
                {busy ? <span className="spin" /> : null} Add record
              </button>
              <button className="btn btn-ghost" onClick={() => { setValues({}); setResult(null); }} disabled={busy}>Clear</button>
            </div>
          </>
        )}

        {result && (
          <div className={`notice ${result.ok ? 'notice-ok' : 'notice-err'}`} style={{ marginTop: 14 }}>
            {result.text}
            {!!result.issues?.length && (
              <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                {result.issues.map((i, n) => (
                  <li key={n} className="tiny">
                    [{i.severity}] row {i.row}{i.field ? ` · ${i.field}` : ''}: {i.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="stack">
        <Upload registry={registry} onChanged={onChanged} />
        <ApiHelp registry={registry} />
      </div>
    </div>
  );
}

function Field({ field, value, onChange }: { field: FieldDef; value: string; onChange: (v: string) => void }) {
  const label = (
    <label>
      {field.name}{field.required && <span className="req"> *</span>}
      {field.unit ? <span className="dim"> ({field.unit})</span> : null}
    </label>
  );

  return (
    <div className="field">
      {label}
      {field.type === 'enum' && field.values ? (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {field.values.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      ) : (
        <input
          type={field.type === 'number' || field.type === 'integer' ? 'number'
            : field.type === 'date' ? 'date'
            : field.type === 'datetime' ? 'datetime-local' : 'text'}
          step={field.type === 'number' ? 'any' : undefined}
          value={value}
          placeholder={field.help ?? ''}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

function Upload({ registry, onChanged }: { registry: SystemDef[]; onChanged: () => void }) {
  const [systemId, setSystemId] = useState<DomainId | ''>(registry[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<IngestOutcome[] | null>(null);
  const [error, setError] = useState('');

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError(''); setOutcomes(null);
    try {
      const res = await api.upload(systemId, file);
      setOutcomes(res.outcomes);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>CSV / Excel upload</h3>
      <p className="tiny dim">Replaces the live rows for each recognised sheet in the file.</p>
      <div className="field" style={{ marginTop: 10 }}>
        <label>System of record</label>
        <select value={systemId} onChange={(e) => setSystemId(e.target.value as DomainId)}>
          {registry.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </div>
      <label className="dashed" style={{ display: 'block', cursor: 'pointer' }}>
        {busy ? 'Parsing…' : 'Choose a .xlsx, .xls or .csv file'}
        <input type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }}
          onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {error && <div className="notice notice-err" style={{ marginTop: 10 }}>{error}</div>}
      {outcomes && (
        <div className="notice notice-ok" style={{ marginTop: 10 }}>
          {outcomes.map((o) => (
            <div key={o.sheetName} className="tiny">
              {o.sheetName}: {o.accepted} accepted{o.rejected ? `, ${o.rejected} rejected` : ''}
              {o.issues.length ? `, ${o.issues.length} issue(s)` : ''}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ApiHelp({ registry }: { registry: SystemDef[] }) {
  const example = registry[0];
  return (
    <div className="card">
      <h3>API integration</h3>
      <p className="tiny dim">
        Source systems push rows directly. Authenticate with a key from <span className="mono">INGEST_API_KEYS</span>.
      </p>
      <pre className="mono tiny" style={{
        background: 'var(--navy)', border: '1px solid var(--line)', borderRadius: 8,
        padding: 10, overflowX: 'auto', color: 'var(--fog)', marginTop: 10,
      }}>{`POST /api/ingest/api/${example?.id ?? 'pcs'}/${encodeURIComponent(example?.sheets[0]?.name ?? 'Vessel Calls')}
X-Ingest-Key: <key>
Content-Type: application/json

{
  "rows": [ { ... } ],
  "replace": true
}`}</pre>
      <p className="tiny dim" style={{ marginTop: 8 }}>
        <span className="mono">replace: false</span> appends instead of superseding. Every batch records
        its source, actor and validation issues.
      </p>
    </div>
  );
}
