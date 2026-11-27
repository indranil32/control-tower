-- Ports Performance Control Tower — base schema
--
-- Design notes
--  * Ingested rows are stored as JSONB keyed by (system, sheet, batch). Source
--    systems add and rename columns without notice; a rigid column-per-field
--    model would need a migration every time. The field registry in
--    src/registry/registry.ts supplies validation, so this stays flexible
--    without becoming a dumping ground.
--  * Every batch records HOW it arrived (form | upload | api | seed) and who
--    sent it. Provenance is the first thing anyone asks about a number.
--  * Rulesets are versioned and every change is audited. Scores move when
--    weights move, and "why did the score drop eight points on Tuesday" has to
--    be answerable from the record, not from memory.
--  * Rule-based and AI-generated insights live in the same table but are never
--    conflated: `source` separates them and AI rows keep the model, prompt hash
--    and raw response so an AI claim can be traced and measured.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------- reference

CREATE TABLE IF NOT EXISTS systems (
  id            TEXT PRIMARY KEY,              -- pcs, harbour, terminal, ...
  label         TEXT NOT NULL,
  short_label   TEXT NOT NULL,
  source_system TEXT,                          -- ATLP, CTOMS, Maximo, SENYAR...
  display_order INT  NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------- ingestion

DO $$ BEGIN
  CREATE TYPE ingest_source AS ENUM ('form', 'upload', 'api', 'seed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS ingest_batch (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  system_id     TEXT NOT NULL REFERENCES systems(id),
  sheet_name    TEXT NOT NULL,
  source        ingest_source NOT NULL,
  actor         TEXT,                          -- user principal, or API key label
  file_name     TEXT,                          -- upload only
  row_count     INT  NOT NULL DEFAULT 0,
  accepted      INT  NOT NULL DEFAULT 0,
  rejected      INT  NOT NULL DEFAULT 0,
  issues        JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Supersedes the previous batch for the same (system, sheet) when true;
  -- false appends, which is what the API channel usually wants.
  replaces_prior BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ingest_batch_lookup ON ingest_batch (system_id, sheet_name, created_at DESC);

CREATE TABLE IF NOT EXISTS sor_row (
  id         BIGSERIAL PRIMARY KEY,
  batch_id   UUID NOT NULL REFERENCES ingest_batch(id) ON DELETE CASCADE,
  system_id  TEXT NOT NULL REFERENCES systems(id),
  sheet_name TEXT NOT NULL,
  row_index  INT  NOT NULL,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sor_row_batch   ON sor_row (batch_id);
CREATE INDEX IF NOT EXISTS sor_row_current ON sor_row (system_id, sheet_name);
CREATE INDEX IF NOT EXISTS sor_row_data    ON sor_row USING gin (data);

-- The active batch per (system, sheet). Scoring reads through this so a new
-- upload becomes live atomically and history stays queryable.
CREATE TABLE IF NOT EXISTS active_batch (
  system_id  TEXT NOT NULL REFERENCES systems(id),
  sheet_name TEXT NOT NULL,
  batch_id   UUID NOT NULL REFERENCES ingest_batch(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (system_id, sheet_name)
);

-- ---------------------------------------------------------------- rulesets

CREATE TABLE IF NOT EXISTS ruleset (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version     TEXT NOT NULL,                   -- e.g. 2026.11.1
  rules       JSONB NOT NULL,                  -- full RuleSet document
  is_active   BOOLEAN NOT NULL DEFAULT FALSE,
  created_by  TEXT,
  change_note TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- At most one active ruleset at a time.
CREATE UNIQUE INDEX IF NOT EXISTS ruleset_one_active ON ruleset (is_active) WHERE is_active;
CREATE INDEX IF NOT EXISTS ruleset_version ON ruleset (version, created_at DESC);

CREATE TABLE IF NOT EXISTS ruleset_audit (
  id          BIGSERIAL PRIMARY KEY,
  ruleset_id  UUID REFERENCES ruleset(id),
  system_id   TEXT,
  rule_id     TEXT,
  field       TEXT,                             -- weight | floor | cap | value
  old_value   TEXT,
  new_value   TEXT,
  actor       TEXT,
  change_note TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ruleset_audit_time ON ruleset_audit (created_at DESC);

-- ---------------------------------------------------------------- scores

-- Each computation is kept, stamped with the ruleset that produced it. Without
-- this stamp a historical score cannot be reproduced or defended.
CREATE TABLE IF NOT EXISTS score_run (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ruleset_id       UUID REFERENCES ruleset(id),
  ruleset_version  TEXT NOT NULL,
  overall_score    INT,                          -- null when nothing ingested
  systems_loaded   INT NOT NULL DEFAULT 0,
  payload          JSONB NOT NULL,               -- full PortScore document
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS score_run_time ON score_run (created_at DESC);

CREATE TABLE IF NOT EXISTS score_system (
  score_run_id UUID NOT NULL REFERENCES score_run(id) ON DELETE CASCADE,
  system_id    TEXT NOT NULL REFERENCES systems(id),
  score        INT,
  headline     TEXT,
  facts        JSONB NOT NULL DEFAULT '{}'::jsonb,
  breakdown    JSONB NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (score_run_id, system_id)
);

-- ---------------------------------------------------------------- insights

DO $$ BEGIN
  CREATE TYPE insight_source AS ENUM ('rule', 'ai');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE insight_kind AS ENUM ('risk', 'opportunity', 'narrative', 'scenario');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS insight (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  score_run_id UUID REFERENCES score_run(id) ON DELETE SET NULL,
  system_id    TEXT REFERENCES systems(id),     -- null = cross-system
  source       insight_source NOT NULL,
  kind         insight_kind   NOT NULL,
  severity     INT,                              -- 1..3 for rule-derived flags
  title        TEXT,
  body         TEXT NOT NULL,
  -- Deterministic provenance: which penalty line or flag produced this.
  rule_id      TEXT,
  -- AI provenance, so an AI claim is auditable and its accuracy measurable.
  ai_model     TEXT,
  ai_prompt    TEXT,
  ai_raw       JSONB,
  -- Human review, kept beside the machine output rather than overwriting it.
  reviewed_by  TEXT,
  review_state TEXT CHECK (review_state IN ('pending', 'accepted', 'rejected', 'amended')),
  review_note  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS insight_run    ON insight (score_run_id);
CREATE INDEX IF NOT EXISTS insight_source ON insight (source, created_at DESC);

-- ---------------------------------------------------------------- alerts

DO $$ BEGIN
  CREATE TYPE alert_state AS ENUM ('open', 'acknowledged', 'resolved', 'suppressed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Alert conditions are data, like the scoring rules, so thresholds can be
-- tuned without a deploy.
CREATE TABLE IF NOT EXISTS alert_rule (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT NOT NULL,
  system_id    TEXT REFERENCES systems(id),     -- null = overall score
  -- What to watch: a derived fact, a system score, the overall score, or any
  -- flag at or above a severity.
  subject      TEXT NOT NULL CHECK (subject IN ('fact', 'system_score', 'overall_score', 'flag_severity')),
  subject_key  TEXT,                             -- fact name when subject='fact'
  operator     TEXT NOT NULL CHECK (operator IN ('gt', 'gte', 'lt', 'lte', 'eq')),
  threshold    NUMERIC NOT NULL,
  severity     INT NOT NULL DEFAULT 2,
  channels     TEXT[] NOT NULL DEFAULT ARRAY['webhook']::TEXT[],
  -- Minimum gap between repeat notifications for the same rule.
  cooldown_sec INT NOT NULL DEFAULT 3600,
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  owner        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alert (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_rule_id UUID REFERENCES alert_rule(id) ON DELETE SET NULL,
  score_run_id  UUID REFERENCES score_run(id) ON DELETE SET NULL,
  system_id     TEXT REFERENCES systems(id),
  severity      INT NOT NULL DEFAULT 2,
  title         TEXT NOT NULL,
  body          TEXT,
  observed      NUMERIC,
  threshold     NUMERIC,
  state         alert_state NOT NULL DEFAULT 'open',
  acknowledged_by TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS alert_open ON alert (state, created_at DESC);

CREATE TABLE IF NOT EXISTS notification (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id   UUID NOT NULL REFERENCES alert(id) ON DELETE CASCADE,
  channel    TEXT NOT NULL,                     -- webhook | email
  target     TEXT,
  status     TEXT NOT NULL DEFAULT 'pending',   -- pending | sent | failed
  attempts   INT  NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_pending ON notification (status, created_at);

-- ---------------------------------------------------------------- ai sessions

CREATE TABLE IF NOT EXISTS ai_conversation (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       TEXT NOT NULL CHECK (kind IN ('chat', 'scenario')),
  actor      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_message (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id UUID NOT NULL REFERENCES ai_conversation(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content         TEXT NOT NULL,
  model           TEXT,
  score_run_id    UUID REFERENCES score_run(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_message_conv ON ai_message (conversation_id, created_at);
