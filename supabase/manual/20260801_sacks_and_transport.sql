-- Routes Operations — Sack Summary + farm-level transportation fees
-- Run manually in the Supabase SQL Editor. Idempotent: safe to run more than once.

/* ------------------------- Farmer / farm master fees ---------------------- */
alter table public.farmers add column if not exists default_transport_fee numeric not null default 1;
alter table public.farms   add column if not exists transportation_fee numeric;

/* --------------------------- Collection extensions ------------------------ */
alter table public.purchases add column if not exists transport_fee_per_kg numeric;
alter table public.purchases add column if not exists own_sacks_count integer;
alter table public.purchases add column if not exists routes_sacks_count integer;

/* --------------------------------- Returns -------------------------------- */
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

/* -------------------------------- Payments -------------------------------- */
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

/* --------------------------------- Policies ------------------------------- */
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

/* --------------------------------- Triggers ------------------------------- */
do $$ begin
  if exists (select 1 from pg_proc where proname='set_updated_at' and pronamespace='public'::regnamespace) then
    if not exists (select 1 from pg_trigger where tgname='sack_returns_set_updated_at') then
      create trigger sack_returns_set_updated_at before update on public.sack_returns
        for each row execute function public.set_updated_at();
    end if;
    if not exists (select 1 from pg_trigger where tgname='sack_payments_set_updated_at') then
      create trigger sack_payments_set_updated_at before update on public.sack_payments
        for each row execute function public.set_updated_at();
    end if;
  end if;
end $$;

/* -------------------------------- Realtime -------------------------------- */
do $$ begin
  begin
    alter publication supabase_realtime add table public.sack_returns;
  exception when duplicate_object then null; end;
  begin
    alter publication supabase_realtime add table public.sack_payments;
  exception when duplicate_object then null; end;
end $$;
