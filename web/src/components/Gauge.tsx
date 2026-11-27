export function Gauge({ score, label }: { score: number | null; label: string }) {
  const has = score !== null && score !== undefined;
  const pct = has ? score : 0;
  const r = 72;
  const circ = 2 * Math.PI * r;
  const colour = !has ? '#4A5C74' : pct >= 75 ? '#5EEAD4' : pct >= 50 ? '#F5A623' : '#F0554A';

  return (
    <div className="gauge-wrap">
      <div className="gauge">
        <svg width="176" height="176" viewBox="0 0 176 176">
          <circle cx="88" cy="88" r={r} fill="none" stroke="#1B2A42" strokeWidth="10" />
          <circle
            cx="88" cy="88" r={r} fill="none" stroke={colour} strokeWidth="10" strokeLinecap="round"
            strokeDasharray={circ} strokeDashoffset={has ? circ * (1 - pct / 100) : circ}
            style={{ transition: 'stroke-dashoffset 800ms ease, stroke 400ms ease' }}
          />
        </svg>
        <div className="gauge-centre">
          <span className="gauge-value">{has ? pct : '—'}</span>
          <span className="gauge-of">of 100</span>
        </div>
      </div>
      <div className="gauge-label">{label}</div>
    </div>
  );
}
