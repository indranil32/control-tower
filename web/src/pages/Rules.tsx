import { useEffect, useState } from 'react';
import { ScoreBreakdown } from '../components/ScoreBreakdown';
import { api } from '../api';
import type { ActiveRuleset, DomainId, PortScore, RuleSet, SystemDef } from '../types';

export function Rules({
  registry, score, initialSystem, onChanged,
}: { registry: SystemDef[]; score: PortScore | null; initialSystem?: string; onChanged: () => void }) {
  const [ruleset, setRuleset] = useState<ActiveRuleset | null>(null);
  const [draft, setDraft] = useState<RuleSet | null>(null);
  const [active, setActive] = useState<string>(initialSystem ?? registry[0]?.id ?? 'pcs');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api.rules().then((r) => { setRuleset(r); setDraft(structuredClone(r.rules)); }).catch((e) => setMsg({ ok: false, text: e.message }));
  }, []);

  const dirty = !!draft && !!ruleset && JSON.stringify(draft) !== JSON.stringify(ruleset.rules);
  const sys = registry.find((s) => s.id === active);
  const rules = draft?.[active as DomainId];
  const summary = score?.summaries[active as DomainId];

  const setPenalty = (ruleId: string, field: 'weight' | 'floor' | 'cap', raw: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      const p = next[active as DomainId].penalties.find((x) => x.id === ruleId);
      if (p) (p[field] as number | null) = raw === '' ? (field === 'cap' ? null : 0) : Number(raw);
      return next;
    });
  };

  const setThreshold = (id: string, raw: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      const t = next[active as DomainId].thresholds.find((x) => x.id === id);
      if (t) t.value = raw === '' ? 0 : Number(raw);
      return next;
    });
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true); setMsg(null);
    try {
      const res = await api.saveRules(draft, `Edited ${sys?.short ?? active} via Scoring Rules`);
      setRuleset(res.ruleset);
      setDraft(structuredClone(res.ruleset.rules));
      setMsg({ ok: true, text: `Saved as ruleset ${res.ruleset.version}. Port Health Score is now ${res.portHealthScore ?? '—'}.` });
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally { setBusy(false); }
  };

  const reset = async () => {
    setBusy(true); setMsg(null);
    try {
      const res = await api.resetRules();
      setRuleset(res.ruleset);
      setDraft(structuredClone(res.ruleset.rules));
      setMsg({ ok: true, text: `Restored shipped defaults (ruleset ${res.ruleset.version}).` });
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally { setBusy(false); }
  };

  if (!draft || !ruleset) return <div className="dashed">Loading the active ruleset…</div>;

  return (
    <div>
      <div className="between wrap" style={{ marginBottom: 6 }}>
        <div>
          <h2 style={{ fontSize: 18 }}>Scoring Rules</h2>
          <p className="muted" style={{ marginTop: 2 }}>
            Every penalty and threshold behind the Port Health Score. Saving creates a new
            version and records what changed.
          </p>
        </div>
        <div className="row wrap">
          <span className="pill mono">ruleset {ruleset.version}{dirty ? ' · unsaved' : ''}</span>
          <button className="btn btn-primary" onClick={save} disabled={busy || !dirty}>
            {busy ? <span className="spin" /> : null} Save new version
          </button>
          <button className="btn btn-danger" onClick={reset} disabled={busy}>Reset to defaults</button>
        </div>
      </div>

      <div className="notice" style={{ marginBottom: 14 }}>
        <span style={{ color: 'var(--fog-2)' }}>deduction = min(cap, max(0, value − floor) × weight)</span>
        <span className="dim"> · score = 100 − Σ deductions, clamped to 0–100.</span>
        <span className="dim"> Weights ship as hand-set starting points, not cost-calibrated figures.
        Tune them against real operational impact — demurrage exposure, fine risk, cost per delayed
        vessel-hour — before treating the score as a KPI.</span>
      </div>

      <div className="tabs-inner" style={{ padding: 0, borderBottom: '1px solid var(--line)', marginBottom: 14 }}>
        {registry.map((s) => (
          <button key={s.id} className={`tab${s.id === active ? ' active' : ''}`} onClick={() => setActive(s.id)}>
            {s.short}{score?.summaries[s.id] ? <span className="mono dim" style={{ marginLeft: 6 }}>{score.summaries[s.id]!.score}</span> : null}
          </button>
        ))}
      </div>

      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-err'}`} style={{ marginBottom: 14 }}>{msg.text}</div>}

      <div className="grid cols-3">
        <div className="span-2 stack">
          <div className="card">
            <h3>Penalties</h3>
            <div style={{ overflowX: 'auto', marginTop: 10 }}>
              <table>
                <thead>
                  <tr>{['Rule', 'Accountable', 'Weight', 'Floor', 'Cap', 'Current', 'Deduction'].map((h) => <th key={h}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {rules?.penalties.map((p) => {
                    const b = summary?.breakdown.find((x) => x.id === p.id);
                    return (
                      <tr key={p.id}>
                        <td style={{ whiteSpace: 'normal' }}>
                          <div style={{ fontFamily: 'var(--body)', fontSize: 12, color: 'var(--fog-2)' }}>{p.label}</div>
                          <div className="kicker mono">{p.fact}</div>
                        </td>
                        <td style={{ fontFamily: 'var(--body)' }}>{p.owner}</td>
                        {(['weight', 'floor', 'cap'] as const).map((f) => (
                          <td key={f}>
                            <input className="num" type="number" step="0.5"
                              value={p[f] === null ? '' : p[f]}
                              onChange={(e) => setPenalty(p.id, f, e.target.value)} />
                          </td>
                        ))}
                        <td>{b ? (b.unit === 'ratio' ? `${Math.round(b.factValue * 1000) / 10}%` : b.factValue) : '—'}</td>
                        <td>{b && b.deduction > 0 ? <span className="deduct">−{b.deduction.toFixed(1)}</span> : <span className="dim">0</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!summary && (
              <p className="tiny dim" style={{ marginTop: 10 }}>
                No data for {sys?.short} — weights are editable, but Current and Deduction stay empty until this system has records.
              </p>
            )}
          </div>

          {!!rules?.thresholds.length && (
            <div className="card">
              <h3>Thresholds</h3>
              <p className="tiny dim">
                These change what counts as a breach, so they move the underlying facts — not just the arithmetic.
              </p>
              <div style={{ marginTop: 10 }}>
                {rules.thresholds.map((t) => (
                  <div className="between" key={t.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--fog-2)' }}>{t.label}</div>
                      <div className="kicker mono">{t.id}</div>
                    </div>
                    <div className="row">
                      <input className="num" type="number" value={t.value} onChange={(e) => setThreshold(t.id, e.target.value)} />
                      <span className="tiny dim" style={{ width: 44 }}>{t.unit}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <h3>{sys?.short} score</h3>
            {summary ? (
              <>
                <div className="row" style={{ alignItems: 'baseline', marginBottom: 10 }}>
                  <span className="mono" style={{ fontSize: 30, fontWeight: 600 }}>{summary.score}</span>
                  <span className="tiny dim">/ 100</span>
                </div>
                <ScoreBreakdown score={summary.score} breakdown={summary.breakdown} />
                {dirty && <p className="tiny" style={{ color: 'var(--amber)', marginTop: 10 }}>
                  Showing the saved ruleset. Save to apply your edits.
                </p>}
              </>
            ) : <p className="dim">Add data for this system to see a live score.</p>}
          </div>

          <div className="card">
            <h3>Derived facts</h3>
            {summary ? (
              <div>
                {Object.entries(summary.facts).map(([k, v]) => (
                  <div className="between" key={k} style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}>
                    <span className="kicker mono">{k}</span>
                    <span className="mono tiny">{Math.round(v * 100) / 100}</span>
                  </div>
                ))}
              </div>
            ) : <p className="tiny dim">No facts derived yet.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
