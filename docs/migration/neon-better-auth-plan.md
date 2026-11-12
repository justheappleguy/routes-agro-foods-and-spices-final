# Neon + Better Auth migration

This migration is being developed on `backend-migration` only. The production Supabase project, production Neon branch, and production Vercel environment must remain unchanged until the test migration passes.

## Target architecture

- Frontend: existing React 19 + TypeScript + Vite + TanStack Start application.
- Hosting/runtime: existing Vercel deployment using the TanStack Start framework integration.
- Database: Neon PostgreSQL, accessed only from server-side code using a server-only pooled connection string.
- Authentication: Better Auth with server-validated sessions and password reset flows.
- Authorization: application roles stored in PostgreSQL and checked in server functions. Never trust client-provided role values.
- Browser: no direct database connection and no database credentials in `VITE_*` variables.

## Migration boundaries

1. Keep Supabase production available and unchanged as the rollback source.
2. Build and test the schema on Neon `migration-test`, not Neon `production`.
3. Convert Supabase-specific dependencies (Auth schema/functions, RLS, Storage, Realtime, RPCs) deliberately; do not run `supabase/full_schema.sql` unchanged on Neon.
4. Refactor all browser-side Supabase queries and mutations behind authenticated server functions before switching the frontend.
5. Preserve existing business calculations and transactional behavior before optimizing or redesigning them.
6. Migrate user identities and roles, but do not migrate Supabase password hashes. All users will establish new passwords through the agreed reset/invitation process.
7. Reconcile row counts and business totals against the captured Supabase baseline before any cutover.
8. Cutover requires explicit user approval after the test plan is complete. Do not merge this branch or change production environment variables automatically.

## Confirmed application data baseline

Read-only counts captured from Supabase before migration:

| Table | Rows |
| --- | ---: |
| farmers | 280 |
| farms | 18 |
| payments | 242 |
| purchase_dispatches | 38 |
| purchases | 1,387 |
| sack_payments | 2 |
| sack_returns | 5 |
| sorting | 13 |
| warehouse_lots | 230 |
| warehousing | 0 |
| festival_calendar | 0 |
| festival_settings | 0 |
| order_sequences | 71 |
| products | 1 |
| profiles | 2 |
| settings | 1 |
| user_roles | 2 |
| warehouse_lot_dispatches | 0 |
| warehouse_sequences | 0 |
| **Total** | **2,292** |

The custom-format Supabase backup was created and its archive listing verified separately. These counts are the reconciliation baseline, not evidence that the Neon test branch has been populated.

## Business logic that must be preserved

- Farmer and farm relationships, including farm-specific transportation fees and collection-charge snapshots.
- Purchase/collection calculations, drying and polishing quantities, sorting/grading charges, and payment allocation.
- Partial and repeated dispatches. Each dispatch event must remain separately represented in `purchase_dispatches`.
- Warehouse lot lifecycle: hold, waiting approval, approved, released/rejected; 15-day hold rule; stock remains visible until actual dispatch/release.
- Warehouse lot dispatch ledger, storage-day charges, pending/paid/partial payment status, and purchase-level dispatched quantities must update atomically.
- Sack balances, returns, sack payments, and the ₹40 default sack rate.
- Sequence/receipt numbering and existing date/time behavior.
- Festival settings and manually overridden festival dates.

The existing SQL functions `sync_warehouse_lots`, `dispatch_purchase_qty`, `dispatch_from_lot`, and `release_warehouse_lot` contain important multi-row business rules. They must be ported and tested as transactional PostgreSQL functions or equivalent server-side transactions; do not replace them with loosely coupled client requests.

## Supabase-specific items to replace

- Supabase Auth sessions, sign-in, password reset, claims middleware, and sign-out.
- Browser Supabase database client and all direct `.from(...)` / `.rpc(...)` usage.
- RLS policies and Supabase role grants with server-enforced authorization and least-privilege database access.
- Supabase Realtime subscriptions. Existing UI already has a 30-second minimum polling fallback; decide per screen whether polling is sufficient after removing Realtime.
- Supabase Storage bucket configuration only if application code actually uses it. A bucket declaration in SQL alone does not prove files are in use.
- Supabase-specific seed-user/auth-schema SQL. Never carry over a seeded/default password.

## Initial repository audit

- The application currently uses Supabase directly from operational screens including dashboard, farmers, purchase, drying, sorting, payments, warehousing, history, sacks, warehouse stock, and warehouse history.
- Server functions currently validate Supabase bearer tokens. Festival server functions also use the Supabase admin client.
- Festival administration is hard-coded to an email in both client and server code; replace this with a server-verified role.
- Vercel is configured with the TanStack Start framework. Keep the current deployment model unless a build/deployment test demonstrates a concrete incompatibility.
- The Supabase consolidated schema references `auth.users`, `auth.uid()`, Supabase roles, Storage, and Realtime publication. It is not a standalone Neon schema.
- Manual SQL files contain changes that must be reconciled with the consolidated schema; treat migrations plus manual SQL as the source history until a complete schema/data comparison proves otherwise.

## Test gates before cutover

- Schema applies cleanly to the Neon test branch.
- All 19 application tables and required indexes/constraints/functions exist.
- Data counts reconcile to the baseline above; additionally compare key totals and sample records.
- Better Auth login, logout, session refresh, password reset, and role restrictions pass.
- Every operational page can read and write through server functions only.
- Payment allocation, partial payments, outstanding balances, sack balances, warehouse calculations, partial dispatches, and receipt sequences pass regression tests.
- No browser bundle or client network request exposes the Neon connection string or a privileged key.
- Production rollback path is documented and tested before cutover.
