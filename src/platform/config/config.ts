/** Environment configuration, read once at startup and validated loudly. */

function str(key: string, fallback = ''): string {
  return process.env[key] ?? fallback;
}
function int(key: string, fallback: number): number {
  const v = parseInt(process.env[key] ?? '', 10);
  return Number.isNaN(v) ? fallback : v;
}
function bool(key: string, fallback = false): boolean {
  const v = (process.env[key] ?? '').toLowerCase();
  if (v === '') return fallback;
  return v === 'true' || v === '1' || v === 'yes';
}

export const config = {
  env: str('NODE_ENV', 'development'),
  port: int('PORT', 8000),
  tz: str('APP_TZ', 'Asia/Dubai'),

  databaseUrl: str('DATABASE_URL'),

  ai: {
    apiKey: str('ANTHROPIC_API_KEY'),
    // Correct identifier for this platform; do not substitute a 4.x string.
    model: str('ANTHROPIC_MODEL', 'claude-sonnet-5'),
    maxTokens: int('AI_MAX_TOKENS', 1500),
    get enabled(): boolean {
      return str('ANTHROPIC_API_KEY') !== '';
    },
  },

  auth: {
    issuer: str('OIDC_ISSUER'),
    audience: str('OIDC_AUDIENCE'),
    localLoginEnabled: bool('LOCAL_LOGIN_ENABLED', true),
  },

  ingest: {
    apiKeys: str('INGEST_API_KEYS').split(',').map((s) => s.trim()).filter(Boolean),
  },

  alerts: {
    intervalSec: int('ALERT_INTERVAL_SEC', 300),
    webhookUrl: str('ALERT_WEBHOOK_URL'),
    emailTo: str('ALERT_EMAIL_TO').split(',').map((s) => s.trim()).filter(Boolean),
    smtp: {
      host: str('SMTP_HOST'),
      port: int('SMTP_PORT', 587),
      user: str('SMTP_USER'),
      password: str('SMTP_PASSWORD'),
      from: str('SMTP_FROM', 'control-tower-alerts@example.org'),
    },
  },

  seedDemoData: bool('SEED_DEMO_DATA', false),
};

export function assertConfig(): string[] {
  const warnings: string[] = [];
  if (!config.databaseUrl) warnings.push('DATABASE_URL is not set — the API will run without persistence.');
  if (!config.ai.enabled) warnings.push('ANTHROPIC_API_KEY is not set — rule-based scoring works; AI insights, chat and scenarios are disabled.');
  if (!config.alerts.webhookUrl && !config.alerts.smtp.host) warnings.push('No notification channel configured — alerts will be recorded but not dispatched.');
  return warnings;
}
