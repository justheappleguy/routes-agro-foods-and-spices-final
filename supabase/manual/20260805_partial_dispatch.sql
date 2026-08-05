-- Routes Agro Foods & Spices — Partial dispatch + warehouse status sync.
-- Run AFTER 20260804_warehouse_automation.sql. Fully idempotent.

/* ==================================================================== *
 * 1. Partial dispatch columns
 * ==================================================================== */
alter table public.purchases  add column if not exists dispatched_qty_kg numeric not null default 0;
alter table public.warehouse_lots add column if not exists dispatched_weight numeric not null default 0;

update public.purchases
   set dispatched_qty_kg = coalesce(dry_qty_kg, 0)
 where dispatch_status = 'dispatched'
   and coalesce(dispatched_qty_kg, 0) = 0
   and dry_qty_kg is not null;

update public.warehouse_lots
   set dispatched_weight = total_weight
 where status = 'released' and coalesce(dispatched_weight, 0) = 0;

/* Dispatch ledger — every partial or full release from a godown lot. */
create table if not exists public.warehouse_lot_dispatches (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.warehouse_lots(id) on delete cascade,
  dispatch_date date not null default current_date,
  weight numeric not null check (weight > 0),
  storage_days integer not null default 0,
  charge numeric not null default 0,
  dispatch_type text,
  released_by text,
  remarks text,
  created_at timestamptz not null default now()
);
create index if not exists wl_dispatches_lot_idx on public.warehouse_lot_dispatches(lot_id);
grant select, insert, update, delete on public.warehouse_lot_dispatches to authenticated;
grant all on public.warehouse_lot_dispatches to service_role;
alter table public.warehouse_lot_dispatches enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='warehouse_lot_dispatches' and policyname='Authenticated can read lot dispatches') then
    create policy "Authenticated can read lot dispatches" on public.warehouse_lot_dispatches for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='warehouse_lot_dispatches' and policyname='Authenticated can write lot dispatches') then
    create policy "Authenticated can write lot dispatches" on public.warehouse_lot_dispatches for all to authenticated using (true) with check (true);
  end if;
end $$;

/* ==================================================================== *
 * 2. Lot builder now works on REMAINING quantity
 * ==================================================================== */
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
           greatest(coalesce(p.dry_qty_kg, 0) - coalesce(p.dispatched_qty_kg, 0), 0)::numeric as qty
      from public.purchases p
      left join public.farmers f on f.id = p.farmer_id
     where p.farmer_id is not null
       and p.dry_qty_kg is not null
       and coalesce(p.dispatch_status, '') <> 'dispatched'
       and greatest(coalesce(p.dry_qty_kg, 0) - coalesce(p.dispatched_qty_kg, 0), 0) > 0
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

/* ==================================================================== *
 * 3. Approval marks every collection of the lot as "at warehouse"
 * ==================================================================== */
create or replace function public.warehouse_lot_status_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'approved' and coalesce(old.status, '') <> 'approved' then
    update public.purchases
       set collection_status = 'in_godown'
     where id = any (new.purchase_ids)
       and coalesce(dispatch_status, '') <> 'dispatched';
  end if;
  return new;
end
$$;

drop trigger if exists warehouse_lots_status_sync on public.warehouse_lots;
create trigger warehouse_lots_status_sync
  after update of status on public.warehouse_lots
  for each row execute function public.warehouse_lot_status_sync();

/* ==================================================================== *
 * 4. Partial dispatch from a godown lot
 *    Consumes collections FIFO; the lot stays "In Godown" with the
 *    remaining weight until everything is dispatched.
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

  -- consume the collections of this lot, oldest first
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
    update public.purchases
       set dispatched_qty_kg = coalesce(dispatched_qty_kg, 0) + v_take,
           dispatch_type     = p_dispatch_type,
           dispatch_date     = coalesce(dispatch_date, p_date),
           dispatch_status   = case when r.left_kg - v_take <= 0.0001 then 'dispatched' else dispatch_status end,
           collection_status = case when r.left_kg - v_take <= 0.0001 then 'dispatched' else 'in_godown' end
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
 * 5. Full release keeps using remaining weight
 * ==================================================================== */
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
  v_remaining numeric;
begin
  select greatest(coalesce(total_weight, 0) - coalesce(dispatched_weight, 0), 0)
    into v_remaining
    from public.warehouse_lots where id = p_lot_id;
  if v_remaining is null then raise exception 'Warehouse record not found'; end if;
  perform public.dispatch_from_lot(p_lot_id, v_remaining, p_release_date, p_released_by, 'collected_by_farmer', p_remarks);
end
$$;

grant execute on function public.release_warehouse_lot(uuid, date, text, text) to authenticated, service_role;

/* ==================================================================== *
 * 6. Realtime
 * ==================================================================== */
do $$ begin
  begin
    execute 'alter publication supabase_realtime add table public.warehouse_lot_dispatches';
  exception when others then null; end;
end $$;

select public.sync_warehouse_lots();

/* ==================================================================== *
 * 7. Dispatch a quantity from a single collection (Collection & Dispatch
 *    page). Keeps the godown lot weights in sync automatically.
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

  update public.purchases
     set dispatched_qty_kg = v_done + p_weight,
         dispatch_type     = p_dispatch_type,
         dispatch_date     = coalesce(dispatch_date, p_date),
         dispatched_by     = dispatched_by,
         dispatch_status   = case when v_left - p_weight <= 0.001 then 'dispatched' else dispatch_status end,
         collection_status = case when v_left - p_weight <= 0.001 then 'dispatched' else collection_status end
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
