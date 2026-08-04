-- Routes Agro Foods & Spices — RUN THIS ONE FILE.
-- It re-applies every pending change (sacks, transport, schema repair) and then
-- installs the Automatic Warehousing Management System.
-- Fully idempotent: safe to run more than once.

/* ==================================================================== *
 * 0. Permissions repair — "permission denied for function has_role"
 * ==================================================================== */
do $$ begin
  if exists (select 1 from pg_proc where proname = 'has_role' and pronamespace = 'public'::regnamespace) then
    execute 'grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role';
  end if;
end $$;

grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;

/* ==================================================================== *
 * 1. Farmer / farm master columns
 * ==================================================================== */
alter table public.farmers add column if not exists whatsapp text;
alter table public.farmers add column if not exists farm_location text;
alter table public.farmers add column if not exists panchayat text;
alter table public.farmers add column if not exists district text;
alter table public.farmers add column if not exists default_rate_per_kg numeric;
alter table public.farmers add column if not exists collection_charge numeric not null default 0;
alter table public.farmers add column if not exists default_transport_fee numeric not null default 1;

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

/* ==================================================================== *
 * 2. Collection (purchases) columns
 * ==================================================================== */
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
create index if not exists purchases_farmer_date_idx on public.purchases(farmer_id, purchase_date);

update public.purchases set total_sacks_used = dry_sacks_count
 where total_sacks_used is null and dry_sacks_count is not null;
update public.purchases set transportation_rate_used = 1 where transportation_rate_used is null;
update public.purchases set transportation_amount = coalesce(collection_charge, 0) where transportation_amount is null;

update public.purchases p
   set farm_name_snapshot = f.name,
       transportation_rate_used = coalesce(p.transportation_rate_used, f.transportation_fee, 1)
  from public.farms f
 where p.farm_id = f.id and p.farm_name_snapshot is null;

update public.purchases
   set pending_amount = greatest(0, coalesce(gross_amount,0) - coalesce(amount_paid,0))
 where pending_amount is null
    or pending_amount <> greatest(0, coalesce(gross_amount,0) - coalesce(amount_paid,0));

/* ==================================================================== *
 * 3. Sorting / warehousing consistency
 * ==================================================================== */
alter table public.sorting add column if not exists pending_amount numeric not null default 0;
alter table public.sorting add column if not exists amount_paid numeric not null default 0;
alter table public.sorting add column if not exists payment_status text not null default 'pending';

alter table public.warehousing add column if not exists pending_amount numeric not null default 0;
alter table public.warehousing add column if not exists amount_received numeric not null default 0;
alter table public.warehousing add column if not exists payment_status text not null default 'pending';
alter table public.warehousing add column if not exists customer_phone text;

/* ==================================================================== *
 * 4. Sack Summary tables
 * ==================================================================== */
