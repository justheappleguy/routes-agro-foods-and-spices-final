-- Routes Agro Foods & Spices — every dispatch (including repeated partial
-- dispatches) is recorded as its own row. Run AFTER 20260805_partial_dispatch.sql.
-- Fully idempotent.

/* ==================================================================== *
 * 1. First / last dispatch dates on the collection
 * ==================================================================== */
alter table public.purchases add column if not exists first_dispatch_date date;
alter table public.purchases add column if not exists last_dispatch_date  date;

update public.purchases
   set first_dispatch_date = coalesce(first_dispatch_date, dispatch_date),
       last_dispatch_date  = coalesce(last_dispatch_date, dispatch_date)
 where dispatch_date is not null
   and (first_dispatch_date is null or last_dispatch_date is null);

/* ==================================================================== *
 * 2. Per-collection dispatch ledger — one row per dispatch event
 * ==================================================================== */
create table if not exists public.purchase_dispatches (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases(id) on delete cascade,
  dispatch_date date not null default current_date,
  weight numeric not null check (weight > 0),
  dispatch_type text,
  dispatched_by text,
  remarks text,
  created_at timestamptz not null default now()
);
create index if not exists purchase_dispatches_purchase_idx on public.purchase_dispatches(purchase_id);
create index if not exists purchase_dispatches_date_idx on public.purchase_dispatches(dispatch_date);

grant select, insert, update, delete on public.purchase_dispatches to authenticated;
grant all on public.purchase_dispatches to service_role;
alter table public.purchase_dispatches enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='purchase_dispatches' and policyname='Authenticated can read purchase dispatches') then
    create policy "Authenticated can read purchase dispatches" on public.purchase_dispatches for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='purchase_dispatches' and policyname='Authenticated can write purchase dispatches') then
    create policy "Authenticated can write purchase dispatches" on public.purchase_dispatches for all to authenticated using (true) with check (true);
  end if;
end $$;

/* Backfill: collections already dispatched but with no ledger row. */
insert into public.purchase_dispatches (purchase_id, dispatch_date, weight, dispatch_type, dispatched_by, remarks)
select p.id,
       coalesce(p.dispatch_date, p.purchase_date),
       p.dispatched_qty_kg,
       p.dispatch_type,
       'system',
       'Backfilled from existing dispatch record'
  from public.purchases p
 where coalesce(p.dispatched_qty_kg, 0) > 0
   and not exists (select 1 from public.purchase_dispatches d where d.purchase_id = p.id);

/* Mark partially collected rows correctly. */
update public.purchases
   set dispatch_status   = 'partially_dispatched',
       collection_status = 'partially_dispatched'
 where coalesce(dispatched_qty_kg, 0) > 0
   and coalesce(dry_qty_kg, 0) - coalesce(dispatched_qty_kg, 0) > 0.001
   and coalesce(dispatch_status, '') <> 'dispatched';

/* ==================================================================== *
 * 3. Collection-level dispatch: logs EVERY dispatch event
 * ==================================================================== */
