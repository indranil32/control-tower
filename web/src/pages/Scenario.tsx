import { useState } from 'react';
import { Prose } from '../components/Prose';
import { api } from '../api';

const EXAMPLES = [
  'What if Berth 1 goes into emergency maintenance for 48 hours?',
  'What if a customs strike delays clearance by 3 days?',
  'What if two quay cranes fail simultaneously?',
  'What if a top-5 customer defaults on receivables?',
];

export function Scenario({ aiEnabled }: { aiEnabled: boolean }) {
  const [input, setInput] = useState('');
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async () => {
    const s = input.trim();
    if (!s || busy) return;
    setBusy(true); setError(''); setResult('');
    try {
      const res = await api.scenario(s);
      setResult(res.reply);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      <h2 style={{ fontSize: 18 }}>Scenario Planner</h2>
      <p className="muted" style={{ marginTop: 2 }}>
        Describe a hypothetical and see how it cascades across every scored system.
      </p>

      <div className="notice" style={{ margin: '12px 0' }}>
        This is structured reasoning across systems, not a simulation engine. Directions and causal
        chains are grounded in the data; <strong>impact magnitudes are reasoned estimates, not computed figures</strong>.
      </div>

      {!aiEnabled && (
        <div className="notice notice-warn" style={{ marginBottom: 12 }}>
          AI features are disabled — no API key is configured on the server.
        </div>
      )}

      <div className="card">
        <textarea
          value={input}
          placeholder='e.g. "What if Berth 1 goes into emergency maintenance for 48 hours?"'
          onChange={(e) => setInput(e.target.value)}
          disabled={!aiEnabled}
        />
        <div className="row wrap" style={{ marginTop: 10 }}>
          {EXAMPLES.map((ex) => (
            <button key={ex} className="pill" style={{ cursor: 'pointer', background: 'none' }} onClick={() => setInput(ex)}>
              {ex}
            </button>
          ))}
        </div>
        <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={run} disabled={busy || !input.trim() || !aiEnabled}>
          {busy ? <span className="spin" /> : null} Run simulation
        </button>
      </div>

      {error && <div className="notice notice-err" style={{ marginTop: 14 }}>{error}</div>}

      {(busy || result) && (
        <div className="card" style={{ marginTop: 14 }}>
          {busy && !result
            ? <div className="row dim"><span className="spin" /> Reasoning across systems…</div>
            : <Prose text={result} />}
        </div>
      )}
    </div>
  );
}
