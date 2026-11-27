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
| **Data entry** | Three channels — manual web form, CSV/.xlsx upload, inbound API — converging on one validated write path |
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
# .xlsx (every recognised sheet) or .csv (one sheet, named or inferred)
curl -F "file=@workbook.xlsx" http://localhost:8000/api/ingest/upload/pcs
curl -F "file=@anchorage.csv" -F "sheetName=Anchorage Queue" \
  http://localhost:8000/api/ingest/upload/harbour

# API (source systems)
curl -X POST http://localhost:8000/api/ingest/api/harbour/Anchorage%20Queue \
  -H 'content-type: application/json' -H 'x-ingest-key: <key>' \
  -d '{"rows":[{"Vessel":"MV Example","Waiting Time":210,"Reason for Delay":"Berth congestion"}]}'
```

`replace: true` (default for upload and API) supersedes the sheet; `false` appends. The
web form appends by default.

---

## Deploying to Azure

Deploys alongside the ESG platform on the same trial subscription, **reusing its Azure
identity**. Container Apps, Bicep, GitHub Actions with OIDC — same pattern as
[port-esg](https://github.com/indranil32/port-esg) and TOS.

### Why three steps and not one

OIDC subjects are **repo-scoped**. ESG's federated credential names
`repo:indranil32/port-esg:environment:azure-dev`, so it will not authenticate a token
issued for `indranil32/control-tower`. The app registration, tenant, subscription and
resource group are all shared; only one extra federated credential is needed.

Each step below needs your Azure identity, which CI deliberately does not have.

```bash
# 1. Let this repo use ESG's existing identity (adds a federated credential only)
./infra/github-oidc-setup.sh <esg-resource-group>

# 2. Create this app's login and database on the SHARED PostgreSQL server
export PGPASSWORD='<esgadmin password>'
export CTRLTOWER_DB_PASSWORD='<choose a strong password>'
./infra/bootstrap-db.sh psql-esgdev-<uniq>-uksouth.postgres.database.azure.com

# 3. First deployment (creates the container app)
export ANTHROPIC_API_KEY='<optional; omit to deploy without AI>'
export CTRLTOWER_INGEST_KEYS='<optional; needed for inbound API ingestion>'
az deployment group create -g <esg-resource-group> \
  --template-file infra/main.bicep --parameters infra/dev.bicepparam
```

Step 1 prints the four GitHub Actions **variables** to set on this repo — the same values
port-esg uses. Also create an Actions environment named `azure-dev`, matching the
federated credential subject.

After that, pushes to `main` deploy automatically: build → scan → push to GHCR → update
the container app → wait healthy → smoke test → **roll back on failure**.

### Sharing the trial subscription

The trial imposes two limits that the template works within:

| Limit | How this handles it |
|---|---|
| One Container Apps managed environment | References ESG's (`cae-esgdev-<uniq>`) instead of creating a second |
| A second PostgreSQL flexible server is refused | Creates its own **database and login** on ESG's server — the approach TOS takes |

Shared resource names are derived with the same `uniqueString(resourceGroup().id)`
expression ESG uses, so **deploy into the ESG resource group** and they resolve with
nothing hardcoded. `sharedPrefix` must match ESG's `prefix` (`esgdev`).

Set `reuseSharedInfra = false` (see `infra/prod.bicepparam`) on a subscription without
those limits to get a dedicated environment, server and workspace.

### ⚠️ If you share the resource group, fix port-esg's deploy job

port-esg's workflow resolves its target with:

```yaml
APP=$(az containerapp list -g "$RG" --query "[0].name" -o tsv)
```

With two container apps in one group, `[0]` is **whichever Azure returns first** — so the
ESG pipeline can deploy the ESG image onto the Control Tower app, or vice versa. This
repo resolves by name instead:

```yaml
APP=$(az containerapp list -g "$RG" \
        --query "[?starts_with(name, 'ca-ctrltower-')].name | [0]" -o tsv)
