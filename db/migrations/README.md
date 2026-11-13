# Neon database migrations

These migrations are being prepared for the `backend-migration` branch only.

## Better Auth application setup

The branch now contains:
- `src/lib/auth.ts`: Better Auth server instance, PostgreSQL pool isolated to the `auth` search path, UUID ID generation, email/password, and TanStack Start cookie plugin.
- `src/lib/auth-client.ts`: React client.
- `src/routes/api/auth/$.ts`: Better Auth HTTP handler.
- `src/lib/auth.functions.ts`: server-side session and role lookup helpers.

Before building/deploying, run `pnpm install` (or `npm install`) locally and commit the regenerated lockfile(s). Both `pnpm-lock.yaml` and `package-lock.json` are tracked; keep the lockfile for the package manager used by Vercel in sync. Then generate the Better Auth SQL with `npx auth@latest generate --config ./src/lib/auth.ts`, inspect it, and commit it under `db/migrations/0001_better_auth.sql`. Do not run the CLI against Neon production.

Required server-only Vercel environment variables: `DATABASE_URL`, `BETTER_AUTH_SECRET` (at least 32 random characters), `BETTER_AUTH_URL`, and optionally `BETTER_AUTH_TRUSTED_ORIGINS` (comma-separated origins). Never use a `VITE_` prefix for these secrets.

## Required order

1. Configure Better Auth to use PostgreSQL schema `auth`, UUID-formatted IDs (`advanced.database.generateId: "uuid"`), and the TanStack Start cookies plugin. Better Auth's default user table is `auth."user"` when its generated schema is placed in the `auth` namespace; it is not Supabase's `auth.users`.
2. Generate the Better Auth schema using the exact installed package/configuration. Inspect the generated output and confirm its generated user ID column is UUID and that the app foreign keys match it. Save/apply that generated migration before the app schema. Do not hand-write or guess Better Auth's session/account/verification table definitions.
3. Apply `0002_app_schema.sql`. Its app user references are UUID foreign keys to `auth."user"(id)`, matching the generated Better Auth UUID primary key; business-record primary keys remain UUID.
4. Apply `0003_warehouse_dispatch_functions.sql`.
5. Complete the remaining application functions, Better Auth role-aware server authorization, and frontend refactor before importing production data.

## Important

- Test only on Neon branch `migration-test`. Never apply to Neon `production` during development.
- These files are not yet a production-ready cutover. The application still needs its Supabase browser queries replaced with authenticated server functions.
- Do not configure the browser with a Neon connection string. The database URL must be a server-only Vercel environment variable (no `VITE_` prefix).
- No Supabase RLS, Supabase JWT functions, Storage policies, Realtime publication, Supabase auth triggers, or seeded Supabase credentials are carried over. Authorization must be enforced in server functions using the Better Auth session and `public.user_roles`.
- Preserve existing user UUID values as UUIDs in Better Auth's user table, and preserve business UUIDs unchanged. Users will set new passwords through Better Auth; do not import Supabase password hashes.
- Do not replay historical Supabase migrations. Some historical files truncate business tables or seed test records.
- After data import, reconcile against the captured baseline: farmers 280, farms 18, payments 242, purchase_dispatches 38, purchases 1,387, sack_payments 2, sack_returns 5, sorting 13, warehouse_lots 230, order_sequences 71, products 1, profiles 2, settings 1, user_roles 2. The remaining listed app tables had zero rows at backup time.

## Known follow-up work

- Pin Better Auth version, generate its schema with the configured `auth` namespace and UUID string ID strategy, and verify the generated SQL before applying it.
- Port/verify receipt number generation, sorting and warehouse sequence functions, warehouse-lot automation trigger/scheduling, and payment aggregation logic.
- Build the server-only Neon/Drizzle connection and role-checked server functions.
- Refactor every route/context/hook that currently queries Supabase directly.
- Replace Supabase Realtime with the existing polling/invalidation fallback or a tested server push mechanism.
- Verify whether the `company-assets` Storage bucket is actually used before deciding whether to migrate its objects.
- Run typecheck, build, workflow regression tests, and record-count/financial reconciliation on the test branch before cutover.
