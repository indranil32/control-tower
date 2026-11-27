using './main.bicep'

// Trial / personal subscription, deployed into the SAME resource group as the
// ESG app. Synthetic data only.
param prefix = 'ctrltower'

// Must match port-esg/infra/dev.bicepparam's prefix — the shared Container Apps
// environment and PostgreSQL server names are derived from it.
param sharedPrefix = 'esgdev'
param reuseSharedInfra = true

param location = 'centralindia'   // matches the shared Container Apps environment
param dbLocation = 'uksouth'      // matches where ESG placed PostgreSQL

param image = 'ghcr.io/indranil32/control-tower:latest'
param dbName = 'ctrltower'
param dbUser = 'ctrltower'

// Secrets are never stored here. Export these before deploying:
//   CTRLTOWER_DB_PASSWORD  (same value infra/bootstrap-db.sh set)
//   ANTHROPIC_API_KEY      (optional; omit to deploy without AI features)
//   CTRLTOWER_INGEST_KEYS  (optional; required for inbound API ingestion)
param dbPassword = readEnvironmentVariable('CTRLTOWER_DB_PASSWORD', '')
param anthropicApiKey = readEnvironmentVariable('ANTHROPIC_API_KEY', '')
param anthropicModel = 'claude-sonnet-5'
param ingestApiKeys = readEnvironmentVariable('CTRLTOWER_INGEST_KEYS', '')

param alertWebhookUrl = readEnvironmentVariable('ALERT_WEBHOOK_URL', '')
param alertEmailTo = readEnvironmentVariable('ALERT_EMAIL_TO', '')
param smtpHost = readEnvironmentVariable('SMTP_HOST', '')
param smtpPassword = readEnvironmentVariable('SMTP_PASSWORD', '')

param minReplicas = 0   // scales to zero between demos on the trial
param maxReplicas = 1
