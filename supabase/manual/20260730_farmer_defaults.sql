-- Routes Operations — Farmer master settings (run manually in the Supabase SQL Editor)
-- Adds default rate per kg and delivery/collection charge to farmers.
-- Idempotent: safe to run more than once.

alter table public.farmers add column if not exists default_rate_per_kg numeric;
alter table public.farmers add column if not exists collection_charge numeric not null default 0;

-- Collections already carry farm_id + collection_charge (see 20260729_farms_and_collection_charge.sql).
-- Ensure new records default to a pending payment status.
alter table public.purchases alter column payment_status set default 'pending';
