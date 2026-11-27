# Ports Performance Control Tower

Cross-system performance scoring, scenario planning and strategic chat over a port
authority's systems-of-record data.

Ten source systems feed one deterministic scoring engine. The engine produces a Port
Health Score with a line-by-line breakdown, raises rule-based flags and alerts, and
hands its derived facts to an AI layer for cross-system reasoning. **The AI never
computes a figure** — it reasons over numbers the platform computed.

---

## What it does

| Capability | How |
|---|---|
| **Data entry** | Three channels — manual web form, CSV/Excel upload, inbound API — converging on one validated write path |
| **Scoring** | Configurable penalty rules per system, versioned and audited, with an explainable breakdown |
| **Rule-based insights** | Deterministic flags and alerts, reproducible from data + ruleset |
| **AI-based insights** | Cross-system patterns the rules don't encode, stored with model and prompt for traceability |
| **Alerts & notifications** | Configurable alert rules, webhook and email dispatch, per-rule cooldown |
| **Strategic chat** | Executive Q&A against the current snapshot |
| **Scenario planning** | "What if…" reasoning across all ten systems |

## The ten systems of record

| System | Stands in for | Sheets |
|---|---|---|
| Port Community System | ATLP | Vessel Calls, Cargo Summary, Trade Documents |
| Harbour Master & Marine Ops | ATLP / Marine Ops | Berth Utilisation, Marine Services, Anchorage Queue |
| Terminal Operations | CTOMS | Yard Operations, Crane Productivity, Gate Operations |
| Customs & Trade Facilitation | Risklab / Single Window | Customs Clearance, Inspections |
| Finance & Commercial | ERP | Revenue, Receivables, Budget vs Actual |
| Enterprise Asset Management | IBM Maximo | Asset Register, Maintenance, Asset Performance |
| Health, Safety & Environment | SENYAR | Safety Incidents, Near Misses, Environmental, Permit to Work |
| Customer Experience | CRM | Complaints, SLA Performance |
| Enterprise Risk | GRC | Risk Register, Business Continuity |
| Weather & External Events | Met feed | Weather, External Events |

Every system, sheet and field is declared once in `src/registry/registry.ts`. That one
definition generates the web form, validates uploads and validates API payloads — adding
a parameter is a config change, not three code changes.

---

## Scoring model

```
deduction = min(cap, max(0, factValue − floor) × weight)
score     = clamp(100 − Σ deductions, 0, 100)
overall   = mean(scores of systems with data)
```

Each rule carries a **label** and an **accountable owner**, so a score reads as:

```
PCS — 36 / 100          (ruleset 2026.11.2)
  −32.1   Share of vessel calls delayed    58.3% × 55   Harbour Master
  −24.0   Missing trade documents           4 × 6       Trade Facilitation
  − 8.0   Inspections required              4 × 2       Customs
```

> **The shipped weights are hand-set starting points, not cost-calibrated figures.**
> They exist to be argued with and replaced. Tie each one to something measurable —
> demurrage exposure, cost per delayed vessel-hour, regulatory fine risk — before
> treating the score as a KPI. The owner column is the lever: ask each named owner to
> justify their rule's weight, and you'll quickly find which ones nobody can defend.

Rulesets are versioned; every edit is audited field by field with an actor; every score
run records the ruleset version that produced it. "Why did the score drop eight points on
Tuesday?" is answerable from the record.

---

## Running locally

```bash
docker compose up --build        # app on :8000, Postgres on :5432
```

Or without Docker:

```bash
npm ci
cp .env.example .env             # set DATABASE_URL at minimum
npm run migrate
npm run build && npm start       # API + built SPA on :8000

# frontend with hot reload (proxies /api to :8000)
npm --prefix web install && npm run web:dev
```

The app degrades rather than failing: with no `DATABASE_URL` it runs without persistence;
with no `ANTHROPIC_API_KEY` all scoring, ingestion and alerting work and only the AI
features are disabled. `/api/health` reports exactly which.

### Ingesting data

