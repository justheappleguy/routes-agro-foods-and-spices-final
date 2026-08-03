-- Routes Operations — schema repair + payment summary support
-- Run manually in the Supabase SQL Editor. Idempotent: safe to run more than once.

/* ------------------------------------------------------------------ *
 * 1. Fix "permission denied for function has_role"
 *    user_roles RLS policies call has_role(), so authenticated users
 *    MUST be able to execute it (it is SECURITY DEFINER, so this is safe).
 * ------------------------------------------------------------------ */
do $$ begin
  if exists (select 1 from pg_proc where proname = 'has_role' and pronamespace = 'public'::regnamespace) then
    execute 'grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role';
  end if;
end $$;

grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;

/* ------------------------------------------------------------------ *
 * 2. Farmer master columns used by the app
 * ------------------------------------------------------------------ */
alter table public.farmers add column if not exists whatsapp text;
alter table public.farmers add column if not exists farm_location text;
alter table public.farmers add column if not exists panchayat text;
alter table public.farmers add column if not exists district text;
alter table public.farmers add column if not exists default_rate_per_kg numeric;
alter table public.farmers add column if not exists collection_charge numeric not null default 0;
alter table public.farmers add column if not exists default_transport_fee numeric not null default 1;

/* ------------------------------------------------------------------ *
 * 3. Farms (multi-farm support)
 * ------------------------------------------------------------------ */
create table if not exists public.farms (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references public.farmers(id) on delete cascade,
  name text not null,
  location text,
  panchayat text,
  district text,
  notes text,
  transportation_fee numeric default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.farms add column if not exists transportation_fee numeric default 1;
update public.farms set transportation_fee = 1 where transportation_fee is null;
create index if not exists farms_farmer_id_idx on public.farms(farmer_id);

grant select, insert, update, delete on public.farms to authenticated;
grant all on public.farms to service_role;
alter table public.farms enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='farms' and policyname='Authenticated can read farms') then
    create policy "Authenticated can read farms" on public.farms for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='farms' and policyname='Authenticated can write farms') then
    create policy "Authenticated can write farms" on public.farms for all to authenticated using (true) with check (true);
  end if;
end $$;

/* ------------------------------------------------------------------ *
 * 4. Collection (purchases) columns used by the app
 * ------------------------------------------------------------------ */
alter table public.purchases add column if not exists farm_id uuid references public.farms(id) on delete set null;
alter table public.purchases add column if not exists farm_name_snapshot text;
alter table public.purchases add column if not exists collection_charge numeric not null default 0;
alter table public.purchases add column if not exists transport_fee_per_kg numeric;
alter table public.purchases add column if not exists transportation_rate_used numeric;
alter table public.purchases add column if not exists transportation_amount numeric;
alter table public.purchases add column if not exists own_sacks_count integer;
alter table public.purchases add column if not exists routes_sacks_count integer;
alter table public.purchases add column if not exists total_sacks_used integer;
alter table public.purchases alter column payment_status set default 'pending';

create index if not exists purchases_farm_id_idx on public.purchases(farm_id);
create index if not exists purchases_payment_status_idx on public.purchases(payment_status);

update public.purchases set total_sacks_used = dry_sacks_count
 where total_sacks_used is null and dry_sacks_count is not null;
update public.purchases set transportation_rate_used = 1 where transportation_rate_used is null;
update public.purchases set transportation_amount = coalesce(collection_charge, 0) where transportation_amount is null;

/* Keep pending_amount consistent with totals (repairs legacy rows). */
update public.purchases
   set pending_amount = greatest(0, coalesce(gross_amount,0) - coalesce(amount_paid,0))
 where pending_amount is null
    or pending_amount <> greatest(0, coalesce(gross_amount,0) - coalesce(amount_paid,0));

update public.purchases
   set payment_status = case
     when coalesce(amount_paid,0) <= 0 then 'pending'
     when coalesce(amount_paid,0) >= coalesce(gross_amount,0) and coalesce(gross_amount,0) > 0 then 'paid'
     else 'partial' end
 where payment_status is null
    or payment_status not in ('pending','partial','paid');

/* ------------------------------------------------------------------ *
 * 5. Sorting / warehousing consistency
 * ------------------------------------------------------------------ */
alter table public.sorting add column if not exists pending_amount numeric not null default 0;
alter table public.sorting add column if not exists amount_paid numeric not null default 0;
alter table public.sorting add column if not exists payment_status text not null default 'pending';
update public.sorting
   set pending_amount = greatest(0, coalesce(amount,0) - coalesce(amount_paid,0))
 where pending_amount is null;

alter table public.warehousing add column if not exists pending_amount numeric not null default 0;
alter table public.warehousing add column if not exists amount_received numeric not null default 0;
alter table public.warehousing add column if not exists payment_status text not null default 'pending';
update public.warehousing
   set pending_amount = greatest(0, coalesce(total_amount, warehouse_charge, 0) - coalesce(amount_received,0))
 where pending_amount is null;

/* ------------------------------------------------------------------ *
 * 6. Payments ledger indexes (fast month / farmer aggregation)
 * ------------------------------------------------------------------ */
create index if not exists payments_farmer_idx on public.payments(farmer_id);
create index if not exists payments_date_idx on public.payments(payment_date desc);
create index if not exists payments_direction_idx on public.payments(direction);

/* ------------------------------------------------------------------ *
 * 7. Realtime for live payment calculations
 * ------------------------------------------------------------------ */
do $$
declare t text;
begin
  foreach t in array array['purchases','payments','sorting','warehousing','farmers','farms'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when others then null; end;
  end loop;
end $$;
