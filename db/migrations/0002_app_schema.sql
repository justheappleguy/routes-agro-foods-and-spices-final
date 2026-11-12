-- Routes Agro Foods and Spices: application schema for Neon PostgreSQL.
-- Apply ONLY after Better Auth has created auth."user" with UUID primary keys.
-- This file intentionally contains no Supabase roles, RLS policies, JWT helpers,
-- Storage, Realtime publication, Supabase auth triggers, or seeded credentials.
-- Apply to the Neon migration-test branch first, never directly to production.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('admin', 'staff', 'accountant', 'owner');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth."user"(id) ON DELETE CASCADE,
  full_name text, phone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, role)
);
CREATE INDEX IF NOT EXISTS idx_user_roles_user ON public.user_roles(user_id);

CREATE TABLE IF NOT EXISTS public.farmers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, mobile text NOT NULL UNIQUE, whatsapp text,
  farm_location text, panchayat text, district text, address text,
  bank_name text, account_number text, ifsc_code text, notes text,
  default_rate_per_kg numeric, collection_charge numeric NOT NULL DEFAULT 0,
  default_transport_fee numeric NOT NULL DEFAULT 1,
  created_by uuid REFERENCES auth."user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_farmers_name ON public.farmers(name);
CREATE INDEX IF NOT EXISTS idx_farmers_name_lower ON public.farmers(lower(name));
CREATE INDEX IF NOT EXISTS idx_farmers_farm_location ON public.farmers(farm_location);

