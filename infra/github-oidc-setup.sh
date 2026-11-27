#!/usr/bin/env bash
# Grants THIS repository deploy access using the SAME Azure identity the ESG app
# already uses (the 'esg-github-deploy' Entra app registration).
#
# No new app registration, no new role assignment when deploying into the ESG
# resource group — just one extra federated credential, because OIDC subjects are
# repo-scoped: ESG's credential names repo:indranil32/port-esg and will not match
# a token issued for indranil32/control-tower.
#
# Run this yourself once (Cloud Shell is fine); it needs your Azure identity,
# which CI deliberately does not have.
#
#   ./infra/github-oidc-setup.sh <resource-group> [repo] [environment] [app-display-name]
set -euo pipefail

RG="${1:?Usage: $0 <resource-group> [repo] [environment] [app-display-name]}"
REPO="${2:-indranil32/control-tower}"
ENVN="${3:-azure-dev}"
APP_DISPLAY="${4:-esg-github-deploy}"

SUB=$(az account show --query id -o tsv)
TENANT=$(az account show --query tenantId -o tsv)

APPID=$(az ad app list --display-name "$APP_DISPLAY" --query "[0].appId" -o tsv)
if [ -z "$APPID" ]; then
  echo "Could not find the app registration '$APP_DISPLAY'."
  echo "Either run port-esg/infra/github-oidc-setup.sh first, or pass a different display name."
  exit 1
fi
echo "Reusing app registration '$APP_DISPLAY' ($APPID)"

# ESG federates on the environment subject, so match that shape. Both are added
# because a workflow without an `environment:` emits the ref subject instead.
for SUBJECT in "repo:$REPO:environment:$ENVN" "repo:$REPO:ref:refs/heads/main"; do
  NAME="gh-$(echo "$SUBJECT" | tr ':/' '--')"
  if az ad app federated-credential create --id "$APPID" --parameters "{
      \"name\": \"${NAME:0:120}\",
      \"issuer\": \"https://token.actions.githubusercontent.com\",
      \"subject\": \"$SUBJECT\",
      \"audiences\": [\"api://AzureADTokenExchange\"]
    }" -o none 2>/dev/null; then
    echo "  added federated credential: $SUBJECT"
  else
    echo "  already present:            $SUBJECT"
  fi
done

# Only needed if this deploys to a different resource group than ESG; the
# existing Contributor assignment already covers the ESG group.
SCOPE="/subscriptions/$SUB/resourceGroups/$RG"
az role assignment create --assignee "$APPID" --role Contributor --scope "$SCOPE" -o none 2>/dev/null \
  && echo "Granted Contributor on $RG" \
  || echo "Contributor on $RG already in place"

cat <<SUMMARY

Set these as GitHub Actions *variables* on $REPO
(Settings > Secrets and variables > Actions > Variables) — OIDC needs no secret.
They are the same values port-esg uses:

  AZURE_CLIENT_ID        $APPID
  AZURE_TENANT_ID        $TENANT
  AZURE_SUBSCRIPTION_ID  $SUB
  AZURE_RESOURCE_GROUP   $RG

Also create an Actions environment named '$ENVN' on $REPO.

If azure/login still fails with a subject mismatch, add a credential for the
exact subject the error prints (some repos emit ID-based subject claims).
SUMMARY
