# Neon database migrations

These migrations are being prepared for the `backend-migration` branch only.

## Required order

1. Generate and apply the Better Auth PostgreSQL schema in the `auth` schema, with UUID user IDs. Do not hand-create an approximate Better Auth schema: generate it from the exact pinned Better Auth version/configuration used by the application.
2. Apply `0002_app_schema.sql`. It expects `auth.users(id)` to exist and be UUID-compatible.
3. Apply `0003_warehouse_dispatch_functions.sql`.
4. Apply the remaining business functions and role-aware server authorization before importing production data.

## Important

- Test only on Neon branch `migration-test` first. Never apply to Neon `production` during development.
- These files are not yet a production-ready cutover. The application still needs its Supabase browser queries replaced with authenticated server functions.
- Do not configure the browser with a Neon connection string. The database URL must be a server-only Vercel environment variable (no `VITE_` prefix).
- No Supabase RLS, Supabase JWT functions, Storage policies, Realtime publication, Supabase auth triggers, or seeded Supabase credentials are carried over. Authorization must be enforced in server functions using the Better Auth session and `public.user_roles`.
- Preserve the existing UUIDs in `profiles`, `user_roles`, and business tables when importing. Users will set new passwords through Better Auth; do not import Supabase password hashes.
- Do not replay historical Supabase migrations. Some historical files truncate business tables or seed test records.
- After data import, reconcile against the captured baseline: farmers 280, farms 18, payments 242, purchase_dispatches 38, purchases 1,387, sack_payments 2, sack_returns 5, sorting 13, warehouse_lots 230, order_sequences 71, products 1, profiles 2, settings 1, user_roles 2. The remaining listed app tables had zero rows at backup time.

## Known follow-up work

- Generate Better Auth schema from the exact installed package version and verify its UUID mapping and schema namespace.
- Port/verify receipt number generation, sorting and warehouse sequence functions, warehouse-lot automation trigger/scheduling, and payment aggregation logic.
- Build the server-only Neon/Drizzle connection and role-checked server functions.
- Refactor every route/context/hook that currently queries Supabase directly.
- Replace Supabase Realtime with the existing polling/invalidation fallback or a tested server push mechanism.
- Verify whether the `company-assets` Storage bucket is actually used before deciding whether to migrate its objects.
- Run typecheck, build, workflow regression tests, and record-count/financial reconciliation on the test branch before cutover.
