#!/usr/bin/env bash
# One-time Azure setup for GitHub Actions deployment via OIDC federation.
#
# Run this yourself once (Cloud Shell is fine) — it needs your Azure identity,
# which CI deliberately does not have. No client secret is ever created; GitHub
# exchanges a short-lived OIDC token instead.
#
#   ./infra/github-oidc-setup.sh <subscription-id> [resource-group] [repo]
set -euo pipefail

SUBSCRIPTION="${1:?Usage: $0 <subscription-id> [resource-group] [owner/repo]}"
RG="${2:-rg-ctrltower-dev}"
REPO="${3:-indranil32/control-tower}"
LOCATION="${LOCATION:-uaenorth}"
APP_NAME="gh-ctrltower-deploy"

echo "Subscription : $SUBSCRIPTION"
echo "Resource grp : $RG ($LOCATION)"
echo "Repository   : $REPO"
echo

az account set --subscription "$SUBSCRIPTION"
az group create --name "$RG" --location "$LOCATION" --output none
echo "Resource group ready."

APP_ID=$(az ad app list --display-name "$APP_NAME" --query "[0].appId" -o tsv)
if [ -z "$APP_ID" ]; then
  APP_ID=$(az ad app create --display-name "$APP_NAME" --query appId -o tsv)
  echo "Created app registration $APP_ID"
else
  echo "Reusing app registration $APP_ID"
fi

az ad sp create --id "$APP_ID" --output none 2>/dev/null || true

# Federated credentials: main branch pushes, and the azure-dev environment.
for SUBJECT in "repo:${REPO}:ref:refs/heads/main" "repo:${REPO}:environment:azure-dev"; do
  NAME="fc-$(echo "$SUBJECT" | tr ':/' '--')"
  az ad app federated-credential create --id "$APP_ID" --parameters "{
    \"name\": \"${NAME:0:120}\",
    \"issuer\": \"https://token.actions.githubusercontent.com\",
    \"subject\": \"${SUBJECT}\",
    \"audiences\": [\"api://AzureADTokenExchange\"]
  }" --output none 2>/dev/null && echo "Federated credential added: $SUBJECT" \
    || echo "Federated credential already present: $SUBJECT"
done

# Contributor on the resource group only — not the subscription.
az role assignment create \
  --assignee "$APP_ID" \
  --role Contributor \
  --scope "/subscriptions/${SUBSCRIPTION}/resourceGroups/${RG}" \
  --output none 2>/dev/null || true

TENANT=$(az account show --query tenantId -o tsv)

cat <<SUMMARY

Done. Add these as GitHub Actions *variables* (Settings > Secrets and variables
> Actions > Variables), not secrets — OIDC needs no secret:

  AZURE_CLIENT_ID        $APP_ID
  AZURE_TENANT_ID        $TENANT
  AZURE_SUBSCRIPTION_ID  $SUBSCRIPTION
  AZURE_RESOURCE_GROUP   $RG

Then create an Actions environment named 'azure-dev' in the repository.

First deployment (creates the Container App and database wiring):

  export DB_ADMIN_PASSWORD='<choose a strong password>'
  export ANTHROPIC_API_KEY='<optional; omit to deploy without AI>'
  az deployment group create -g "$RG" \\
    --template-file infra/main.bicep \\
    --parameters infra/dev.bicepparam

After that, pushes to main deploy automatically.
SUMMARY