create table if not exists public.sack_returns (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references public.farmers(id) on delete cascade,
  return_date date not null default current_date,
  sacks_returned integer not null check (sacks_returned > 0),
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sack_returns_farmer_idx on public.sack_returns(farmer_id);
grant select, insert, update, delete on public.sack_returns to authenticated;
grant all on public.sack_returns to service_role;
alter table public.sack_returns enable row level security;

create table if not exists public.sack_payments (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references public.farmers(id) on delete cascade,
  payment_date date not null default current_date,
  sacks_paid integer not null check (sacks_paid > 0),
  rate_per_sack numeric not null default 40,
  amount numeric not null default 0,
  method text,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sack_payments_farmer_idx on public.sack_payments(farmer_id);
grant select, insert, update, delete on public.sack_payments to authenticated;
grant all on public.sack_payments to service_role;
alter table public.sack_payments enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sack_returns' and policyname='Authenticated can read sack returns') then
    create policy "Authenticated can read sack returns" on public.sack_returns for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sack_returns' and policyname='Authenticated can write sack returns') then
    create policy "Authenticated can write sack returns" on public.sack_returns for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sack_payments' and policyname='Authenticated can read sack payments') then
    create policy "Authenticated can read sack payments" on public.sack_payments for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sack_payments' and policyname='Authenticated can write sack payments') then
    create policy "Authenticated can write sack payments" on public.sack_payments for all to authenticated using (true) with check (true);
  end if;
end $$;

/* ==================================================================== *
 * 5. AUTOMATIC WAREHOUSING — hidden lots, hold period, approvals
 *    Hidden lots are internal only; the UI never shows a lot number.
 * ==================================================================== */
create table if not exists public.warehouse_lots (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references public.farmers(id) on delete cascade,
  farmer_name text not null default '—',
  commodity text not null default 'Cardamom',
  first_collection_date date not null,
  last_collection_date date not null,
  total_weight numeric not null default 0,
  order_numbers text[] not null default '{}',
  purchase_ids uuid[] not null default '{}',
  hold_until date not null,
  -- hold → waiting_approval → approved → released   (or rejected)
  status text not null default 'hold',
  warehouse_created_date date,
  approval_date date,
  approval_time time,
  approved_by uuid,
  approved_by_name text,
  rejected_at timestamptz,
  rate_per_kg_per_day numeric not null default 0.10,
  release_date date,
  released_by text,
  storage_days_final integer,
  final_charge numeric,
  amount_received numeric not null default 0,
  pending_amount numeric not null default 0,
  payment_status text not null default 'pending',
  remarks text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (farmer_id, first_collection_date)
);

create index if not exists warehouse_lots_status_idx on public.warehouse_lots(status);
create index if not exists warehouse_lots_farmer_idx on public.warehouse_lots(farmer_id);
create index if not exists warehouse_lots_hold_idx on public.warehouse_lots(hold_until);

grant select, insert, update, delete on public.warehouse_lots to authenticated;
grant all on public.warehouse_lots to service_role;
alter table public.warehouse_lots enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='warehouse_lots' and policyname='Authenticated can read warehouse lots') then
    create policy "Authenticated can read warehouse lots" on public.warehouse_lots for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='warehouse_lots' and policyname='Authenticated can write warehouse lots') then
    create policy "Authenticated can write warehouse lots" on public.warehouse_lots for all to authenticated using (true) with check (true);
  end if;
end $$;

do $$ begin
  if exists (select 1 from pg_proc where proname='set_updated_at' and pronamespace='public'::regnamespace) then
    if not exists (select 1 from pg_trigger where tgname='warehouse_lots_set_updated_at') then
      create trigger warehouse_lots_set_updated_at before update on public.warehouse_lots
        for each row execute function public.set_updated_at();
    end if;
  end if;
end $$;

/* -------------------------------------------------------------------- *
 * Hidden lot builder.
 *  - Groups processed collections per farmer with a 7-day gap rule.
 *  - A lot closes when no new collection arrives for more than 7 days.
 *  - A closed lot then serves a mandatory 15-day hold from its last
 *    collection date before a warehouse record is created.
 *  - Approved / rejected / released lots are never rewritten.
 * -------------------------------------------------------------------- */
