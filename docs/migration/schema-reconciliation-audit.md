# Supabase-to-Neon schema reconciliation audit

Status: audit only. No SQL in this folder has been executed against Neon.

## Why the Supabase schema cannot be copied directly

`supabase/full_schema.sql` is not a standalone PostgreSQL schema. It depends on Supabase-managed objects:

- `auth.users`, `auth.uid()`, `auth.jwt()`, and the Supabase Auth trigger lifecycle.
- Supabase database roles `authenticated`, `anon`, and `service_role`.
- RLS policies whose expressions depend on Supabase JWT helper functions.
- `storage.buckets`, `storage.objects`, and `supabase_realtime` publication.
- A seeded Auth user and password hash, which must not be copied into Better Auth.

A Neon conversion must define the Better Auth user/session/account/verification tables and choose a compatible ID strategy before creating application foreign keys. This is especially important because the existing application schema uses UUID user references (`profiles.id`, `user_roles.user_id`, `farmers.created_by`, `purchases.staff_id`, `sorting.created_by`, `payments.created_by`, `warehousing.created_by`). Better Auth's standard user ID is a string. Do not silently cast or replace these IDs: either configure a UUID-compatible Better Auth ID strategy and verify it end-to-end, or introduce a deliberate mapping table and preserve the original UUIDs.

## Confirmed differences between the consolidated schema and manual SQL

The consolidated file is missing later operational changes. The manual SQL files must be reconciled into the final schema:

| Area | Later changes to include |
| --- | --- |
| Farmers | `default_rate_per_kg`, `collection_charge`, `default_transport_fee`, and the operational farmer fields |
| Farms | multi-farm relation, unique farmer/name index, `transportation_fee` default 1 |
| Purchases | `farm_id`, farm name snapshot, collection/transport fee snapshots, own/routes/total sack counts, `dispatched_qty_kg`, first/last dispatch dates |
| Sack ledger | `sack_returns`, `sack_payments` |
| Warehouse lots | `warehouse_lots` lifecycle, hold period, approvals, weights, charge/payment state |
| Warehouse dispatch ledger | `warehouse_lot_dispatches` |
| Purchase dispatch ledger | `purchase_dispatches`, one row per dispatch event |
| Festival | `festival_settings`, `festival_calendar` |
| Numeric precision | explicit numeric money/rate/weight columns, preserving decimal values |
| Sequences | `order_sequences` and `warehouse_sequences` |

The existing consolidated schema already contains the core tables `farmers`, `products`, `purchases`, `sorting`, `payments`, `warehousing`, `settings`, `profiles`, `user_roles`, and the two sequence tables. The later manual scripts extend this base.

## Historical SQL that must NOT be replayed

The migration history is not a safe ordered import script for a populated target:

1. `supabase/migrations/20260714170011_0971e128-77ac-4ffd-8361-b92c55a8d130.sql` contains TRUNCATE statements for payments, sorting, purchases, and farmers. Never replay this against the target.
2. Historical migrations include hard-coded Supabase Auth user inserts/password resets. Do not port the seeded password, auth identities, or password hashes.
3. Some migrations seed sample farmer/purchase records. Do not run those seed inserts against production data.
4. Manual SQL files are repeated/idempotent patches, not a clean schema baseline. Reconcile their final intended definitions rather than replaying them blindly.

## Business-critical SQL to port and regression test

The final schema must preserve the latest definitions of:

- `generate_order_no` and purchase order-number trigger.
- `generate_warehouse_entry_no` and warehousing trigger.
- `purchases_autoderive_payment_status`.
- `sync_warehouse_lots`.
- `dispatch_purchase_qty`.
- `dispatch_from_lot`.
- `release_warehouse_lot`.
- Warehouse-lot approval/status synchronization trigger.
- All update timestamp triggers and relevant indexes/unique constraints.

These routines contain transactional operations. Keep their writes atomic and test concurrency/over-dispatch rejection. Do not replace them with separate browser requests.

## Important schema observations requiring validation against live backup

- `warehouse_lots` is populated (230 rows); it is the active stock model. `warehousing` has zero rows in the captured baseline but remains an application table and should be retained.
- `purchase_dispatches` has 38 rows; preserve every dispatch event, including partial/repeated dispatches.
- `warehouse_lot_dispatches` and `warehouse_sequences` had zero rows in the captured baseline, but the table/function definitions still matter.
- `festival_settings` and `festival_calendar` were empty at capture time; their schema and seed configuration are still used by the application.
- The consolidated schema declares a `company-assets` Supabase Storage bucket. Repository search must confirm whether any application feature actually reads/writes it before deciding whether file migration is required.
- The consolidated schema's purchase payment trigger derives `pending_amount` from `gross_amount`, while later manual logic and application workflows may use `final_amount` or payment-ledger totals. Verify the actual app calculation before changing this trigger; do not "correct" it based on column names alone.
- The dispatch ledger functions changed across multiple manual files. The latest version is in `20260814_dispatch_ledger.sql`; preserve its event-ledger behavior and verify edge cases with representative data.

## Proposed safe build sequence

1. Agree and implement the Better Auth ID mapping strategy.
2. Create a clean, ordered Neon schema baseline with no Supabase-specific schemas, roles, RLS policies, Storage, Realtime, seed users, or destructive data statements.
3. Port the final application table definitions and business functions from the consolidated schema plus manual patches.
4. Apply schema only to Neon `migration-test`; inspect constraints, triggers, indexes, and functions.
5. Import application data from the verified custom-format backup with explicit table/column mapping, excluding Supabase-managed schemas and password hashes.
6. Reconcile row counts (2,292 app rows at the captured baseline) and compare operational totals.
7. Only then begin Better Auth integration and browser-to-server query refactoring.

## Authentication ID decision (verified)

Decision: preserve UUID IDs.

The current Better Auth documentation supports `advanced.database.generateId: "uuid"` for UUID primary keys. Better Auth's Drizzle adapter supports PostgreSQL and a custom schema namespace. This provides a supported route to retain the existing UUID identity values and maintain the current UUID foreign-key relationships.

Implementation direction:
- Use Better Auth with the Drizzle PostgreSQL adapter.
- Use UUID ID generation for Better Auth records.
- Keep the auth tables in a dedicated `auth` schema and explicitly map the Better Auth user model to `auth.users` (the existing application foreign keys target `auth.users(id)`).
- Keep `profiles` and `user_roles` in `public`, referencing `auth.users(id)`.
- Validate Better Auth's generated schema and actual create-user/sign-in/session flows against Neon `migration-test` before importing application data.
- Do not migrate Supabase password hashes; create user identities and have each user set a new password as previously agreed.
- Do not carry over Supabase's seeded auth user or any hard-coded password.

This is an implementation direction, not yet a tested deployment. Confirm the exact Better Auth version and generated SQL in the repository before applying it.

## Remaining implementation checks

- The repo currently has no Better Auth or Drizzle dependency. Add dependencies only on `backend-migration`.
- The exact Better Auth model names and Drizzle schema mapping must be checked against the pinned package version and generated schema.
- Neon connection pooling and the selected Node/Vercel driver must be tested in the deployed server-function runtime.
- Do not assume the Neon project contains Supabase data; `migration-test` is currently a clone of the Neon production branch, not a Supabase restore.