```bash
# CSV / Excel
curl -F "file=@workbook.xlsx" http://localhost:8000/api/ingest/upload/pcs

# API (source systems)
curl -X POST http://localhost:8000/api/ingest/api/harbour/Anchorage%20Queue \
  -H 'content-type: application/json' -H 'x-ingest-key: <key>' \
  -d '{"rows":[{"Vessel":"MV Example","Waiting Time":210,"Reason for Delay":"Berth congestion"}]}'
```

`replace: true` (default for upload and API) supersedes the sheet; `false` appends. The
web form appends by default.

---

## Deploying to Azure

Mirrors the ESG and TOS platforms: Container Apps, Bicep, GitHub Actions with OIDC
federation (no stored client secret).

```bash
# one-time, run by a human with Azure access (Cloud Shell is fine)
./infra/github-oidc-setup.sh <subscription-id> rg-ctrltower-dev indranil32/control-tower
```

It prints the four GitHub Actions **variables** to set (`AZURE_CLIENT_ID`,
`AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP`) and the first
`az deployment group create` to run. After that, pushes to `main` deploy automatically:
build → scan → push to GHCR → update the Container App → wait healthy → smoke test →
**roll back on failure**.

**Database:** `deployDatabase` defaults to `false` because the Azure trial subscription
refuses a second PostgreSQL flexible server. Set `existingDbHost` to the ESG server and
this app uses its own login and database on it. Flip to `true` on a subscription that
allows another server.

---

## Testing

```bash
npm run lint      # eslint + tsc --noEmit
npm test          # golden-file tests on the scoring engine
```

The scoring tests are golden-file: fixed data in, exact scores and flags out. A typo in a
fact id silently yields `undefined → 0 → the penalty vanishes → the score rises`, and
nothing else would catch it. Date-derived facts are evaluated against a frozen clock so
the expectations don't rot.

Two real defects were caught this way and are now regression-tested:

- `/ready/i` matched `"Not Ready"`, so every unready continuity scenario counted as ready.
- `isWithinDays` treated past dates as inside the window, so permits that expired months
  ago were reported as "expiring within 7 days". Expired and expiring are now separate
  facts with separate severities.

---

## Layout

```
src/
  registry/      field registry — taxonomy as data, drives all three ingest channels
  ingest/        one validated write path (form | upload | api)
  scoring/       the deterministic core: readers, engine, 10 summarizers, aggregation
  rules/         ruleset persistence, versioning, field-level audit
  insights/      rule-based and AI-based, never blended
  alerts/        configurable alert rules, evaluation, scheduler, cooldown
  notify/        webhook + SMTP dispatch, every attempt recorded
  ai/            server-side Anthropic client and prompts
  platform/      config, Postgres pool, migrations
db/              schema + numbered migrations
web/             React 19 + Vite + TypeScript SPA
infra/           Bicep templates and the Azure OIDC bootstrap
test/            golden-file scoring tests + fixtures
```

---

## Known limitations

Tracked honestly rather than discovered later.

| # | Limitation |
|---|---|
| 1 | Penalty weights and caps are hand-set, not calibrated against operational cost. |
| 2 | No authentication enforced yet. `OIDC_ISSUER`/`OIDC_AUDIENCE` are wired into config but no guard is applied — **do not expose publicly with real data**. |
| 3 | Ingest API keys are static strings, not per-system credentials with rotation. |
| 4 | Single tenant. No port/terminal/facility scoping. |
| 5 | Scores are snapshots; no trend analysis or period-over-period comparison yet (`score_run` history is recorded, so the data is there). |
| 6 | AI insights are generated on demand, not scheduled, and are not yet surfaced in the alert pipeline. |
| 7 | SMTP is a minimal implementation (EHLO/STARTTLS/AUTH LOGIN). Uncommon server configurations may need a proper mail library. |
| 8 | The ten summarizers live in one file. Split per domain if it outgrows review — the `(sheets, rules) → summary` contract is already the seam. |
| 9 | `expiredPermits` was added to the HSE ruleset after the defaults shipped; any ruleset exported before 2026.11.2 will lack it and merge from defaults on load. |
| 10 | No row-level edit or delete through the UI. Corrections require re-ingesting the sheet. |
