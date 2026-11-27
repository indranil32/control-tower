import { useEffect, useState } from 'react';
import { api } from '../api';
import type { AiInsightRow, Alert, PortScore } from '../types';

/**
 * Rule-based and AI-based insights side by side, explicitly labelled.
 * An executive should always be able to tell which half is arithmetic and
 * which half is inference.
 */
export function Insights({ score, aiEnabled }: { score: PortScore | null; aiEnabled: boolean }) {
  const [aiRows, setAiRows] = useState<AiInsightRow[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    api.aiInsights().then(setAiRows).catch(() => setAiRows([]));
    api.alerts().then(setAlerts).catch(() => setAlerts([]));
  };
  useEffect(load, []);

  const generate = async () => {
    setBusy(true); setError('');
    try { await api.generateInsights(); load(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  const ack = async (id: string) => {
    try { await api.acknowledge(id); load(); } catch (e) { setError((e as Error).message); }
  };

  const ruleFlags = score ? [...score.topRisks, ...score.topOpportunities] : [];

  return (
    <div>
      <h2 style={{ fontSize: 18 }}>Insights &amp; Alerts</h2>
      <p className="muted" style={{ marginTop: 2 }}>
        Deterministic findings and AI findings are kept separate, and alerts are recorded with the
        rule and figure that fired them.
      </p>

      {error && <div className="notice notice-err" style={{ margin: '12px 0' }}>{error}</div>}

      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="between">
            <h3>Rule-based <span className="badge badge-rule">deterministic</span></h3>
          </div>
          <p className="tiny dim">Computed from data and the active ruleset. Reproducible, auditable, no model involved.</p>
          {ruleFlags.length === 0
            ? <div className="dashed" style={{ marginTop: 12 }}>No flags raised.</div>
            : ruleFlags.map((f, i) => (
              <div className="flagrow" key={i}>
                <span className={`dot sev${f.severity}`} />
                <div>
                  <div className="kicker">{f.domainShort} · {f.type} · severity {f.severity}</div>
                  <div style={{ fontSize: 13, color: 'var(--fog-2)', lineHeight: 1.45 }}>{f.text}</div>
                </div>
              </div>
            ))}
        </div>

        <div className="card">
          <div className="between">
            <h3>AI-based <span className="badge badge-ai">inferred</span></h3>
            <button className="btn btn-primary btn-sm" onClick={generate} disabled={busy || !aiEnabled}>
              {busy ? <span className="spin" /> : null} Generate
            </button>
          </div>
          <p className="tiny dim">
            Cross-system patterns the rules do not encode. Each is stored with its model and prompt
            so a claim can be traced and its accuracy measured. Review before acting.
          </p>
          {!aiEnabled && (
            <div className="notice notice-warn" style={{ marginTop: 10 }}>
              AI features are disabled — no API key is configured on the server. Rule-based scoring,
              ingestion and alerting are unaffected.
            </div>
          )}
          {aiRows.length === 0
            ? <div className="dashed" style={{ marginTop: 12 }}>No AI insights generated yet.</div>
            : aiRows.map((r) => (
              <div key={r.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
                <div className="between">
                  <span style={{ fontSize: 13, color: 'var(--ivory)', fontWeight: 600 }}>{r.title ?? 'Finding'}</span>
                  <span className="kicker mono">{r.review_state ?? 'pending'}</span>
                </div>
                <p className="tiny" style={{ color: 'var(--fog)', lineHeight: 1.5, margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{r.body}</p>
                <div className="kicker" style={{ marginTop: 4 }}>{r.ai_model} · {new Date(r.created_at).toLocaleString()}</div>
              </div>
            ))}
        </div>

        <div className="span-2 card">
          <h3>Alerts</h3>
          <p className="tiny dim">
            Fired by configurable alert rules on each score run and after every ingest. Repeat
            notifications are suppressed within each rule's cooldown.
          </p>
          {alerts.length === 0
            ? <div className="dashed" style={{ marginTop: 12 }}>No alerts recorded.</div>
            : (
              <div className="table-scroll" style={{ marginTop: 10, maxHeight: 340 }}>
                <table>
                  <thead>
                    <tr><th>Sev</th><th>Title</th><th>Observed</th><th>Threshold</th><th>State</th><th>Raised</th><th /></tr>
                  </thead>
                  <tbody>
                    {alerts.map((a) => (
                      <tr key={a.id}>
                        <td><span className={`dot sev${Math.min(3, a.severity)}`} style={{ display: 'inline-block' }} /> {a.severity}</td>
                        <td style={{ whiteSpace: 'normal', fontFamily: 'var(--body)', fontSize: 12 }}>{a.title}</td>
                        <td>{a.observed ?? '—'}</td>
                        <td>{a.threshold ?? '—'}</td>
                        <td>{a.state}</td>
                        <td>{new Date(a.created_at).toLocaleString()}</td>
                        <td>
                          {a.state === 'open' && (
                            <button className="btn btn-ghost btn-sm" onClick={() => ack(a.id)}>Acknowledge</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </div>
      </div>
    </div>
  );
}