CREATE TABLE IF NOT EXISTS public.farms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id uuid NOT NULL REFERENCES public.farmers(id) ON DELETE CASCADE,
  name text NOT NULL, location text, panchayat text, district text, notes text,
  transportation_fee numeric DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS farms_farmer_id_idx ON public.farms(farmer_id);

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE, unit text NOT NULL DEFAULT 'kg',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.order_sequences (
  seq_date date PRIMARY KEY, last_seq int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.warehouse_sequences (
  seq_date date PRIMARY KEY, last_seq int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no text, receipt_no text, purchase_date date NOT NULL DEFAULT CURRENT_DATE,
  farmer_id uuid NOT NULL REFERENCES public.farmers(id) ON DELETE RESTRICT,
  product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  farm_id uuid REFERENCES public.farms(id) ON DELETE SET NULL,
  farm_name_snapshot text, collection_charge numeric NOT NULL DEFAULT 0,
  transport_fee_per_kg numeric, transportation_rate_used numeric,
  transportation_amount numeric, own_sacks_count integer, routes_sacks_count integer,
  total_sacks_used integer,
  vehicle_number text, bags integer,
  gross_weight numeric(12,3) NOT NULL DEFAULT 0,
  tare_weight numeric(12,3) NOT NULL DEFAULT 0,
  net_weight numeric(12,3) NOT NULL DEFAULT 0,
  moisture numeric(6,2), grade text, rate numeric(12,2) NOT NULL DEFAULT 0,
  bonus numeric(12,2) NOT NULL DEFAULT 0, deduction numeric(12,2) NOT NULL DEFAULT 0,
  gross_amount numeric(14,2) NOT NULL DEFAULT 0, final_amount numeric(14,2) NOT NULL DEFAULT 0,
  raw_qty_kg numeric(12,3), sacks_count integer, dryer_no text,
  drying_date date, drying_time time, polishing_date date, polishing_time time,
  dry_qty_kg numeric(12,3), dry_sacks_count integer, drying_ratio numeric(8,3),
  used_transportation boolean NOT NULL DEFAULT false,
  dispatch_status text NOT NULL DEFAULT 'in_warehouse', dispatch_type text, dispatch_date date,
  dispatched_by uuid, collection_status text NOT NULL DEFAULT 'pending',
  dispatched_qty_kg numeric NOT NULL DEFAULT 0,
  first_dispatch_date date, last_dispatch_date date,
  additional_charges numeric(12,2) NOT NULL DEFAULT 0, additional_comments text,
  payment_status text NOT NULL DEFAULT 'pending',
  amount_paid numeric NOT NULL DEFAULT 0, pending_amount numeric NOT NULL DEFAULT 0,
  remarks text, staff_id uuid REFERENCES auth."user"(id) ON DELETE SET NULL,
  whatsapp_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchases_payment_status_check CHECK(payment_status IN ('pending','partial','paid'))
);
CREATE INDEX IF NOT EXISTS idx_purchases_farmer ON public.purchases(farmer_id);
CREATE INDEX IF NOT EXISTS idx_purchases_product ON public.purchases(product_id);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON public.purchases(purchase_date DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_dispatch_status ON public.purchases(dispatch_status);
CREATE INDEX IF NOT EXISTS idx_purchases_collection_status ON public.purchases(collection_status);
CREATE INDEX IF NOT EXISTS purchases_farm_id_idx ON public.purchases(farm_id);
CREATE INDEX IF NOT EXISTS purchases_payment_status_idx ON public.purchases(payment_status);
CREATE INDEX IF NOT EXISTS purchases_farmer_date_idx ON public.purchases(farmer_id,purchase_date);
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchases_order_no ON public.purchases(order_no) WHERE order_no IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.sorting (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), receipt_no text,
  sort_date date NOT NULL DEFAULT CURRENT_DATE, customer_name text NOT NULL,
  customer_phone text, quantity_kg numeric(12,3), start_time time, end_time time,
  rate_per_kg numeric(12,2), amount numeric(14,2), sacks_used_and_paid integer,
  additional_charges numeric(12,2) NOT NULL DEFAULT 0, additional_comments text,
  amount_paid numeric NOT NULL DEFAULT 0, pending_amount numeric NOT NULL DEFAULT 0,
  payment_status text NOT NULL DEFAULT 'pending', notes text,
  created_by uuid REFERENCES auth."user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sorting_sort_date_idx ON public.sorting(sort_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS sorting_receipt_no_unique
 ON public.sorting(receipt_no) WHERE receipt_no IS NOT NULL AND receipt_no <> '';

CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), payment_date date NOT NULL DEFAULT CURRENT_DATE,
  kind text NOT NULL CHECK(kind IN ('collection','sorting','other')),
  direction text NOT NULL DEFAULT 'in' CHECK(direction IN ('in','out')),
  farmer_id uuid REFERENCES public.farmers(id) ON DELETE SET NULL, party_name text,
  purchase_id uuid REFERENCES public.purchases(id) ON DELETE SET NULL,
  sorting_id uuid REFERENCES public.sorting(id) ON DELETE SET NULL,
  amount numeric(14,2) NOT NULL, additional_charges numeric(12,2) NOT NULL DEFAULT 0,
  additional_comments text, method text, reference_no text, notes text,
  created_by uuid REFERENCES auth."user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_date_idx ON public.payments(payment_date DESC);
CREATE INDEX IF NOT EXISTS payments_farmer_idx ON public.payments(farmer_id);
CREATE INDEX IF NOT EXISTS payments_purchase_idx ON public.payments(purchase_id);
CREATE INDEX IF NOT EXISTS payments_sorting_idx ON public.payments(sorting_id);
CREATE INDEX IF NOT EXISTS payments_direction_idx ON public.payments(direction);

CREATE TABLE IF NOT EXISTS public.warehousing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entry_no text UNIQUE,
  entry_date date NOT NULL DEFAULT CURRENT_DATE, reference_no text,
  farmer_id uuid REFERENCES public.farmers(id) ON DELETE SET NULL,
  farmer_name text NOT NULL, customer_phone text, commodity text NOT NULL, grade text,
  net_weight numeric(12,2) NOT NULL DEFAULT 0, num_sacks integer DEFAULT 0,
  warehouse_in_date date NOT NULL DEFAULT CURRENT_DATE, warehouse_out_date date,
  storage_days integer NOT NULL DEFAULT 0, rate_per_kg_per_day numeric(8,4) NOT NULL DEFAULT 0.10,
  warehouse_charge numeric(14,2) NOT NULL DEFAULT 0, total_amount numeric NOT NULL DEFAULT 0,
  amount_received numeric NOT NULL DEFAULT 0, pending_amount numeric NOT NULL DEFAULT 0,
  payment_status text NOT NULL DEFAULT 'pending', remarks text,
  status text NOT NULL DEFAULT 'in_storage',
  created_by uuid REFERENCES auth."user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sack_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id uuid NOT NULL REFERENCES public.farmers(id) ON DELETE CASCADE,
  return_date date NOT NULL DEFAULT CURRENT_DATE,
  sacks_returned integer NOT NULL CHECK(sacks_returned > 0), notes text, created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sack_returns_farmer_idx ON public.sack_returns(farmer_id);

CREATE TABLE IF NOT EXISTS public.sack_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id uuid NOT NULL REFERENCES public.farmers(id) ON DELETE CASCADE,
  payment_date date NOT NULL DEFAULT CURRENT_DATE,
  sacks_paid integer NOT NULL CHECK(sacks_paid > 0),
  rate_per_sack numeric NOT NULL DEFAULT 40, amount numeric NOT NULL DEFAULT 0,
  method text, notes text, created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sack_payments_farmer_idx ON public.sack_payments(farmer_id);

CREATE TABLE IF NOT EXISTS public.warehouse_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id uuid NOT NULL REFERENCES public.farmers(id) ON DELETE CASCADE,
  farmer_name text NOT NULL DEFAULT '—', commodity text NOT NULL DEFAULT 'Cardamom',
  first_collection_date date NOT NULL, last_collection_date date NOT NULL,
  total_weight numeric NOT NULL DEFAULT 0, order_numbers text[] NOT NULL DEFAULT '{}',
  purchase_ids uuid[] NOT NULL DEFAULT '{}', hold_until date NOT NULL,
  status text NOT NULL DEFAULT 'hold', warehouse_created_date date,
  approval_date date, approval_time time, approved_by uuid, approved_by_name text,
  rejected_at timestamptz, rate_per_kg_per_day numeric NOT NULL DEFAULT 0.10,
  dispatched_weight numeric NOT NULL DEFAULT 0, release_date date, released_by text,
  storage_days_final integer, final_charge numeric, amount_received numeric NOT NULL DEFAULT 0,
  pending_amount numeric NOT NULL DEFAULT 0, payment_status text NOT NULL DEFAULT 'pending',
  remarks text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(farmer_id,first_collection_date)
);
CREATE INDEX IF NOT EXISTS warehouse_lots_status_idx ON public.warehouse_lots(status);
CREATE INDEX IF NOT EXISTS warehouse_lots_farmer_idx ON public.warehouse_lots(farmer_id);
CREATE INDEX IF NOT EXISTS warehouse_lots_hold_idx ON public.warehouse_lots(hold_until);

