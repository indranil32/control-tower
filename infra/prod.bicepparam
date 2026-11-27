using './main.bicep'

param prefix = 'ctrltower-prod'
param deployDatabase = true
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
param minReplicas = 2
param maxReplicas = 6
