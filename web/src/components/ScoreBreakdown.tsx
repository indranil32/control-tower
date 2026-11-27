import type { BreakdownLine } from '../types';

function factText(b: BreakdownLine): string {
  if (b.unit === 'ratio') return `${Math.round(b.factValue * 1000) / 10}%`;
  const v = Math.round(b.factValue * 10) / 10;
  return b.unit === '%' ? `${v}%` : String(v);
}

/** The score explained line by line — the difference between a number and a claim. */
export function ScoreBreakdown({ score, breakdown }: { score: number; breakdown: BreakdownLine[] }) {
  const applied = breakdown.filter((b) => b.deduction > 0);
  const total = Math.round(applied.reduce((a, b) => a + b.deduction, 0) * 10) / 10;

  return (
    <div>
      <div className="between" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
        <span className="tiny dim" style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}>Starting score</span>
        <span className="mono">100.0</span>
      </div>

      {applied.length === 0 ? (
        <div className="tiny dim" style={{ padding: '12px 0' }}>
          No penalties triggered — every configured rule evaluated to zero.
        </div>
      ) : applied.map((b) => (
        <div key={b.id} style={{ borderBottom: '1px solid var(--line)', padding: '8px 0' }}>
          <div className="between">
            <span style={{ fontSize: 13, color: 'var(--fog-2)' }}>{b.label}</span>
            <span className="deduct">−{b.deduction.toFixed(1)}</span>
          </div>
          <div className="row wrap tiny dim" style={{ marginTop: 2, gap: 8 }}>
            <span className="mono">
              {factText(b)}{b.floor > 0 ? ` − ${b.floor}` : ''} × {b.weight}
            </span>
            {b.capped && <span className="badge" style={{ background: 'var(--navy)', color: 'var(--coral-hi)' }}>capped at {b.cap}</span>}
            <span>· {b.owner}</span>
          </div>
        </div>
      ))}

      <div className="between" style={{ paddingTop: 8 }}>
        <span className="tiny dim" style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Total deducted {total > 100 ? '(clamped at 0)' : ''}
        </span>
        <span className="mono" style={{ fontWeight: 600, color: 'var(--ivory)' }}>{score}</span>
      </div>
    </div>
  );
}
