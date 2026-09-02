-- ============================================================
-- Festival & Holiday Celebration System
-- ============================================================
-- Two tables:
--   festival_settings  -> how a festival is celebrated (static config)
--   festival_calendar  -> the resolved date of that festival per year
--
-- Reads: any authenticated user.
-- Writes: the festival administrator only (plus service_role, used by
--         the server-side yearly synchronisation job).
-- ============================================================

create table if not exists public.festival_settings (
  id uuid primary key default gen_random_uuid(),
  festival_key text not null unique,
  festival_name text not null,
  category text not null default 'festival',
  greeting text not null,
  effect_type text not null default 'particles',
  intensity text not null default 'medium',
  start_offset_days integer not null default 5,
  end_offset_days integer not null default 5,
  start_date_override date,
  end_date_override date,
  priority integer not null default 50,
  preferred_side text not null default 'auto',
  is_enabled boolean not null default true,
  -- Fixed Gregorian festivals (Christmas, Republic Day…) resolve without an API.
  fixed_month integer,
  fixed_day integer,
  -- Names used to match rows coming back from the online holiday source.
  match_aliases text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.festival_calendar (
  id uuid primary key default gen_random_uuid(),
  festival_key text not null,
  festival_name text not null,
  year integer not null,
  festival_date date not null,
  source text not null default 'auto',
  is_manual_override boolean not null default false,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (festival_key, year)
);

create index if not exists festival_calendar_year_idx
  on public.festival_calendar (year);

grant select on public.festival_settings to authenticated;
grant select on public.festival_calendar to authenticated;
grant all on public.festival_settings to service_role;
grant all on public.festival_calendar to service_role;

alter table public.festival_settings enable row level security;
alter table public.festival_calendar enable row level security;

create or replace function public.is_festival_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = 'preejithmohan98@gmail.com'
$$;

drop policy if exists "festival settings readable" on public.festival_settings;
create policy "festival settings readable"
  on public.festival_settings for select to authenticated using (true);

drop policy if exists "festival settings admin write" on public.festival_settings;
create policy "festival settings admin write"
  on public.festival_settings for all to authenticated
  using (public.is_festival_admin())
  with check (public.is_festival_admin());

drop policy if exists "festival calendar readable" on public.festival_calendar;
create policy "festival calendar readable"
  on public.festival_calendar for select to authenticated using (true);

drop policy if exists "festival calendar admin write" on public.festival_calendar;
create policy "festival calendar admin write"
  on public.festival_calendar for all to authenticated
  using (public.is_festival_admin())
  with check (public.is_festival_admin());

grant execute on function public.is_festival_admin() to authenticated;

-- ============================================================
-- Seed configuration (idempotent, never overwrites admin edits)
-- ============================================================

insert into public.festival_settings
  (festival_key, festival_name, category, greeting, effect_type, intensity,
   start_offset_days, end_offset_days, priority, preferred_side,
   fixed_month, fixed_day, match_aliases)
values
  ('onam','Onam','regional','Happy Onam 🌸','flowers','medium',5,5,90,'right',null,null,array['onam','thiruvonam','thiru onam']),
  ('christmas','Christmas','religious','Merry Christmas 🎄','snow','medium',5,5,88,'right',12,25,array['christmas','christmas day']),
  ('new-year','New Year','national','Happy New Year 🎉','confetti','medium',3,3,86,'right',1,1,array['new year','new year''s day']),
  ('diwali','Diwali','religious','Happy Diwali 🪔','fireworks','medium',3,3,92,'right',null,null,array['diwali','deepavali','deepawali']),
  ('eid-al-fitr','Eid al-Fitr','religious','Eid Mubarak 🌙','lights','low',2,2,84,'auto',null,null,array['eid al fitr','eid-ul-fitr','ramzan','ramadan','id-ul-fitr']),
  ('eid-al-adha','Eid al-Adha','religious','Eid Mubarak 🌙','lights','low',2,2,82,'auto',null,null,array['eid al adha','bakrid','id-ul-zuha','eid ul adha']),
  ('pongal','Pongal','regional','Happy Pongal 🌾','particles','low',2,2,74,'auto',1,14,array['pongal','thai pongal']),
  ('makar-sankranti','Makar Sankranti','religious','Happy Makar Sankranti 🪁','particles','low',1,1,72,'auto',1,14,array['makar sankranti','sankranti']),
  ('holi','Holi','religious','Happy Holi 🎨','confetti','medium',1,1,80,'auto',null,null,array['holi','dhulandi']),
  ('vishu','Vishu','regional','Happy Vishu 🌼','flowers','low',2,2,78,'auto',4,14,array['vishu','vishu kani']),
  ('navratri','Navratri','religious','Happy Navratri 🌺','flowers','low',0,8,66,'auto',null,null,array['navratri','navaratri']),
  ('dussehra','Dussehra','religious','Happy Dussehra 🏹','fireworks','low',1,1,76,'auto',null,null,array['dussehra','dasara','vijayadashami']),
  ('janmashtami','Janmashtami','religious','Happy Janmashtami 🪈','particles','low',1,1,64,'auto',null,null,array['janmashtami','krishna janmashtami','gokulashtami']),
  ('ganesh-chaturthi','Ganesh Chaturthi','religious','Happy Ganesh Chaturthi 🐘','flowers','low',1,3,68,'auto',null,null,array['ganesh chaturthi','vinayaka chaturthi']),
  ('raksha-bandhan','Raksha Bandhan','religious','Happy Raksha Bandhan 🧵','particles','low',1,1,62,'auto',null,null,array['raksha bandhan','rakhi']),
  ('mahavir-jayanti','Mahavir Jayanti','religious','Happy Mahavir Jayanti 🕊️','particles','low',0,0,52,'auto',null,null,array['mahavir jayanti','mahaveer jayanti']),
  ('buddha-purnima','Buddha Purnima','religious','Happy Buddha Purnima 🪷','flowers','low',0,0,54,'auto',null,null,array['buddha purnima','buddha jayanti','vesak']),
  ('good-friday','Good Friday','religious','Blessed Good Friday 🕯️','none','low',0,0,50,'auto',null,null,array['good friday']),
  ('easter','Easter','religious','Happy Easter 🐣','flowers','low',0,1,56,'auto',null,null,array['easter','easter sunday']),
  ('gurpurab','Guru Nanak Jayanti','religious','Happy Gurpurab 🙏','lights','low',1,1,58,'auto',null,null,array['guru nanak','gurpurab','guru nanak jayanti']),
  ('bihu','Bihu','regional','Happy Bihu 🌾','particles','low',1,1,60,'auto',4,14,array['bihu','bohag bihu','rongali bihu']),
  ('republic-day','Republic Day','national','Happy Republic Day 🇮🇳','flag','medium',2,2,94,'right',1,26,array['republic day']),
  ('independence-day','Independence Day','national','Happy Independence Day 🇮🇳','flag','medium',2,2,96,'right',8,15,array['independence day']),
  ('gandhi-jayanti','Gandhi Jayanti','national','Gandhi Jayanti 🕊️','particles','low',0,0,70,'auto',10,2,array['gandhi jayanti','mahatma gandhi'])
on conflict (festival_key) do nothing;
