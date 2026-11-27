import { Gauge } from '../components/Gauge';
import { ScoreBreakdown } from '../components/ScoreBreakdown';
import type { PortScore, SystemDef } from '../types';

export function Overview({
  score, registry, onGoToRules,
}: { score: PortScore | null; registry: SystemDef[]; onGoToRules: () => void }) {
  if (!score) return <div className="dashed">Loading the current score…</div>;

  const byId = new Map(registry.map((s) => [s.id, s]));

  return (
    <div className="grid cols-3">
      <div className="card">
        <Gauge score={score.overall} label="Port Health Score" />
        <p className="tiny dim" style={{ textAlign: 'center', marginTop: 0 }}>
          Mean of the {score.systemsLoaded} of {score.systemsTotal} systems with data ·
          ruleset {score.rulesetVersion}
        </p>

        <div className="notice" style={{ marginTop: 14 }}>
          Each system scores <strong>100 − Σ penalties</strong>, where a penalty is
          {' '}<strong>min(cap, max(0, value − floor) × weight)</strong>. Weights are configurable and
          hand-set — they are not calibrated against operational cost.
          <div style={{ marginTop: 8 }}>
            <button className="btn btn-ghost btn-sm" onClick={onGoToRules}>View and edit the rules</button>
          </div>
        </div>

        {score.systemsLoaded === 0 && (
          <div className="dashed" style={{ marginTop: 14 }}>
            No systems have data yet. Add records from <strong>Data Entry</strong>, upload a workbook,
            or POST to the ingestion API.
          </div>
        )}

        {score.topDeductions.length > 0 && (
          <div className="card card-tight" style={{ marginTop: 14, background: 'var(--navy)' }}>
            <h4 className="kicker" style={{ marginBottom: 8 }}>Biggest deductions</h4>
            {score.topDeductions.map((b) => (
              <div key={b.domain + b.id} className="between" style={{ padding: '5px 0', borderBottom: '1px solid var(--line)' }}>
                <div style={{ minWidth: 0 }}>
                  <div className="tiny" style={{ color: 'var(--fog-2)' }}>{b.label}</div>
                  <div className="kicker">{b.domainShort} · {b.owner}</div>
                </div>
                <span className="deduct tiny">−{b.deduction.toFixed(1)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h3>Top Executive Risks</h3>
        <p className="tiny dim">Ranked by severity across every scored system.</p>
        {score.topRisks.length === 0
          ? <div className="dim" style={{ padding: '24px 0', textAlign: 'center' }}>No risks flagged.</div>
          : score.topRisks.map((f, i) => (
            <div className="flagrow" key={i}>
              <span className={`dot sev${f.severity}`} />
              <div style={{ minWidth: 0 }}>
                <div className="kicker">{f.domainShort} · severity {f.severity}</div>
                <div style={{ fontSize: 13, color: 'var(--fog-2)', lineHeight: 1.4 }}>{f.text}</div>
              </div>
            </div>
          ))}
      </div>

      <div className="card">
        <h3>Top Opportunities</h3>
        <p className="tiny dim">Spare capacity and clean-status signals worth acting on.</p>
        {score.topOpportunities.length === 0
          ? <div className="dim" style={{ padding: '24px 0', textAlign: 'center' }}>Nothing surfaced yet.</div>
          : score.topOpportunities.map((f, i) => (
            <div className="flagrow" key={i}>
              <span className={`dot sev${f.severity}`} />
              <div style={{ minWidth: 0 }}>
                <div className="kicker">{f.domainShort}</div>
                <div style={{ fontSize: 13, color: 'var(--fog-2)', lineHeight: 1.4 }}>{f.text}</div>
              </div>
            </div>
          ))}
      </div>

      <div className="span-3">
        <h3 className="kicker" style={{ marginBottom: 10 }}>System modules</h3>
        <div className="grid cols-5">
          {registry.map((sys) => {
            const s = score.summaries[sys.id];
            return (
              <div className={`module${s ? '' : ' off'}`} key={sys.id}>
                <div className="module-head">
                  <span className="module-name">{sys.short}</span>
                  <span className="module-score" style={{ color: s ? 'var(--cyan)' : 'var(--slate-dim)' }}>
                    {s ? s.score : '—'}
                  </span>
                </div>
                {s ? (
                  <>
                    <div className="tiny muted" style={{ marginBottom: 8, lineHeight: 1.35 }}>{s.headline}</div>
                    <div className="metrics">
                      {s.metrics.slice(0, 4).map((m, i) => (
                        <div className="metric" key={i}>
                          <div className="metric-v">{m.value}</div>
                          <div className="metric-l">{m.label}</div>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="tiny" style={{ color: 'var(--slate-dim)' }}>
                    No data · {byId.get(sys.id)?.sourceSystem ?? 'source system'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="span-3">
        <ScoreBreakdownAll score={score} registry={registry} />
      </div>
    </div>
  );
}

function ScoreBreakdownAll({ score, registry }: { score: PortScore; registry: SystemDef[] }) {
  const loaded = registry.filter((s) => score.summaries[s.id]);
  if (!loaded.length) return null;
  return (
    <div className="card">
      <h3>Per-system score breakdown</h3>
      <p className="tiny dim">Every deduction, with the figure it came from and who owns the rule.</p>
      <div className="grid cols-3" style={{ marginTop: 12 }}>
        {loaded.map((sys) => {
          const s = score.summaries[sys.id]!;
          return (
            <div className="card card-tight" key={sys.id} style={{ background: 'var(--navy)' }}>
              <div className="between" style={{ marginBottom: 8 }}>
                <span className="module-name">{sys.short}</span>
                <span className="mono" style={{ fontSize: 18, fontWeight: 600 }}>{s.score}</span>
              </div>
              <ScoreBreakdown score={s.score} breakdown={s.breakdown} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
