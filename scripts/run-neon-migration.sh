#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMPORT_FILE="${1:-}"

if [[ -z "$IMPORT_FILE" || ! -f "$IMPORT_FILE" ]]; then
  echo "Usage: bash scripts/run-neon-migration.sh /absolute/path/to/routes-agro-neon-import.sql" >&2
  exit 2
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  read -r -s -p "Paste the Neon DIRECT connection string for the migration-test branch: " DATABASE_URL
  echo
  export DATABASE_URL
fi

if [[ "$DATABASE_URL" != *".neon.tech"* ]]; then
  echo "Refusing to continue: DATABASE_URL is not a Neon host." >&2
  exit 2
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "psql is required. On macOS install it with: brew install libpq" >&2
  exit 2
fi

read -r -p "Type migration-test to confirm this is the disposable Neon migration-test branch: " TARGET_CONFIRM
if [[ "$TARGET_CONFIRM" != "migration-test" ]]; then
  echo "Cancelled. No database changes were made." >&2
  exit 2
fi

PSQL=(psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1)

echo "Checking Better Auth schema..."
AUTH_TABLES="$("${PSQL[@]}" -Atq -c "SELECT count(*) FROM (VALUES ('auth.\"user\"'), ('auth.session'), ('auth.account'), ('auth.verification')) AS required(name) WHERE to_regclass(name) IS NOT NULL;")"

if [[ "$AUTH_TABLES" == "0" ]]; then
  echo "Applying 0001_better_auth.sql..."
  "${PSQL[@]}" -f "$ROOT_DIR/db/migrations/0001_better_auth.sql"
elif [[ "$AUTH_TABLES" == "4" ]]; then
  echo "Better Auth tables already exist; skipping 0001."
else
  echo "Refusing to continue: only $AUTH_TABLES of 4 Better Auth tables exist. Inspect the partial schema first." >&2
  exit 3
fi

echo "Applying application schema and reconciliation migrations..."
for migration in \
  0002_app_schema.sql \
  0003_warehouse_dispatch_functions.sql \
  0004_operational_triggers.sql \
  0005_reconcile_import_columns.sql \
  0006_preserve_source_product_id.sql
do
  echo "  -> $migration"
  "${PSQL[@]}" -f "$ROOT_DIR/db/migrations/$migration"
done

echo "Checking that business tables are empty before import..."
EXISTING_ROWS="$("${PSQL[@]}" -Atq -c "
SELECT
  (SELECT count(*) FROM public.farmers) +
  (SELECT count(*) FROM public.farms) +
  (SELECT count(*) FROM public.purchases) +
  (SELECT count(*) FROM public.sorting) +
  (SELECT count(*) FROM public.payments) +
  (SELECT count(*) FROM public.sack_returns) +
  (SELECT count(*) FROM public.sack_payments) +
  (SELECT count(*) FROM public.warehouse_lots) +
  (SELECT count(*) FROM public.purchase_dispatches) +
  (SELECT count(*) FROM public.warehouse_lot_dispatches) +
  (SELECT count(*) FROM public.warehousing) +
  (SELECT count(*) FROM public.profiles) +
  (SELECT count(*) FROM public.user_roles) +
  (SELECT count(*) FROM public.order_sequences) +
  (SELECT count(*) FROM public.warehouse_sequences) +
  (SELECT count(*) FROM public.festival_calendar) +
  (SELECT count(*) FROM public.festival_settings);
")"

if [[ "$EXISTING_ROWS" != "0" ]]; then
  echo "Refusing to import: $EXISTING_ROWS existing business rows were found. No import was started." >&2
  echo "Do not truncate anything; reconcile the existing Neon data first." >&2
  exit 4
fi

echo "Creating the two Better Auth staff accounts with new passwords..."
node "$ROOT_DIR/scripts/bootstrap-neon-auth-users.mjs"

echo "Importing the Supabase business data into Neon..."
"${PSQL[@]}" -f "$IMPORT_FILE"

echo
echo "Post-import verification:"
"${PSQL[@]}" -c "
SELECT 'farmers' AS table_name, count(*) FROM public.farmers
UNION ALL SELECT 'farms', count(*) FROM public.farms
UNION ALL SELECT 'purchases', count(*) FROM public.purchases
UNION ALL SELECT 'sorting', count(*) FROM public.sorting
UNION ALL SELECT 'payments', count(*) FROM public.payments
UNION ALL SELECT 'sack_returns', count(*) FROM public.sack_returns
UNION ALL SELECT 'sack_payments', count(*) FROM public.sack_payments
UNION ALL SELECT 'warehouse_lots', count(*) FROM public.warehouse_lots
UNION ALL SELECT 'purchase_dispatches', count(*) FROM public.purchase_dispatches
UNION ALL SELECT 'profiles', count(*) FROM public.profiles
UNION ALL SELECT 'user_roles', count(*) FROM public.user_roles
ORDER BY table_name;
"

echo "Migration script completed. Keep Supabase production unchanged until application-level reconciliation passes."
