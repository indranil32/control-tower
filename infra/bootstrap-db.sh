#!/usr/bin/env bash
# Creates this application's PostgreSQL login and database on the SHARED server.
#
# ARM cannot create a Postgres role, so this one step is SQL. Run it once before
# the first deployment, from Cloud Shell or anywhere with psql and network access
# to the server.
#
#   export PGPASSWORD='<esgadmin password>'
#   export CTRLTOWER_DB_PASSWORD='<choose a strong password>'
#   ./infra/bootstrap-db.sh <server-fqdn> [admin-login] [db-name] [db-user]
set -euo pipefail

HOST="${1:?Usage: $0 <server-fqdn> [admin-login] [db-name] [db-user]}"
ADMIN="${2:-esgadmin}"
DB="${3:-ctrltower}"
USER="${4:-ctrltower}"
: "${CTRLTOWER_DB_PASSWORD:?Export CTRLTOWER_DB_PASSWORD first (must match the Bicep parameter)}"
: "${PGPASSWORD:?Export PGPASSWORD with the $ADMIN password first}"

echo "Server   : $HOST"
echo "Database : $DB"
echo "Login    : $USER"
echo

# Role first, against the server's default database.
psql "host=$HOST user=$ADMIN dbname=postgres sslmode=require" -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$USER') THEN
    CREATE ROLE $USER LOGIN PASSWORD '$CTRLTOWER_DB_PASSWORD';
    RAISE NOTICE 'created role $USER';
  ELSE
    ALTER ROLE $USER LOGIN PASSWORD '$CTRLTOWER_DB_PASSWORD';
    RAISE NOTICE 'updated password for existing role $USER';
  END IF;
END
\$\$;
SQL

# The database itself is created by Bicep, but create it here too so this script
# works standalone before the first deployment. CREATE DATABASE cannot run in a
# transaction or a DO block, so existence is checked first.
if ! psql "host=$HOST user=$ADMIN dbname=postgres sslmode=require" -tAc \
      "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1; then
  psql "host=$HOST user=$ADMIN dbname=postgres sslmode=require" -v ON_ERROR_STOP=1 \
    -c "CREATE DATABASE $DB OWNER $USER"
  echo "created database $DB"
else
  psql "host=$HOST user=$ADMIN dbname=postgres sslmode=require" -v ON_ERROR_STOP=1 \
    -c "ALTER DATABASE $DB OWNER TO $USER"
  echo "database $DB already exists; ownership confirmed"
fi

# Schema privileges: on PostgreSQL 15+ PUBLIC no longer has CREATE on `public`,
# so the application login needs it explicitly or migrations fail.
psql "host=$HOST user=$ADMIN dbname=$DB sslmode=require" -v ON_ERROR_STOP=1 <<SQL
GRANT ALL ON SCHEMA public TO $USER;
GRANT ALL ON DATABASE $DB TO $USER;
SQL

echo
echo "Done. $USER can now create the schema in $DB on first boot."
echo "Pass the same password to the deployment:"
echo "  export CTRLTOWER_DB_PASSWORD='<the value you just used>'"