CREATE TABLE IF NOT EXISTS public.warehouse_lot_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lot_id uuid NOT NULL REFERENCES public.warehouse_lots(id) ON DELETE CASCADE,
  dispatch_date date NOT NULL DEFAULT CURRENT_DATE, weight numeric NOT NULL CHECK(weight > 0),
  storage_days integer NOT NULL DEFAULT 0, charge numeric NOT NULL DEFAULT 0,
  dispatch_type text, released_by text, remarks text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wl_dispatches_lot_idx ON public.warehouse_lot_dispatches(lot_id);

CREATE TABLE IF NOT EXISTS public.purchase_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  dispatch_date date NOT NULL DEFAULT CURRENT_DATE, weight numeric NOT NULL CHECK(weight > 0),
  dispatch_type text, dispatched_by text, remarks text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_dispatches_purchase_idx ON public.purchase_dispatches(purchase_id);
CREATE INDEX IF NOT EXISTS purchase_dispatches_date_idx ON public.purchase_dispatches(dispatch_date);

CREATE TABLE IF NOT EXISTS public.festival_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), festival_key text NOT NULL UNIQUE,
  festival_name text NOT NULL, category text NOT NULL DEFAULT 'festival',
  greeting text NOT NULL, effect_type text NOT NULL DEFAULT 'particles',
  intensity text NOT NULL DEFAULT 'medium', start_offset_days integer NOT NULL DEFAULT 5,
  end_offset_days integer NOT NULL DEFAULT 5, start_date_override date, end_date_override date,
  priority integer NOT NULL DEFAULT 50, preferred_side text NOT NULL DEFAULT 'auto',
  is_enabled boolean NOT NULL DEFAULT true, fixed_month integer, fixed_day integer,
  match_aliases text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.festival_calendar (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), festival_key text NOT NULL,
  festival_name text NOT NULL, year integer NOT NULL, festival_date date NOT NULL,
  source text NOT NULL DEFAULT 'auto', is_manual_override boolean NOT NULL DEFAULT false,
  last_synced_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(festival_key,year)
);
CREATE INDEX IF NOT EXISTS festival_calendar_year_idx ON public.festival_calendar(year);

