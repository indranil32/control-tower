/** Thin API client. The browser never holds an API key — all AI calls are server-side. */
import type {
  ActiveRuleset, AiInsightRow, Alert, IngestOutcome, PortScore, RuleSet, SystemDef,
} from './types';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { ...(init?.body instanceof FormData ? {} : { 'content-type': 'application/json' }), ...init?.headers },
  });
  const text = await res.text();
  if (!res.ok) {
    // Surface the server's message: a generic failure costs far more to debug.
    let message = text.slice(0, 400);
    try {
      message = (JSON.parse(text) as { message?: string }).message ?? message;
    } catch { /* keep the raw body */ }
    throw new Error(message || `Request failed (${res.status})`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

export const api = {
  health: () => req<{ status: string; database: string; ai: string; warnings: string[] }>('/api/health'),
  registry: () => req<SystemDef[]>('/api/registry'),
  system: (id: string) => req<SystemDef>(`/api/registry/${id}`),

  score: () => req<PortScore>('/api/score'),
  recompute: () => req<PortScore>('/api/score/recompute', { method: 'POST' }),

  rows: (systemId: string, sheet: string) =>
    req<Record<string, unknown>[]>(`/api/systems/${systemId}/sheets/${encodeURIComponent(sheet)}/rows`),
  batches: () => req<Record<string, unknown>[]>('/api/systems/batches'),

  submitForm: (systemId: string, sheet: string, row: Record<string, unknown>) =>
    req<IngestOutcome & { portHealthScore: number | null }>(
      `/api/ingest/form/${systemId}/${encodeURIComponent(sheet)}`,
      { method: 'POST', body: JSON.stringify({ row, actor: 'web' }) },
    ),

  upload: (systemId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('actor', 'web');
    return req<{ outcomes: IngestOutcome[]; portHealthScore: number | null }>(
      `/api/ingest/upload/${systemId}`, { method: 'POST', body: fd },
    );
  },

  rules: () => req<ActiveRuleset>('/api/rules'),
  saveRules: (rules: RuleSet, note: string) =>
    req<{ ruleset: ActiveRuleset; portHealthScore: number | null }>('/api/rules', {
      method: 'PUT', body: JSON.stringify({ rules, note, actor: 'web' }),
    }),
  resetRules: () =>
    req<{ ruleset: ActiveRuleset; portHealthScore: number | null }>('/api/rules/reset', {
      method: 'POST', body: JSON.stringify({ actor: 'web' }),
    }),
  rulesAudit: () => req<Record<string, unknown>[]>('/api/rules/audit'),

  alerts: () => req<Alert[]>('/api/alerts'),
  alertRules: () => req<Record<string, unknown>[]>('/api/alerts/rules'),
  acknowledge: (id: string) =>
    req<{ id: string; state: string }>(`/api/alerts/${id}/acknowledge`, {
      method: 'POST', body: JSON.stringify({ actor: 'web' }),
    }),

  aiStatus: () => req<{ enabled: boolean }>('/api/ai/status'),
  aiInsights: () => req<AiInsightRow[]>('/api/insights/ai'),
  generateInsights: () =>
    req<{ title: string; systems: string; finding: string }[]>('/api/insights/ai/generate', {
      method: 'POST', body: JSON.stringify({ actor: 'web' }),
    }),

  chat: (message: string, history: { role: 'user' | 'assistant'; content: string }[]) =>
    req<{ reply: string; model: string }>('/api/ai/chat', {
      method: 'POST', body: JSON.stringify({ message, history, actor: 'web' }),
    }),
  scenario: (scenario: string) =>
    req<{ reply: string; model: string }>('/api/ai/scenario', {
      method: 'POST', body: JSON.stringify({ scenario, actor: 'web' }),
    }),
};
