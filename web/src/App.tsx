import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Chat } from './pages/Chat';
import { DataEntry } from './pages/DataEntry';
import { DataSources } from './pages/DataSources';
import { Insights } from './pages/Insights';
import { Overview } from './pages/Overview';
import { Rules } from './pages/Rules';
import { Scenario } from './pages/Scenario';
import type { PortScore, SystemDef } from './types';

type View = 'overview' | 'entry' | 'sources' | 'rules' | 'insights' | 'chat' | 'scenario';

const TABS: { id: View; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'entry', label: 'Data Entry' },
  { id: 'sources', label: 'Data Sources' },
  { id: 'rules', label: 'Scoring Rules' },
  { id: 'insights', label: 'Insights & Alerts' },
  { id: 'chat', label: 'Ask the Chief of Staff' },
  { id: 'scenario', label: 'Scenario Planner' },
];

export default function App() {
  const [view, setView] = useState<View>('overview');
  const [registry, setRegistry] = useState<SystemDef[]>([]);
  const [score, setScore] = useState<PortScore | null>(null);
  const [health, setHealth] = useState<{ database: string; ai: string; warnings: string[] } | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [rulesSystem, setRulesSystem] = useState<string | undefined>(undefined);
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    api.score().then(setScore).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    api.registry().then(setRegistry).catch((e) => setError(e.message));
    api.health().then(setHealth).catch(() => undefined);
    api.aiStatus().then((s) => setAiEnabled(s.enabled)).catch(() => setAiEnabled(false));
    refresh();
  }, [refresh]);

  const openRulesFor = (systemId: string) => {
    setRulesSystem(systemId);
    setView('rules');
  };

  return (
    <div className="app">
      <header className="header">
        <div className="header-inner">
          <div className="brand">
            <div className="brand-mark">◎</div>
            <div>
              <div className="brand-title">Ports Performance Control Tower</div>
              <div className="brand-sub">Port Authority · Systems of Record</div>
            </div>
          </div>
          <div className="row wrap">
            {score && (
              <span className="pill">
                <span className="dot sev1" />
                {score.systemsLoaded} of {score.systemsTotal} systems online
              </span>
            )}
            {health && (
              <span className="pill mono">
                db {health.database === 'ok' ? 'ok' : 'off'} · ai {aiEnabled ? 'on' : 'off'}
              </span>
            )}
            <button className="btn btn-ghost btn-sm" onClick={refresh}>Refresh</button>
          </div>
        </div>
        <div className="header-note">
          Scoring, scenario planning and strategic chat over ports systems-of-record data.
          Scores are computed deterministically from configurable rules; the AI layer reasons over
          those figures and never recomputes them.
        </div>
      </header>

      <nav className="tabs">
        <div className="tabs-inner">
          {TABS.map((t) => (
            <button key={t.id} className={`tab${view === t.id ? ' active' : ''}`} onClick={() => setView(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      <main className="main">
        {error && <div className="notice notice-err" style={{ marginBottom: 16 }}>{error}</div>}
        {!!health?.warnings.length && view === 'overview' && (
          <div className="notice notice-warn" style={{ marginBottom: 16 }}>
            {health.warnings.map((w, i) => <div key={i} className="tiny">{w}</div>)}
          </div>
        )}

        {view === 'overview' && <Overview score={score} registry={registry} onGoToRules={() => setView('rules')} />}
        {view === 'entry' && registry.length > 0 && <DataEntry registry={registry} onChanged={refresh} />}
        {view === 'sources' && <DataSources registry={registry} score={score} onGoToRules={openRulesFor} />}
        {view === 'rules' && registry.length > 0 && (
          <Rules registry={registry} score={score} initialSystem={rulesSystem} onChanged={refresh} />
        )}
        {view === 'insights' && <Insights score={score} aiEnabled={aiEnabled} />}
        {view === 'chat' && <Chat aiEnabled={aiEnabled} />}
        {view === 'scenario' && <Scenario aiEnabled={aiEnabled} />}
      </main>
    </div>
  );
}
