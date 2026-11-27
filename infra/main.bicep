// Ports Performance Control Tower — Azure infrastructure
//
// Deploys to Azure Container Apps, mirroring the ESG and TOS platforms.
//
// Database: the Azure trial subscription refuses a second PostgreSQL flexible
// server, so by default this reuses the existing ESG server with its own login
// and database. Set deployDatabase=true on a subscription that allows another
// server, or point existingDbHost at whichever server should host it.

@description('Short prefix for resource names.')
param prefix string = 'ctrltower'

@description('Primary region. Defaults to the resource group location.')
param location string = resourceGroup().location

@description('Container image to deploy. CI overrides this per commit.')
param image string = 'mcr.microsoft.com/k8se/quickstart:latest'

@description('Provision a dedicated PostgreSQL flexible server. False reuses an existing one.')
param deployDatabase bool = false

@description('FQDN of the PostgreSQL server to reuse when deployDatabase is false.')
param existingDbHost string = ''

@description('Database name for this application.')
param dbName string = 'ctrltower'

@description('Administrator login for the application database.')
param dbAdminUser string = 'ctrltower'

@secure()
@description('Administrator password for the application database.')
param dbAdminPassword string

@secure()
@description('Anthropic API key. Leave empty to deploy with AI features disabled.')
param anthropicApiKey string = ''

@description('Model identifier used for AI insights, chat and scenarios.')
param anthropicModel string = 'claude-sonnet-5'

@secure()
@description('Comma-separated keys accepted on the inbound ingestion API.')
param ingestApiKeys string = ''

@description('Outbound webhook for alert notifications.')
param alertWebhookUrl string = ''

@description('Comma-separated alert email recipients.')
param alertEmailTo string = ''

@secure()
@description('SMTP password for alert email.')
param smtpPassword string = ''

@description('SMTP host for alert email. Empty disables the email channel.')
param smtpHost string = ''

@description('Minimum and maximum container replicas.')
param minReplicas int = 1
param maxReplicas int = 3

var tags = {
  application: 'ports-performance-control-tower'
  managedBy: 'bicep'
}

// ---------------------------------------------------------------- observability

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${prefix}-logs'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

// ---------------------------------------------------------------- database

resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = if (deployDatabase) {
  name: '${prefix}-pg'
  location: location
  tags: tags
  sku: {
    name: 'Standard_B1ms'
    tier: 'Burstable'
  }
  properties: {
    version: '16'
    administratorLogin: dbAdminUser
    administratorLoginPassword: dbAdminPassword
    storage: { storageSizeGB: 32 }
    backup: { backupRetentionDays: 7, geoRedundantBackup: 'Disabled' }
    highAvailability: { mode: 'Disabled' }
  }
}

resource pgDb 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = if (deployDatabase) {
  parent: pg
  name: dbName
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}

// Container Apps egress IPs are not fixed, so Azure-services access is allowed
// rather than a per-IP rule. TLS is enforced by the service.
resource pgFirewall 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = if (deployDatabase) {
  parent: pg
  name: 'allow-azure-services'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

var dbHost = deployDatabase ? pg.properties.fullyQualifiedDomainName : existingDbHost
var databaseUrl = 'postgresql://${dbAdminUser}:${dbAdminPassword}@${dbHost}:5432/${dbName}?sslmode=require'

// ---------------------------------------------------------------- container app

resource env 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${prefix}-env'
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${prefix}-app'
  location: location
  tags: tags
  identity: { type: 'SystemAssigned' }
  properties: {
    managedEnvironmentId: env.id
    configuration: {
      ingress: {
        external: true
        targetPort: 8000
        transport: 'auto'
        allowInsecure: false
      }
      secrets: [
        { name: 'database-url', value: databaseUrl }
        { name: 'anthropic-api-key', value: anthropicApiKey }
        { name: 'ingest-api-keys', value: ingestApiKeys }
        { name: 'smtp-password', value: smtpPassword }
      ]
    }
    template: {
      containers: [
        {
          name: 'app'
          image: image
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'NODE_ENV', value: 'production' }
            { name: 'PORT', value: '8000' }
            { name: 'APP_TZ', value: 'Asia/Dubai' }
            { name: 'DATABASE_URL', secretRef: 'database-url' }
            { name: 'ANTHROPIC_API_KEY', secretRef: 'anthropic-api-key' }
            { name: 'ANTHROPIC_MODEL', value: anthropicModel }
            { name: 'INGEST_API_KEYS', secretRef: 'ingest-api-keys' }
            { name: 'ALERT_INTERVAL_SEC', value: '300' }
            { name: 'ALERT_WEBHOOK_URL', value: alertWebhookUrl }
            { name: 'ALERT_EMAIL_TO', value: alertEmailTo }
            { name: 'SMTP_HOST', value: smtpHost }
            { name: 'SMTP_PASSWORD', secretRef: 'smtp-password' }
          ]
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/api/health', port: 8000 }
              // Generous: the first migration runs in the background, but a cold
              // database can still be slow to accept connections.
              initialDelaySeconds: 10
              periodSeconds: 10
              failureThreshold: 30
            }
            {
              type: 'Liveness'
              httpGet: { path: '/api/health', port: 8000 }
              periodSeconds: 30
              failureThreshold: 3
            }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
        rules: [
          {
            name: 'http-scale'
            http: { metadata: { concurrentRequests: '40' } }
          }
        ]
      }
    }
  }
}

output appFqdn string = app.properties.configuration.ingress.fqdn
output appName string = app.name
output databaseHost string = dbHost
output logWorkspace string = logs.name