```

Apply the equivalent filter (`ca-esgdev-`) to port-esg before the first shared-group
deployment. Until then, deploy Control Tower to its own resource group — pass that group
to step 1 so the Contributor assignment is created for it.

### Pipelines

| Workflow | Jobs |
|---|---|
| `ci-cd.yml` | lint + typecheck + unit tests + migration idempotency + API smoke · web build · security scans · image build + scan · deploy + smoke + rollback |
| `codeql.yml` | CodeQL static analysis, on push and weekly |

Security gates match ESG's: dependency audit, gitleaks, Trivy (filesystem, IaC and
image), and a Bicep build. The API smoke step in CI boots the service against a real
Postgres, runs migrations twice to prove idempotency, and asserts that an unauthenticated
ingestion POST is refused with 401.

## Testing

```bash
npm run lint      # eslint + tsc --noEmit
npm test          # golden-file tests on the scoring engine
```

55 tests across two suites.

**Scoring** tests are golden-file: fixed data in, exact scores and flags out. A typo in a
fact id silently yields `undefined → 0 → the penalty vanishes → the score rises`, and
nothing else would catch it. Date-derived facts are evaluated against a frozen clock so
the expectations don't rot.

**Ingestion and registry** tests cover the validator every channel passes through, plus a
cross-module invariant: every sheet declared in the registry must be discoverable by the
scoring layer's `findSheet`. Rename a sheet in one place and not the other and scoring
returns `null` for that whole system — the score rises and nothing complains.

### Coverage gating

Gated per path, because one global number would either gate nothing or force hollow
controller tests written only to move a percentage.

| Path | Threshold | Actual |
|---|---|---|
| `src/scoring/` | 85% lines | ~90% |
| `src/ingest/validate.ts` | 85% lines | ~88% |
| `src/registry/registry.ts` | 95% lines | 100% |
| everything else | 12% lines | ~15% |

`engine.ts`, `rules.ts`, `aggregate.ts`, `readers.ts` and `registry.ts` are at 100% lines;
`summarizers.ts` is at 94%. Note Jest **excludes path-gated files from the global
bucket**, so that 12% floor covers only the database-backed service layer — it is a
regression floor on untested code, not a standard that was lowered. Controllers and the
DB plumbing are excluded from collection and covered instead by the CI smoke step, which
boots the API against a real Postgres, runs migrations twice, ingests through the API and
asserts an unauthenticated write is refused.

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

Tracked honestly rather than discovered later. Actionable items are filed as
[GitHub issues](https://github.com/indranil32/control-tower/issues); the rest are
recorded decisions.

| # | Limitation | Issue |
|---|---|---|
| 1 | Penalty weights and caps are hand-set, not calibrated against operational cost. | [#4](https://github.com/indranil32/control-tower/issues/4) |
| 2 | No authentication enforced yet. `OIDC_ISSUER`/`OIDC_AUDIENCE` are wired into config but no guard is applied — **do not expose publicly with real data**. ESG already federates Entra SSO; wiring the same app registration here is the natural next step. | **[#1](https://github.com/indranil32/control-tower/issues/1)** |
| 3 | Ingest API keys are static strings, not per-system credentials with rotation. | [#2](https://github.com/indranil32/control-tower/issues/2) |
| 4 | Single tenant. No port/terminal/facility scoping. | [#10](https://github.com/indranil32/control-tower/issues/10) |
| 5 | Scores are snapshots; no trend analysis or period-over-period comparison yet (`score_run` history is recorded, so the data is there). | [#6](https://github.com/indranil32/control-tower/issues/6) |
| 6 | AI insights are generated on demand, not scheduled, and are not yet surfaced in the alert pipeline. | [#7](https://github.com/indranil32/control-tower/issues/7) |
| 7 | SMTP is a minimal implementation (EHLO/STARTTLS/AUTH LOGIN). Dot-stuffing and multi-packet replies are now handled correctly; `AUTH PLAIN`/`XOAUTH2`, attachments and HTML bodies are not. | [#8](https://github.com/indranil32/control-tower/issues/8) |
| 8 | The ten summarizers live in one file. Split per domain if it outgrows review — the `(sheets, rules) → summary` contract is already the seam. | [#11](https://github.com/indranil32/control-tower/issues/11) |
| 9 | `expiredPermits` was added to the HSE ruleset after the defaults shipped; any ruleset exported before 2026.11.2 will lack it and merge from defaults on load. | — |
| 10 | No row-level edit or delete through the UI. Corrections require re-ingesting the sheet. | [#9](https://github.com/indranil32/control-tower/issues/9) |
| 11 | Sharing ESG's PostgreSQL server means a noisy-neighbour and blast-radius coupling between the two applications. Acceptable on a trial; separate servers before production. | [#5](https://github.com/indranil32/control-tower/issues/5) |
| 12 | The PostgreSQL host is composed as `<server-name>.postgres.database.azure.com` rather than read from the resource, because ARM does not reliably short-circuit `reference()` inside `if()`. Use `dbHostOverride` for a non-standard FQDN or a sovereign cloud. | — |
| 13 | Legacy `.xls` (BIFF) is not supported — only `.xlsx` and `.csv`. The npm `xlsx` package, which reads BIFF, carries unfixed prototype-pollution and ReDoS advisories, and this parses user-uploaded files. ExcelJS is used instead. Re-save `.xls` as `.xlsx`. | — |
| 14 | ExcelJS pulls a transitive `uuid` with two **moderate** advisories. The CI gate is set at `high`, so this passes; it is a known accepted risk, not an unnoticed one. | [#12](https://github.com/indranil32/control-tower/issues/12) |
| 15 | No integration tests over the database-backed services (ingest, rules, alerts, insights, notify) or the HTTP controllers. The CI smoke step covers the happy path and the 401; everything else in that layer is unverified. This is the largest remaining test gap. | **[#3](https://github.com/indranil32/control-tower/issues/3)** |
