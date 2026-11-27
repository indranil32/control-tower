import { useEffect, useState } from 'react';
import { ScoreBreakdown } from '../components/ScoreBreakdown';
import { api } from '../api';
import type { PortScore, SystemDef } from '../types';

/** Raw ingested rows beside the summary derived from them. */
export function DataSources({
  registry, score, onGoToRules,
}: { registry: SystemDef[]; score: PortScore | null; onGoToRules: (systemId: string) => void }) {
  const [systemId, setSystemId] = useState<string>('');
  const [sheetName, setSheetName] = useState<string>('');
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(false);

  const system = registry.find((s) => s.id === systemId);

  useEffect(() => {
    if (!systemId || !sheetName) return;
    setLoading(true);
    api.rows(systemId, sheetName)
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [systemId, sheetName]);

  const open = (id: string) => {
    const sys = registry.find((s) => s.id === id);
    setSystemId(id);
    setSheetName(sys?.sheets[0]?.name ?? '');
  };

  const summary = systemId && score ? score.summaries[systemId as keyof PortScore['summaries']] : null;
  const columns = rows.length ? Array.from(rows.reduce((set, r) => { Object.keys(r).forEach((k) => set.add(k)); return set; }, new Set<string>())) : [];

  return (
    <div>
      <h2 style={{ fontSize: 18, marginBottom: 4 }}>Data Sources</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Ten systems of record. Each accepts manual entry, CSV/Excel upload and direct API push.
      </p>

      <div className="grid cols-5" style={{ marginTop: 16 }}>
        {registry.map((sys) => {
          const s = score?.summaries[sys.id];
          return (
            <div className={`module${s ? '' : ' off'}`} key={sys.id}>
              <div className="module-head">
                <span className="module-name">{sys.short}</span>
                <span className="module-score" style={{ color: s ? 'var(--cyan)' : 'var(--slate-dim)' }}>{s ? s.score : '—'}</span>
              </div>
              <div className="kicker" style={{ marginBottom: 6 }}>{sys.sourceSystem}</div>
              <div className="tiny muted" style={{ minHeight: 28, lineHeight: 1.35 }}>
                {s ? s.headline : `${sys.sheets.length} sheet(s), no data`}
              </div>
              <button
                className={systemId === sys.id ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
                style={{ width: '100%', marginTop: 8 }}
                onClick={() => open(sys.id)}
                disabled={!s}
              >
                Inspect
              </button>
            </div>
          );
        })}
      </div>

      {!systemId ? (
        <div className="dashed" style={{ marginTop: 20 }}>
          Select <strong>Inspect</strong> on any system with data to see its rows and the summary derived from them.
        </div>
      ) : (
        <div style={{ marginTop: 20 }}>
          <div className="between" style={{ marginBottom: 10 }}>
            <h3>{system?.label}</h3>
            <button className="btn btn-ghost btn-sm" onClick={() => setSystemId('')}>Close inspector</button>
          </div>

          <div className="grid cols-5">
            <div className="span-3 card" style={{ padding: 0 }}>
              <div className="tabs-inner" style={{ padding: '0 8px', borderBottom: '1px solid var(--line)' }}>
                {system?.sheets.map((sh) => (
                  <button key={sh.name} className={`tab${sh.name === sheetName ? ' active' : ''}`} onClick={() => setSheetName(sh.name)}>
                    {sh.name}
                  </button>
                ))}
              </div>
              {loading ? (
                <div className="dashed" style={{ margin: 16 }}>Loading rows…</div>
              ) : rows.length === 0 ? (
                <div className="dashed" style={{ margin: 16 }}>No rows ingested for this sheet.</div>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={i}>
                          {columns.map((c) => (
                            <td key={c}>
                              {r[c] === '' || r[c] === undefined || r[c] === null
                                ? <span style={{ color: 'var(--slate-dim)' }}>—</span>
                                : String(r[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="span-2 stack">
              <div className="card">
                <h3>Generated summary</h3>
                {summary ? (
                  <>
                    <p className="muted" style={{ fontSize: 13 }}>{summary.headline}</p>
                    <div className="metrics" style={{ marginBottom: 12 }}>
                      {summary.metrics.map((m, i) => (
                        <div className="metric" key={i}>
                          <div className="metric-v">{m.value}</div>
                          <div className="metric-l">{m.label}</div>
                        </div>
                      ))}
                    </div>
                    <ScoreBreakdown score={summary.score} breakdown={summary.breakdown} />
                    <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => onGoToRules(systemId)}>
                      Edit these rules
                    </button>
                  </>
                ) : <p className="dim">No summary for this system.</p>}
              </div>

              {!!summary?.flags.length && (
                <div className="card">
                  <h3>Flags raised</h3>
                  {summary.flags.map((f, i) => (
                    <div className="flagrow" key={i}>
                      <span className={`dot sev${f.severity}`} />
                      <div>
                        <div className="kicker">{f.type === 'risk' ? 'Risk' : 'Opportunity'} · severity {f.severity}</div>
                        <div className="tiny" style={{ color: 'var(--fog-2)', lineHeight: 1.45 }}>{f.text}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
