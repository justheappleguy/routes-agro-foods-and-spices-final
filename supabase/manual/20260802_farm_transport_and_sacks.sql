-- Routes Operations — farm transportation rates + processed sack count
-- Run manually in the Supabase SQL Editor. Idempotent: safe to run more than once.

/* ------------------------- Farm transportation rate ----------------------- */
alter table public.farms add column if not exists transportation_fee numeric;
alter table public.farms alter column transportation_fee set default 1;
update public.farms set transportation_fee = 1 where transportation_fee is null;

alter table public.farmers alter column default_transport_fee set default 1;
update public.farmers set default_transport_fee = 1 where default_transport_fee is null;

/* --------------------------- Collection snapshots ------------------------- */
alter table public.purchases add column if not exists farm_name_snapshot text;
alter table public.purchases add column if not exists transportation_rate_used numeric;
alter table public.purchases add column if not exists transportation_amount numeric;

/* ------------------- Final sack count (Drying & Polishing) ---------------- */
alter table public.purchases add column if not exists total_sacks_used integer;
update public.purchases
   set total_sacks_used = dry_sacks_count
 where total_sacks_used is null and dry_sacks_count is not null;

/* Backfill historic snapshots from the linked farm. */
update public.purchases p
   set farm_name_snapshot = f.name,
       transportation_rate_used = coalesce(p.transportation_rate_used, f.transportation_fee, 1)
  from public.farms f
 where p.farm_id = f.id and p.farm_name_snapshot is null;

update public.purchases
   set transportation_rate_used = 1
 where transportation_rate_used is null;

update public.purchases
   set transportation_amount = coalesce(collection_charge, 0)
 where transportation_amount is null;
