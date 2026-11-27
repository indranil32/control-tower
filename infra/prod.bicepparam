using './main.bicep'

// A subscription without the trial's one-environment / one-server limits:
// dedicated Container Apps environment, PostgreSQL server and workspace.
param prefix = 'ctrltower'
param reuseSharedInfra = false
param location = 'uaenorth'
param dbLocation = 'uaenorth'
param image = 'ghcr.io/indranil32/control-tower:latest'
param dbName = 'ctrltower'
param dbUser = 'ctrltower'
param dbPassword = readEnvironmentVariable('CTRLTOWER_DB_PASSWORD', '')
param anthropicApiKey = readEnvironmentVariable('ANTHROPIC_API_KEY', '')
param anthropicModel = 'claude-sonnet-5'
param ingestApiKeys = readEnvironmentVariable('CTRLTOWER_INGEST_KEYS', '')
param alertWebhookUrl = readEnvironmentVariable('ALERT_WEBHOOK_URL', '')
param alertEmailTo = readEnvironmentVariable('ALERT_EMAIL_TO', '')
param smtpHost = readEnvironmentVariable('SMTP_HOST', '')
param smtpPassword = readEnvironmentVariable('SMTP_PASSWORD', '')
param minReplicas = 2
param maxReplicas = 6
