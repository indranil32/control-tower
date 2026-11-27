// Ports Performance Control Tower — Azure infrastructure
//
// Deploys alongside the ESG platform on the same trial subscription, reusing
// its shared infrastructure. The trial imposes two constraints that shape this
// template:
//
//   1. Only ONE Container Apps managed environment is permitted, so this
//      references the ESG environment rather than creating a second.
//   2. A second PostgreSQL flexible server is refused, so this creates its own
//      DATABASE on the ESG server (the same approach the TOS deployment takes).
//
// Deploy into the SAME resource group as ESG. The shared resource names are
// derived with the identical uniqueString(resourceGroup().id) expression ESG
// uses, so nothing is hardcoded and the names resolve automatically.
//
// Set reuseSharedInfra = false on a subscription without those limits to get a
// dedicated environment, Postgres server and Log Analytics workspace.

@description('Prefix for this application\'s own resources.')
param prefix string = 'ctrltower'

@description('Prefix the ESG deployment used. Shared resource names are derived from it.')
param sharedPrefix string = 'esgdev'

@description('Reuse the ESG Container Apps environment and PostgreSQL server (required on the trial).')
param reuseSharedInfra bool = true

@description('Region for the container app. Must match the shared environment when reusing it.')
param location string = 'centralindia'

@description('Region of the PostgreSQL server. ESG placed it in uksouth; the trial restricts some regions.')
param dbLocation string = 'uksouth'

@description('Container image to deploy. CI overrides this per commit.')
param image string = 'ghcr.io/indranil32/control-tower:latest'

@description('Database name for this application on the shared server.')
param dbName string = 'ctrltower'

@description('Login this application uses. Created by infra/bootstrap-db.sh, not by ARM.')
param dbUser string = 'ctrltower'

@secure()
@description('Password for dbUser. Must match what bootstrap-db.sh set.')
param dbPassword string

@description('PostgreSQL hostname suffix. Change only for a sovereign cloud.')
param dbHostSuffix string = '.postgres.database.azure.com'

@description('Explicit PostgreSQL FQDN. Overrides the composed name when the server does not follow the convention.')
param dbHostOverride string = ''

@secure()
@description('Anthropic API key. Empty deploys with AI features disabled and everything else working.')
param anthropicApiKey string = ''

@description('Model identifier for AI insights, chat and scenarios.')
param anthropicModel string = 'claude-sonnet-5'

@secure()
@description('Comma-separated keys accepted on the inbound ingestion API.')
param ingestApiKeys string = ''

@description('Outbound webhook for alert notifications.')
param alertWebhookUrl string = ''

@description('Comma-separated alert email recipients.')
param alertEmailTo string = ''

@description('SMTP host for alert email. Empty disables the email channel.')
param smtpHost string = ''

@secure()
@description('SMTP password for alert email.')
param smtpPassword string = ''

param minReplicas int = 0
@description('1 keeps a trial cheap and predictable.')
param maxReplicas int = 1

var uniq = uniqueString(resourceGroup().id)
var tags = {
  application: 'ports-performance-control-tower'
  managedBy: 'bicep'
}

// ---------------------------------------------------------------- shared infra

// Resource names follow the same convention as port-esg/infra/main.bicep, so
// they resolve automatically when deployed into the ESG resource group.
var sharedEnvName = 'cae-${sharedPrefix}-${uniq}'
var pgServerName = reuseSharedInfra
  ? 'psql-${sharedPrefix}-${uniq}-${dbLocation}'
  : 'psql-${prefix}-${uniq}-${dbLocation}'

// This application's own database on the shared server, declared with the
// flattened child name so no parent resource has to be referenced.
//
// Deliberately NOT using `existing` + reference() for the server: ARM does not
// reliably short-circuit reference() inside if(), so a template that reads the
// FQDN of the branch it is not deploying can fail at deploy time with
// "resource not found". The host is composed from the name instead, and
// dbHostOverride is there for anything non-standard.
resource sharedDb 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = if (reuseSharedInfra) {
  // Flattened name is intentional — see the note above. Do not convert to `parent:`.
  #disable-next-line use-parent-property
  name: '${pgServerName}/${dbName}'
}

// ---------------------------------------------------------------- dedicated infra

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = if (!reuseSharedInfra) {
  name: 'log-${prefix}-${uniq}'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource ownEnv 'Microsoft.App/managedEnvironments@2024-03-01' = if (!reuseSharedInfra) {
  name: 'cae-${prefix}-${uniq}'
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs!.properties.customerId
        sharedKey: logs!.listKeys().primarySharedKey
      }
    }
  }
}

resource ownPg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = if (!reuseSharedInfra) {
  name: pgServerName
  location: dbLocation
  tags: tags
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  properties: {
    version: '16'
    administratorLogin: dbUser
    administratorLoginPassword: dbPassword
    storage: { storageSizeGB: 32 }
    backup: { backupRetentionDays: 7, geoRedundantBackup: 'Disabled' }
    highAvailability: { mode: 'Disabled' }
  }
}

resource ownDb 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = if (!reuseSharedInfra) {
  #disable-next-line use-parent-property
  name: '${pgServerName}/${dbName}'
  dependsOn: [ownPg]
}

// Container Apps egress IPs are not fixed, so Azure-services access is allowed
// rather than a per-IP rule. TLS is enforced by the service. The shared server
// already carries this rule from the ESG deployment.
resource ownPgFirewall 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = if (!reuseSharedInfra) {
  #disable-next-line use-parent-property
  name: '${pgServerName}/AllowAzureServices'
  properties: { startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }
  dependsOn: [ownPg]
}

// ---------------------------------------------------------------- container app

var envId = reuseSharedInfra
  ? resourceId('Microsoft.App/managedEnvironments', sharedEnvName)
  : ownEnv!.id
var dbHost = empty(dbHostOverride) ? '${pgServerName}${dbHostSuffix}' : dbHostOverride
var databaseUrl = 'postgresql://${dbUser}:${uriComponent(dbPassword)}@${dbHost}:5432/${dbName}?sslmode=require'

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  // Deterministic and distinct from ESG's ca-esgdev-* app, so each pipeline can
  // resolve its own target by name instead of taking the first in the group.
  name: 'ca-${prefix}-${uniq}'
  location: location
  tags: tags
  identity: { type: 'SystemAssigned' }
  dependsOn: reuseSharedInfra ? [sharedDb] : [ownDb, ownPgFirewall]
  properties: {
    managedEnvironmentId: envId
    configuration: {
      ingress: {
        external: true
        targetPort: 8000
        transport: 'auto'
        allowInsecure: false
      }
      secrets: [
        // Composed from the @secure() dbPassword; the linter cannot trace that.
        #disable-next-line use-secure-value-for-secure-inputs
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
              // Generous: migrations run in the background on boot, but a cold
              // Burstable database can still be slow to accept connections.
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
          { name: 'http-scale', http: { metadata: { concurrentRequests: '40' } } }
        ]
      }
    }
  }
}

output appName string = app.name
output appUrl string = 'https://${app.properties.configuration.ingress.fqdn}'
output postgresServer string = dbHost
output databaseName string = dbName
output sharedInfraReused bool = reuseSharedInfra
