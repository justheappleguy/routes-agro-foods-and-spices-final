-- Latest Routes Agro warehouse automation and dispatch functions.
-- Apply after 0002_app_schema.sql. Keep these as PostgreSQL transactions
-- so partial dispatches update the ledger, purchase balances and lot totals atomically.
-- Application endpoints MUST authenticate and authorize callers before invoking these.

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

-- Rebuild warehouse lots once after importing data only if the migration plan
-- explicitly calls for it. Do not run sync_warehouse_lots blindly on live data.