CREATE TABLE IF NOT EXISTS public.settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK(id=1),
  company_name text NOT NULL DEFAULT 'Routes Agro Foods and Spices',
  company_logo_url text,
  whatsapp_template text NOT NULL DEFAULT 'Dear {{farmer_name}}

Thank you for supplying your produce to {{company_name}}.

Product: {{product}}
Weight: {{net_weight}} Kg
Rate: {{rate}}
Gross Amount: {{gross_amount}}
Deduction: {{deduction}}
Final Amount: {{final_amount}}
Date: {{purchase_date}}

Thank you.
{{company_name}}',
  currency text NOT NULL DEFAULT '₹', default_unit text NOT NULL DEFAULT 'kg',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path=public
AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END; $$;

CREATE OR REPLACE FUNCTION public.generate_order_no(p_date date DEFAULT CURRENT_DATE)
RETURNS text LANGUAGE plpgsql SET search_path=public AS $$
DECLARE v_seq int;
BEGIN
  INSERT INTO public.order_sequences(seq_date,last_seq) VALUES(p_date,1)
  ON CONFLICT(seq_date) DO UPDATE SET last_seq=public.order_sequences.last_seq+1,updated_at=now()
  RETURNING last_seq INTO v_seq;
  RETURN 'R'||to_char(p_date,'DDMMYY')||lpad(v_seq::text,3,'0');
END; $$;

CREATE OR REPLACE FUNCTION public.assign_purchase_order_no()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NEW.order_no IS NULL OR NEW.order_no='' THEN
    NEW.order_no:=public.generate_order_no(COALESCE(NEW.purchase_date,CURRENT_DATE));
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.purchases_autoderive_payment_status()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE total numeric; paid numeric;
BEGIN
  total:=COALESCE(NEW.gross_amount,0); paid:=COALESCE(NEW.amount_paid,0);
  NEW.pending_amount:=GREATEST(0,total-paid);
  IF paid<=0 THEN NEW.payment_status:='pending';
  ELSIF paid>=total THEN NEW.payment_status:='paid';
  ELSE NEW.payment_status:='partial'; END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_assign_purchase_order_no ON public.purchases;
CREATE TRIGGER trg_assign_purchase_order_no BEFORE INSERT ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.assign_purchase_order_no();
DROP TRIGGER IF EXISTS trg_purchases_autoderive_payment_status ON public.purchases;
CREATE TRIGGER trg_purchases_autoderive_payment_status
BEFORE INSERT OR UPDATE OF amount_paid,gross_amount ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.purchases_autoderive_payment_status();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['farmers','farms','products','purchases','sorting','payments','warehousing','sack_returns','sack_payments','warehouse_lots','festival_settings','festival_calendar'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I_updated_at ON public.%I',t,t);
    EXECUTE format('CREATE TRIGGER %I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',t,t);
  END LOOP;
END $$;

INSERT INTO public.products(name,unit,active)
VALUES('Cardamom','kg',true)
ON CONFLICT(name) DO UPDATE SET active=true;

INSERT INTO public.settings(id) VALUES(1) ON CONFLICT(id) DO NOTHING;