create or replace function public.dispatch_purchase_qty(
  p_purchase_id uuid,
  p_weight numeric,
  p_date date,
  p_by text,
  p_dispatch_type text default 'collected_by_farmer'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dry numeric;
  v_done numeric;
  v_left numeric;
  v_full boolean;
  v_lot public.warehouse_lots%rowtype;
  v_days integer := 0;
  v_charge numeric := 0;
  v_total numeric;
  v_received numeric;
begin
  select coalesce(dry_qty_kg, 0), coalesce(dispatched_qty_kg, 0)
    into v_dry, v_done
    from public.purchases where id = p_purchase_id for update;
  if v_dry is null then raise exception 'Collection not found'; end if;

  v_left := greatest(v_dry - v_done, 0);
  if p_weight is null or p_weight <= 0 then raise exception 'Enter a dispatch quantity greater than 0'; end if;
  if p_weight > v_left + 0.001 then
    raise exception 'Only % kg remain for this collection', round(v_left, 2);
  end if;
  v_full := (v_left - p_weight) <= 0.001;

  insert into public.purchase_dispatches (purchase_id, dispatch_date, weight, dispatch_type, dispatched_by)
  values (p_purchase_id, p_date, p_weight, p_dispatch_type, p_by);

  update public.purchases
     set dispatched_qty_kg   = v_done + p_weight,
         dispatch_type       = p_dispatch_type,
         dispatch_date       = coalesce(dispatch_date, p_date),
         first_dispatch_date = coalesce(first_dispatch_date, p_date),
         last_dispatch_date  = p_date,
         dispatch_status     = case when v_full then 'dispatched' else 'partially_dispatched' end,
         collection_status   = case when v_full then 'dispatched' else 'partially_dispatched' end
   where id = p_purchase_id;

  select * into v_lot
    from public.warehouse_lots
   where p_purchase_id = any (purchase_ids)
     and status in ('hold', 'waiting_approval', 'approved')
   order by created_at desc limit 1;

  if found then
    if v_lot.status = 'approved' and v_lot.approval_date is not null then
      v_days := greatest(0, p_date - v_lot.approval_date);
      v_charge := round(p_weight * coalesce(v_lot.rate_per_kg_per_day, 0.10) * v_days, 2);
      insert into public.warehouse_lot_dispatches (lot_id, dispatch_date, weight, storage_days, charge, dispatch_type, released_by, remarks)
      values (v_lot.id, p_date, p_weight, v_days, v_charge, p_dispatch_type, p_by, 'Dispatched from Collection & Dispatch');
    end if;

    v_total := round(coalesce(v_lot.final_charge, 0) + v_charge, 2);
    v_received := coalesce(v_lot.amount_received, 0);

    update public.warehouse_lots
       set dispatched_weight = coalesce(dispatched_weight, 0) + p_weight,
           final_charge      = v_total,
           pending_amount    = greatest(0, v_total - v_received),
           payment_status    = case
             when v_total > 0 and v_received >= v_total then 'paid'
             when v_received > 0 then 'partial'
             else 'pending' end,
           storage_days_final = case when v_lot.status = 'approved' then v_days else storage_days_final end,
           release_date      = case when v_lot.status = 'approved' then p_date else release_date end,
           released_by       = coalesce(p_by, released_by),
           status            = case
             when coalesce(dispatched_weight, 0) + p_weight >= coalesce(total_weight, 0) - 0.001 then 'released'
             else status end,
           updated_at        = now()
     where id = v_lot.id;
  end if;

  return jsonb_build_object('dispatched', p_weight, 'remaining', round(v_left - p_weight, 2), 'charge', v_charge);
end
$$;

grant execute on function public.dispatch_purchase_qty(uuid, numeric, date, text, text) to authenticated, service_role;

/* ==================================================================== *
 * 4. Lot-level dispatch also writes the per-collection ledger rows
 * ==================================================================== */
create or replace function public.dispatch_from_lot(
  p_lot_id uuid,
  p_weight numeric,
  p_date date,
  p_by text,
  p_dispatch_type text default 'collected_by_farmer',
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot public.warehouse_lots%rowtype;
  v_remaining numeric;
  v_need numeric;
  v_take numeric;
  v_days integer;
  v_charge numeric;
  v_received numeric;
  v_total_charge numeric;
  r record;
begin
  select * into v_lot from public.warehouse_lots where id = p_lot_id for update;
  if not found then raise exception 'Warehouse record not found'; end if;
  if v_lot.status <> 'approved' then raise exception 'Only approved warehouse records can be dispatched'; end if;

  v_remaining := greatest(coalesce(v_lot.total_weight, 0) - coalesce(v_lot.dispatched_weight, 0), 0);
  if p_weight is null or p_weight <= 0 then raise exception 'Enter a dispatch quantity greater than 0'; end if;
  if p_weight > v_remaining + 0.001 then
    raise exception 'Only % kg remain in the godown for this farmer', round(v_remaining, 2);
  end if;

  v_days := greatest(0, p_date - coalesce(v_lot.approval_date, p_date));
  v_charge := round(p_weight * coalesce(v_lot.rate_per_kg_per_day, 0.10) * v_days, 2);

  insert into public.warehouse_lot_dispatches (lot_id, dispatch_date, weight, storage_days, charge, dispatch_type, released_by, remarks)
  values (p_lot_id, p_date, p_weight, v_days, v_charge, p_dispatch_type, p_by, p_remarks);

  v_need := p_weight;
  for r in
    select p.id, greatest(coalesce(p.dry_qty_kg, 0) - coalesce(p.dispatched_qty_kg, 0), 0) as left_kg
      from public.purchases p
     where p.id = any (v_lot.purchase_ids)
       and coalesce(p.dispatch_status, '') <> 'dispatched'
     order by p.purchase_date, p.id
  loop
    exit when v_need <= 0.0001;
    if r.left_kg <= 0 then continue; end if;
    v_take := least(v_need, r.left_kg);

    insert into public.purchase_dispatches (purchase_id, dispatch_date, weight, dispatch_type, dispatched_by, remarks)
    values (r.id, p_date, v_take, p_dispatch_type, p_by, coalesce(p_remarks, 'Dispatched from Warehousing'));

    update public.purchases
       set dispatched_qty_kg   = coalesce(dispatched_qty_kg, 0) + v_take,
           dispatch_type       = p_dispatch_type,
           dispatch_date       = coalesce(dispatch_date, p_date),
           first_dispatch_date = coalesce(first_dispatch_date, p_date),
           last_dispatch_date  = p_date,
           dispatch_status     = case when r.left_kg - v_take <= 0.0001 then 'dispatched' else 'partially_dispatched' end,
           collection_status   = case when r.left_kg - v_take <= 0.0001 then 'dispatched' else 'partially_dispatched' end
     where id = r.id;
    v_need := v_need - v_take;
  end loop;

  v_total_charge := round(coalesce(v_lot.final_charge, 0) + v_charge, 2);
  v_received := coalesce(v_lot.amount_received, 0);

  update public.warehouse_lots
     set dispatched_weight = coalesce(dispatched_weight, 0) + p_weight,
         final_charge      = v_total_charge,
         pending_amount    = greatest(0, v_total_charge - v_received),
         payment_status    = case
           when v_received >= v_total_charge and v_total_charge > 0 then 'paid'
           when v_received > 0 then 'partial'
           else 'pending' end,
         storage_days_final = v_days,
         release_date      = p_date,
         released_by       = p_by,
         remarks           = coalesce(p_remarks, remarks),
         status            = case
           when coalesce(dispatched_weight, 0) + p_weight >= coalesce(total_weight, 0) - 0.001 then 'released'
           else 'approved' end,
         updated_at        = now()
   where id = p_lot_id;

  return jsonb_build_object(
    'dispatched', p_weight,
    'remaining', round(v_remaining - p_weight, 2),
    'charge', v_charge,
    'days', v_days
  );
end
$$;

grant execute on function public.dispatch_from_lot(uuid, numeric, date, text, text, text) to authenticated, service_role;

/* ==================================================================== *
 * 5. Realtime
 * ==================================================================== */
do $$ begin
  begin
    execute 'alter publication supabase_realtime add table public.purchase_dispatches';
  exception when others then null; end;
end $$;
