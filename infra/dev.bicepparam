using './main.bicep'

param prefix = 'ctrltower'
// The Azure trial refuses a second PostgreSQL flexible server, so dev reuses
// the ESG app's server with its own login and database.
param deployDatabase = false
param existingDbHost = '' // e.g. esg-pg.postgres.database.azure.com
param dbName = 'ctrltower'
param dbAdminUser = 'ctrltower'
param dbAdminPassword = readEnvironmentVariable('DB_ADMIN_PASSWORD', '')
param anthropicApiKey = readEnvironmentVariable('ANTHROPIC_API_KEY', '')
param anthropicModel = 'claude-sonnet-5'
param ingestApiKeys = readEnvironmentVariable('INGEST_API_KEYS', '')
param alertWebhookUrl = readEnvironmentVariable('ALERT_WEBHOOK_URL', '')
param alertEmailTo = readEnvironmentVariable('ALERT_EMAIL_TO', '')
param smtpHost = readEnvironmentVariable('SMTP_HOST', '')
param smtpPassword = readEnvironmentVariable('SMTP_PASSWORD', '')
param minReplicas = 1
param maxReplicas = 2
