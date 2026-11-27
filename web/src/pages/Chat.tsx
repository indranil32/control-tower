import { useEffect, useRef, useState } from 'react';
import { Prose } from '../components/Prose';
import { api } from '../api';

export function Chat({ aiEnabled }: { aiEnabled: boolean }) {
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, busy]);

  const send = async () => {
    const q = input.trim();
    if (!q || busy) return;
    const history = messages;
    setMessages([...history, { role: 'user', content: q }]);
    setInput('');
    setBusy(true);
    try {
      const res = await api.chat(q, history);
      setMessages((p) => [...p, { role: 'assistant', content: res.reply }]);
    } catch (e) {
      setMessages((p) => [...p, { role: 'assistant', content: `I could not reach the reasoning engine: ${(e as Error).message}` }]);
    } finally { setBusy(false); }
  };

  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      <h2 style={{ fontSize: 18 }}>Ask the Chief of Staff</h2>
      <p className="muted" style={{ marginTop: 2 }}>
        Executive questions answered from the systems-of-record snapshot. Scores quoted here are
        computed by the platform, not by the model.
      </p>

      {!aiEnabled && (
        <div className="notice notice-warn" style={{ margin: '12px 0' }}>
          AI features are disabled — no API key is configured on the server.
        </div>
      )}

      <div className="card chat-log" style={{ padding: 0, marginTop: 14 }}>
        <div className="chat-msgs stack">
          {messages.length === 0 && (
            <div className="dim" style={{ textAlign: 'center', paddingTop: 120 }}>
              Try: “Which systems are dragging the score down, and who owns them?”
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} style={{ display: 'flex' }}>
              <div className={m.role === 'user' ? 'bubble bubble-user' : 'bubble bubble-bot'}>
                {m.role === 'user' ? m.content : <Prose text={m.content} />}
              </div>
            </div>
          ))}
          {busy && <div className="bubble bubble-bot row"><span className="spin" /> Thinking…</div>}
          <div ref={endRef} />
        </div>
        <div className="chat-input">
          <input
            value={input}
            placeholder="Ask an executive question…"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            disabled={!aiEnabled}
          />
          <button className="btn btn-primary" onClick={send} disabled={busy || !input.trim() || !aiEnabled}>Send</button>
        </div>
      </div>
    </div>
  );
}
