-- Routes Operations — force every money / rate column to numeric
-- Fixes: "invalid input syntax for type integer: 1.5" when a farmer is created
-- with a decimal default rate or transportation charge and a collection entry
-- is then saved.
-- Idempotent: safe to run more than once.

do $$
declare
  r record;
begin
  for r in
    select c.table_name, c.column_name
      from information_schema.columns c
     where c.table_schema = 'public'
       and c.data_type in ('integer', 'bigint', 'smallint')
       and (
            (c.table_name = 'farmers' and c.column_name in ('default_rate_per_kg', 'collection_charge'))
         or (c.table_name = 'farms'   and c.column_name in ('transportation_fee'))
         or (c.table_name = 'purchases' and c.column_name in (
              'rate', 'gross_amount', 'final_amount', 'amount_paid', 'pending_amount',
              'additional_charges', 'collection_charge', 'transportation_amount',
              'transportation_rate_used', 'transport_fee_per_kg',
              'gross_weight', 'net_weight', 'raw_qty_kg', 'dry_qty_kg',
              'dispatched_qty_kg', 'drying_ratio'))
       )
  loop
    execute format(
      'alter table public.%I alter column %I type numeric using %I::numeric',
      r.table_name, r.column_name, r.column_name);
  end loop;
end $$;

-- Bag counts stay whole numbers.
alter table public.purchases alter column bags type integer using round(bags)::integer;