create or replace function public.sync_warehouse_lots()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  with base as (
    select p.id,
           p.farmer_id,
           coalesce(f.name, '—') as farmer_name,
           p.purchase_date,
           coalesce(p.order_no, p.receipt_no) as order_no,
           coalesce(p.dry_qty_kg, p.raw_qty_kg, p.net_weight, 0)::numeric as qty
      from public.purchases p
      left join public.farmers f on f.id = p.farmer_id
     where p.farmer_id is not null
       and p.dry_qty_kg is not null
       and coalesce(p.dispatch_status, '') <> 'dispatched'
  ), marked as (
    select b.*,
           case
             when lag(b.purchase_date) over w is null then 1
             when b.purchase_date - lag(b.purchase_date) over w > 7 then 1
             else 0
           end as new_lot
      from base b
      window w as (partition by b.farmer_id order by b.purchase_date, b.id)
  ), grouped as (
    select m.*,
           sum(m.new_lot) over (
             partition by m.farmer_id order by m.purchase_date, m.id
             rows between unbounded preceding and current row
           ) as lot_seq
      from marked m
  ), lots as (
    select farmer_id,
           min(farmer_name) as farmer_name,
           lot_seq,
           min(purchase_date) as first_date,
           max(purchase_date) as last_date,
           sum(qty) as total_weight,
           array_remove(array_agg(order_no order by purchase_date), null) as order_numbers,
           array_agg(id order by purchase_date) as purchase_ids
      from grouped
     group by farmer_id, lot_seq
  )
  insert into public.warehouse_lots as wl (
    farmer_id, farmer_name, first_collection_date, last_collection_date,
    total_weight, order_numbers, purchase_ids, hold_until, status, warehouse_created_date
  )
  select l.farmer_id,
         l.farmer_name,
         l.first_date,
         l.last_date,
         l.total_weight,
         l.order_numbers,
         l.purchase_ids,
         l.last_date + 15,
         case when current_date > l.last_date + 15 then 'waiting_approval' else 'hold' end,
         case when current_date > l.last_date + 15 then current_date else null end
    from lots l
  on conflict (farmer_id, first_collection_date) do update
     set farmer_name            = excluded.farmer_name,
         last_collection_date   = excluded.last_collection_date,
         total_weight           = excluded.total_weight,
         order_numbers          = excluded.order_numbers,
         purchase_ids           = excluded.purchase_ids,
         hold_until             = excluded.hold_until,
         status                 = excluded.status,
         warehouse_created_date = coalesce(wl.warehouse_created_date, excluded.warehouse_created_date),
         updated_at             = now()
   where wl.status in ('hold', 'waiting_approval');

  get diagnostics v_count = row_count;
  return v_count;
end
$$;

grant execute on function public.sync_warehouse_lots() to authenticated, service_role;

/* -------------------------------------------------------------------- *
 * Releasing a lot marks its collections as dispatched so the stock
 * disappears from the Godown Stock Summary only at that moment.
 * -------------------------------------------------------------------- */
create or replace function public.release_warehouse_lot(
  p_lot_id uuid,
  p_release_date date,
  p_released_by text,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot public.warehouse_lots%rowtype;
  v_days integer;
  v_charge numeric;
begin
  select * into v_lot from public.warehouse_lots where id = p_lot_id for update;
  if not found then raise exception 'Warehouse record not found'; end if;
  if v_lot.status <> 'approved' then raise exception 'Only approved warehouse records can be released'; end if;

  v_days := greatest(0, p_release_date - v_lot.approval_date);
  v_charge := round(v_lot.total_weight * v_lot.rate_per_kg_per_day * v_days, 2);

  update public.warehouse_lots
     set status = 'released',
         release_date = p_release_date,
         released_by = p_released_by,
         remarks = coalesce(p_remarks, remarks),
         storage_days_final = v_days,
         final_charge = v_charge,
         pending_amount = greatest(0, v_charge - coalesce(amount_received, 0)),
         payment_status = case
           when coalesce(amount_received, 0) >= v_charge then 'paid'
           when coalesce(amount_received, 0) > 0 then 'partial'
           else 'pending' end,
         updated_at = now()
   where id = p_lot_id;

  update public.purchases
     set dispatch_status = 'dispatched',
         dispatch_date = coalesce(dispatch_date, p_release_date)
   where id = any (v_lot.purchase_ids);
end
$$;

grant execute on function public.release_warehouse_lot(uuid, date, text, text) to authenticated, service_role;

/* ==================================================================== *
 * 6. Realtime
 * ==================================================================== */
do $$
declare t text;
begin
  foreach t in array array['purchases','payments','sorting','warehousing','farmers','farms','sack_returns','sack_payments','warehouse_lots'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when others then null; end;
  end loop;
end $$;

/* ==================================================================== *
 * 7. First build of the hidden lots
 * ==================================================================== */
select public.sync_warehouse_lots();
