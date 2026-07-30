-- Routes Operations — Feature update migration (run manually in the Supabase SQL Editor)
-- 1. Multiple farms per farmer
-- 2. Collection charge on collections (transportation)
-- Idempotent: safe to run more than once.

create table if not exists public.farms (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references public.farmers(id) on delete cascade,
  name text not null,
  location text,
  panchayat text,
  district text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists farms_farmer_id_idx on public.farms(farmer_id);
create unique index if not exists farms_farmer_name_uidx on public.farms(farmer_id, lower(name));

grant select, insert, update, delete on public.farms to authenticated;
grant all on public.farms to service_role;

alter table public.farms enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'farms' and policyname = 'Authenticated can read farms') then
    create policy "Authenticated can read farms" on public.farms for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'farms' and policyname = 'Authenticated can write farms') then
    create policy "Authenticated can write farms" on public.farms for all to authenticated using (true) with check (true);
  end if;
end $$;

do $$ begin
  if exists (select 1 from pg_proc where proname = 'set_updated_at' and pronamespace = 'public'::regnamespace)
     and not exists (select 1 from pg_trigger where tgname = 'farms_set_updated_at') then
    create trigger farms_set_updated_at before update on public.farms
      for each row execute function public.set_updated_at();
  end if;
end $$;

-- Collections link to an optional farm, and can carry a collection (transport) charge.
alter table public.purchases add column if not exists farm_id uuid references public.farms(id) on delete set null;
alter table public.purchases add column if not exists collection_charge numeric not null default 0;

create index if not exists purchases_farm_id_idx on public.purchases(farm_id);

-- Backfill: create a default farm for farmers that already have a farm location.
insert into public.farms (farmer_id, name, location, panchayat, district)
select f.id, coalesce(nullif(f.farm_location, ''), f.name || ' Farm'), f.farm_location, f.panchayat, f.district
from public.farmers f
where not exists (select 1 from public.farms fm where fm.farmer_id = f.id);
