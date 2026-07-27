-- ============ 20260702170217_cd252ffc-9a00-4454-b2a6-5a0cf5ffc41d.sql ============

-- ============ ENUM ============
CREATE TYPE public.app_role AS ENUM ('admin', 'staff', 'accountant', 'owner');

-- ============ PROFILES ============
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT,
  phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in users can read profiles" ON public.profiles FOR SELECT TO authenticated USING (true);
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

-- ============ USER ROLES ============
CREATE TABLE public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role public.app_role)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role);
$$;

CREATE OR REPLACE FUNCTION public.current_user_has_any_role(_roles public.app_role[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = ANY(_roles));
$$;

CREATE POLICY "Users can read their own roles" ON public.user_roles FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can insert roles" ON public.user_roles FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can delete roles" ON public.user_roles FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- ============ TRIGGER: new user -> profile + role (first user = admin) ============
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  is_first BOOLEAN;
BEGIN
  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.raw_user_meta_data->>'phone'
  );

  SELECT NOT EXISTS (SELECT 1 FROM public.user_roles) INTO is_first;

  IF is_first THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'admin');
  ELSE
    INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'staff');
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============ updated_at helper ============
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

-- ============ FARMERS ============
CREATE TABLE public.farmers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  mobile TEXT NOT NULL UNIQUE,
  whatsapp TEXT,
  village TEXT,
  panchayat TEXT,
  district TEXT,
  address TEXT,
  bank_name TEXT,
  account_number TEXT,
  ifsc_code TEXT,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_farmers_mobile ON public.farmers (mobile);
CREATE INDEX idx_farmers_name ON public.farmers (name);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.farmers TO authenticated;
GRANT ALL ON public.farmers TO service_role;
ALTER TABLE public.farmers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in can read farmers" ON public.farmers FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff+ can insert farmers" ON public.farmers FOR INSERT TO authenticated WITH CHECK (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[]));
CREATE POLICY "Staff+ can update farmers" ON public.farmers FOR UPDATE TO authenticated USING (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[])) WITH CHECK (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[]));
CREATE POLICY "Admin can delete farmers" ON public.farmers FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER trg_farmers_updated_at BEFORE UPDATE ON public.farmers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============ PRODUCTS ============
CREATE TABLE public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  unit TEXT NOT NULL DEFAULT 'kg',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
GRANT ALL ON public.products TO service_role;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in can read products" ON public.products FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff+ can insert products" ON public.products FOR INSERT TO authenticated WITH CHECK (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[]));
CREATE POLICY "Staff+ can update products" ON public.products FOR UPDATE TO authenticated USING (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[])) WITH CHECK (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[]));
CREATE POLICY "Admin can delete products" ON public.products FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.products (name, unit) VALUES
  ('Black Pepper','kg'), ('Cardamom','kg'), ('Clove','kg'), ('Nutmeg','kg'),
  ('Coffee','kg'), ('Cocoa','kg'), ('Cinnamon','kg'), ('Turmeric','kg'),
  ('Ginger','kg'), ('Arecanut','kg');

-- ============ PURCHASES ============
CREATE TABLE public.purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
  farmer_id UUID NOT NULL REFERENCES public.farmers(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  vehicle_number TEXT,
  bags INTEGER,
  gross_weight NUMERIC(12,3) NOT NULL DEFAULT 0,
  tare_weight NUMERIC(12,3) NOT NULL DEFAULT 0,
  net_weight NUMERIC(12,3) NOT NULL DEFAULT 0,
  moisture NUMERIC(6,2),
  grade TEXT,
  rate NUMERIC(12,2) NOT NULL DEFAULT 0,
  bonus NUMERIC(12,2) NOT NULL DEFAULT 0,
  deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  gross_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  final_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  remarks TEXT,
  staff_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  whatsapp_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_purchases_farmer ON public.purchases (farmer_id);
CREATE INDEX idx_purchases_product ON public.purchases (product_id);
CREATE INDEX idx_purchases_date ON public.purchases (purchase_date DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchases TO authenticated;
GRANT ALL ON public.purchases TO service_role;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in can read purchases" ON public.purchases FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff+ can insert purchases" ON public.purchases FOR INSERT TO authenticated WITH CHECK (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[]));
CREATE POLICY "Staff+ can update purchases" ON public.purchases FOR UPDATE TO authenticated USING (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[])) WITH CHECK (public.current_user_has_any_role(ARRAY['admin','staff','accountant']::public.app_role[]));
CREATE POLICY "Admin can delete purchases" ON public.purchases FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER trg_purchases_updated_at BEFORE UPDATE ON public.purchases FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============ SETTINGS ============
CREATE TABLE public.settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name TEXT NOT NULL DEFAULT 'Graamya Spices',
  company_logo_url TEXT,
  whatsapp_template TEXT NOT NULL DEFAULT 'Dear {{farmer_name}}

Thank you for supplying your produce to {{company_name}}.

Product: {{product}}
Weight: {{net_weight}} Kg
Rate: ₹{{rate}}
Gross Amount: ₹{{gross_amount}}
Deduction: ₹{{deduction}}
Final Amount: ₹{{final_amount}}
Date: {{purchase_date}}

Thank you.
{{company_name}}',
  currency TEXT NOT NULL DEFAULT '₹',
  default_unit TEXT NOT NULL DEFAULT 'kg',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.settings TO authenticated;
GRANT ALL ON public.settings TO service_role;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in can read settings" ON public.settings FOR SELECT TO authenticated USING (true);
CREATE POLICY "Admin can update settings" ON public.settings FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admin can insert settings" ON public.settings FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.settings (id) VALUES (1);

-- ============ 20260702170239_c2b72cc6-c057-40f4-9c1e-68cc8ba84013.sql ============

REVOKE EXECUTE ON FUNCTION public.has_role(UUID, public.app_role) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.current_user_has_any_role(public.app_role[]) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- ============ 20260706161836_5e677a0b-b175-4434-8b76-de100999e019.sql ============

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS receipt_no TEXT,
  ADD COLUMN IF NOT EXISTS raw_qty_kg NUMERIC(12,3),
  ADD COLUMN IF NOT EXISTS sacks_count INTEGER,
  ADD COLUMN IF NOT EXISTS dryer_no TEXT,
  ADD COLUMN IF NOT EXISTS drying_date DATE,
  ADD COLUMN IF NOT EXISTS drying_time TIME,
  ADD COLUMN IF NOT EXISTS polishing_date DATE,
  ADD COLUMN IF NOT EXISTS polishing_time TIME,
  ADD COLUMN IF NOT EXISTS dry_qty_kg NUMERIC(12,3),
  ADD COLUMN IF NOT EXISTS dry_sacks_count INTEGER,
  ADD COLUMN IF NOT EXISTS drying_ratio NUMERIC(8,3);

INSERT INTO public.farmers (name, mobile, whatsapp, village, district)
VALUES
  ('Goutham Shoolapara', '9845012345', '9845012345', 'Shoolapara', 'Wayanad'),
  ('Ravi Kumar',         '9845098765', '9845098765', 'Meppadi',    'Wayanad'),
  ('Suresh Nair',        '9847012312', '9847012312', 'Sulthan Bathery', 'Wayanad'),
  ('Anitha Devi',        '9846543210', '9846543210', 'Kalpetta',   'Wayanad'),
  ('Mohan Das',          '9847777777', '9847777777', 'Vythiri',    'Wayanad')
ON CONFLICT (mobile) DO NOTHING;

INSERT INTO public.purchases (
  receipt_no, purchase_date, farmer_id, product_id,
  raw_qty_kg, sacks_count, dryer_no, drying_date, polishing_date,
  dry_qty_kg, dry_sacks_count, drying_ratio,
  gross_weight, tare_weight, net_weight, rate, gross_amount, final_amount
)
SELECT r.receipt_no, r.purchase_date, f.id, p.id,
       r.raw_qty, r.sacks, r.dryer, r.drying_date, r.polishing_date,
       r.dry_qty, r.dry_sacks, ROUND(r.raw_qty / NULLIF(r.dry_qty,0), 3),
       r.raw_qty, 0, r.raw_qty, 1600, r.raw_qty*1600, r.raw_qty*1600
FROM (VALUES
  ('2327','2026-04-02'::date, 148.00, 6, '3', '2026-04-02'::date, '2026-04-03'::date, 29.95, 1),
  ('2329','2026-04-03'::date, 137.00, 5, '5', '2026-04-03'::date, '2026-04-04'::date, 27.45, 1),
  ('2339','2026-04-04'::date, 139.00, 6, '4', '2026-04-04'::date, '2026-04-05'::date, 26.50, 1),
  ('2354','2026-04-06'::date,  92.00, 4, '5', '2026-04-06'::date, '2026-04-07'::date, 18.35, 1),
  ('2363','2026-04-07'::date, 142.00, 5, '4', '2026-04-07'::date, '2026-04-08'::date, 28.55, 1),
  ('2374','2026-04-08'::date, 104.00, 4, '2', '2026-04-08'::date, '2026-04-09'::date, 20.75, 1),
  ('2395','2026-04-11'::date, 109.00, 5, '4', '2026-04-11'::date, '2026-04-12'::date, 21.15, 1),
  ('2426','2026-04-16'::date,  68.00, 3, '2', '2026-04-16'::date, '2026-04-17'::date, 26.30, 1)
) AS r(receipt_no, purchase_date, raw_qty, sacks, dryer, drying_date, polishing_date, dry_qty, dry_sacks)
CROSS JOIN LATERAL (SELECT id FROM public.farmers WHERE mobile = '9845012345' LIMIT 1) f
CROSS JOIN LATERAL (SELECT id FROM public.products WHERE name = 'Cardamom' LIMIT 1) p
WHERE NOT EXISTS (SELECT 1 FROM public.purchases WHERE receipt_no = r.receipt_no);

-- ============ 20260706170613_6b2ddecb-965d-4976-827a-367a68a8c51c.sql ============
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS used_transportation boolean NOT NULL DEFAULT false;
-- ============ 20260708061524_7d7799ff-3ed6-4ac5-a3c9-5e3694fb8331.sql ============

ALTER TABLE public.purchases ALTER COLUMN product_id DROP NOT NULL;
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE public.purchases ADD CONSTRAINT purchases_payment_status_check CHECK (payment_status IN ('pending','partial','paid'));

-- ============ 20260709032656_3cadeca1-a4d5-4b50-b425-bad88aa8b78d.sql ============

-- 1) Drop all role-gated policies
DROP POLICY IF EXISTS "Admin can delete farmers" ON public.farmers;
DROP POLICY IF EXISTS "Staff+ can insert farmers" ON public.farmers;
DROP POLICY IF EXISTS "Staff+ can update farmers" ON public.farmers;
DROP POLICY IF EXISTS "Signed-in can read farmers" ON public.farmers;

DROP POLICY IF EXISTS "Admin can delete products" ON public.products;
DROP POLICY IF EXISTS "Staff+ can insert products" ON public.products;
DROP POLICY IF EXISTS "Staff+ can update products" ON public.products;
DROP POLICY IF EXISTS "Signed-in can read products" ON public.products;

DROP POLICY IF EXISTS "Admin can delete purchases" ON public.purchases;
DROP POLICY IF EXISTS "Staff+ can insert purchases" ON public.purchases;
DROP POLICY IF EXISTS "Staff+ can update purchases" ON public.purchases;
DROP POLICY IF EXISTS "Signed-in can read purchases" ON public.purchases;

DROP POLICY IF EXISTS "Admin can insert settings" ON public.settings;
DROP POLICY IF EXISTS "Admin can update settings" ON public.settings;
DROP POLICY IF EXISTS "Signed-in can read settings" ON public.settings;

-- 2) Replace with authenticated-only, unrestricted policies
CREATE POLICY "Authenticated full access" ON public.farmers
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Authenticated full access" ON public.products
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Authenticated full access" ON public.purchases
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Authenticated full access" ON public.settings
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- 3) Payment tracking columns
ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS amount_paid numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pending_amount numeric NOT NULL DEFAULT 0;

-- 4) Backfill pending_amount for existing rows based on payment_status + gross_amount
UPDATE public.purchases
SET amount_paid = CASE WHEN payment_status = 'paid' THEN gross_amount ELSE 0 END,
    pending_amount = CASE WHEN payment_status = 'paid' THEN 0 ELSE gross_amount END
WHERE amount_paid = 0 AND pending_amount = 0;

-- ============ 20260710025400_f9b3c9b7-104f-4944-a764-480396edfcdb.sql ============

-- SORTING TABLE
CREATE TABLE public.sorting (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  receipt_no TEXT,
  sort_date DATE NOT NULL DEFAULT CURRENT_DATE,
  customer_name TEXT NOT NULL,
  quantity_kg NUMERIC(12,3),
  start_time TIME,
  end_time TIME,
  rate_per_kg NUMERIC(12,2),
  amount NUMERIC(14,2),
  sacks_used_and_paid INTEGER,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sorting TO authenticated;
GRANT ALL ON public.sorting TO service_role;

ALTER TABLE public.sorting ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Any signed-in user can manage sorting"
  ON public.sorting FOR ALL TO authenticated
  USING (true) WITH CHECK (true);

CREATE TRIGGER sorting_set_updated_at
  BEFORE UPDATE ON public.sorting
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX sorting_sort_date_idx ON public.sorting (sort_date DESC);

-- PAYMENTS TABLE
CREATE TABLE public.payments (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  kind TEXT NOT NULL CHECK (kind IN ('collection','sorting','other')),
  direction TEXT NOT NULL DEFAULT 'in' CHECK (direction IN ('in','out')),
  farmer_id UUID REFERENCES public.farmers(id) ON DELETE SET NULL,
  party_name TEXT,
  purchase_id UUID REFERENCES public.purchases(id) ON DELETE SET NULL,
  sorting_id UUID REFERENCES public.sorting(id) ON DELETE SET NULL,
  amount NUMERIC(14,2) NOT NULL,
  method TEXT,
  reference_no TEXT,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO authenticated;
GRANT ALL ON public.payments TO service_role;

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Any signed-in user can manage payments"
  ON public.payments FOR ALL TO authenticated
  USING (true) WITH CHECK (true);

CREATE TRIGGER payments_set_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX payments_date_idx ON public.payments (payment_date DESC);
CREATE INDEX payments_farmer_idx ON public.payments (farmer_id);
CREATE INDEX payments_purchase_idx ON public.payments (purchase_id);
CREATE INDEX payments_sorting_idx ON public.payments (sorting_id);

-- SEED CARDAMOM AS DEFAULT PRODUCT
UPDATE public.products SET active = false;

INSERT INTO public.products (name, unit, active)
SELECT 'Cardamom', 'kg', true
WHERE NOT EXISTS (SELECT 1 FROM public.products WHERE lower(name) = 'cardamom');

UPDATE public.products SET active = true, unit = COALESCE(unit,'kg')
WHERE lower(name) = 'cardamom';

-- REMOVE VILLAGE
ALTER TABLE public.farmers DROP COLUMN IF EXISTS village;

-- ============ 20260711044432_f798a48f-d0b4-48a7-94b9-cf7fa6e48d88.sql ============

ALTER TABLE public.sorting
  ADD COLUMN IF NOT EXISTS amount_paid numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pending_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending';

-- Backfill pending_amount for existing rows
UPDATE public.sorting SET pending_amount = COALESCE(amount, 0) - COALESCE(amount_paid, 0)
  WHERE pending_amount = 0 AND amount IS NOT NULL AND amount_paid = 0;

-- ============ 20260712063842_d996076f-4b71-4eb2-877f-5db7279a4141.sql ============

-- Add customer phone to sorting for WhatsApp
ALTER TABLE public.sorting ADD COLUMN IF NOT EXISTS customer_phone text;

-- Ensure updated_at is auto-maintained on edits (for "Last edited" stamps)
DROP TRIGGER IF EXISTS trg_purchases_updated_at ON public.purchases;
CREATE TRIGGER trg_purchases_updated_at
  BEFORE UPDATE ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_sorting_updated_at ON public.sorting;
CREATE TRIGGER trg_sorting_updated_at
  BEFORE UPDATE ON public.sorting
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============ 20260714170011_0971e128-77ac-4ffd-8361-b92c55a8d130.sql ============

-- 1. Wipe transactional data (safe order: children first)
TRUNCATE TABLE public.payments RESTART IDENTITY CASCADE;
TRUNCATE TABLE public.sorting RESTART IDENTITY CASCADE;
TRUNCATE TABLE public.purchases RESTART IDENTITY CASCADE;
TRUNCATE TABLE public.farmers RESTART IDENTITY CASCADE;

-- 2. Farmers: farm location
ALTER TABLE public.farmers
  ADD COLUMN IF NOT EXISTS farm_location TEXT;
CREATE INDEX IF NOT EXISTS idx_farmers_farm_location ON public.farmers (farm_location);
CREATE INDEX IF NOT EXISTS idx_farmers_name_lower ON public.farmers (LOWER(name));
CREATE INDEX IF NOT EXISTS idx_farmers_mobile ON public.farmers (mobile);

-- 3. Purchases: new operational fields
ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS order_no TEXT,
  ADD COLUMN IF NOT EXISTS dispatch_status TEXT NOT NULL DEFAULT 'in_warehouse',
  ADD COLUMN IF NOT EXISTS dispatch_type TEXT,
  ADD COLUMN IF NOT EXISTS dispatch_date DATE,
  ADD COLUMN IF NOT EXISTS dispatched_by UUID,
  ADD COLUMN IF NOT EXISTS collection_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS additional_charges NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS additional_comments TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_purchases_order_no
  ON public.purchases (order_no) WHERE order_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_purchases_dispatch_status ON public.purchases (dispatch_status);
CREATE INDEX IF NOT EXISTS idx_purchases_collection_status ON public.purchases (collection_status);
CREATE INDEX IF NOT EXISTS idx_purchases_purchase_date ON public.purchases (purchase_date DESC);

-- 4. Sorting: additional charges
ALTER TABLE public.sorting
  ADD COLUMN IF NOT EXISTS additional_charges NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS additional_reason TEXT,
  ADD COLUMN IF NOT EXISTS additional_comments TEXT;

-- 5. Payments: additional charges
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS additional_charges NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS additional_comments TEXT;

-- 6. Daily order sequence table + generator
CREATE TABLE IF NOT EXISTS public.order_sequences (
  seq_date DATE PRIMARY KEY,
  last_seq INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.order_sequences TO authenticated;
GRANT ALL ON public.order_sequences TO service_role;
ALTER TABLE public.order_sequences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "seq read auth" ON public.order_sequences;
CREATE POLICY "seq read auth" ON public.order_sequences FOR SELECT TO authenticated USING (true);

CREATE OR REPLACE FUNCTION public.generate_order_no(p_date DATE DEFAULT CURRENT_DATE)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seq INT;
  v_code TEXT;
BEGIN
  INSERT INTO public.order_sequences (seq_date, last_seq)
    VALUES (p_date, 1)
  ON CONFLICT (seq_date) DO UPDATE
    SET last_seq = public.order_sequences.last_seq + 1,
        updated_at = now()
  RETURNING last_seq INTO v_seq;

  v_code := 'R' || to_char(p_date, 'DDMMYY') || lpad(v_seq::text, 3, '0');
  RETURN v_code;
END;
$$;
GRANT EXECUTE ON FUNCTION public.generate_order_no(DATE) TO authenticated;

-- 7. Auto-assign order_no on insert if not provided
CREATE OR REPLACE FUNCTION public.assign_purchase_order_no()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.order_no IS NULL OR NEW.order_no = '' THEN
    NEW.order_no := public.generate_order_no(COALESCE(NEW.purchase_date, CURRENT_DATE));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_purchase_order_no ON public.purchases;
CREATE TRIGGER trg_assign_purchase_order_no
BEFORE INSERT ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.assign_purchase_order_no();

-- ============ 20260715050233_48bfe281-bbec-4f9e-902a-4073a992ac3d.sql ============
-- Enforce unique manual sorting receipt numbers (when provided)
CREATE UNIQUE INDEX IF NOT EXISTS sorting_receipt_no_unique
  ON public.sorting (receipt_no)
  WHERE receipt_no IS NOT NULL AND receipt_no <> '';

-- Drop the removed sorting additional_reason column if present
ALTER TABLE public.sorting DROP COLUMN IF EXISTS additional_reason;

-- Trigger: auto-derive purchases.payment_status from amount_paid/final total
CREATE OR REPLACE FUNCTION public.purchases_autoderive_payment_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  total NUMERIC;
  paid NUMERIC;
BEGIN
  total := COALESCE(NEW.gross_amount, 0);
  paid := COALESCE(NEW.amount_paid, 0);
  NEW.pending_amount := GREATEST(0, total - paid);
  IF paid <= 0 THEN
    NEW.payment_status := 'pending';
  ELSIF paid >= total THEN
    NEW.payment_status := 'paid';
  ELSE
    NEW.payment_status := 'partial';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_purchases_autoderive_payment_status ON public.purchases;
CREATE TRIGGER trg_purchases_autoderive_payment_status
BEFORE INSERT OR UPDATE OF amount_paid, gross_amount ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.purchases_autoderive_payment_status();
-- ============ 20260716043307_1f8c5087-02b9-426e-9956-fcf5e243b734.sql ============

CREATE TABLE IF NOT EXISTS public.warehousing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_no TEXT UNIQUE,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  reference_no TEXT,
  farmer_id UUID REFERENCES public.farmers(id) ON DELETE SET NULL,
  farmer_name TEXT NOT NULL,
  commodity TEXT NOT NULL,
  grade TEXT,
  net_weight NUMERIC(12,2) NOT NULL DEFAULT 0,
  num_sacks INTEGER DEFAULT 0,
  warehouse_in_date DATE NOT NULL DEFAULT CURRENT_DATE,
  warehouse_out_date DATE,
  storage_days INTEGER NOT NULL DEFAULT 0,
  rate_per_kg_per_day NUMERIC(8,4) NOT NULL DEFAULT 0.10,
  warehouse_charge NUMERIC(14,2) NOT NULL DEFAULT 0,
  remarks TEXT,
  status TEXT NOT NULL DEFAULT 'in_storage',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.warehousing TO authenticated;
GRANT ALL ON public.warehousing TO service_role;
ALTER TABLE public.warehousing ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated can read warehousing" ON public.warehousing FOR SELECT TO authenticated USING (true);
CREATE POLICY "Authenticated can insert warehousing" ON public.warehousing FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Authenticated can update warehousing" ON public.warehousing FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated can delete warehousing" ON public.warehousing FOR DELETE TO authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.warehouse_sequences (
  seq_date DATE PRIMARY KEY,
  last_seq INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.warehouse_sequences TO authenticated;
GRANT ALL ON public.warehouse_sequences TO service_role;
ALTER TABLE public.warehouse_sequences ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth all warehouse_sequences" ON public.warehouse_sequences FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.generate_warehouse_entry_no(p_date DATE DEFAULT CURRENT_DATE)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_seq INT;
BEGIN
  INSERT INTO public.warehouse_sequences (seq_date, last_seq) VALUES (p_date, 1)
  ON CONFLICT (seq_date) DO UPDATE SET last_seq = public.warehouse_sequences.last_seq + 1, updated_at = now()
  RETURNING last_seq INTO v_seq;
  RETURN 'W' || to_char(p_date, 'DDMMYY') || lpad(v_seq::text, 3, '0');
END; $$;

CREATE OR REPLACE FUNCTION public.warehousing_before_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.entry_no IS NULL OR NEW.entry_no = '') THEN
    NEW.entry_no := public.generate_warehouse_entry_no(COALESCE(NEW.entry_date, CURRENT_DATE));
  END IF;
  NEW.storage_days := GREATEST(0, COALESCE(NEW.warehouse_out_date, CURRENT_DATE) - NEW.warehouse_in_date);
  NEW.warehouse_charge := ROUND(COALESCE(NEW.net_weight,0) * NEW.storage_days * COALESCE(NEW.rate_per_kg_per_day, 0.10), 2);
  IF TG_OP = 'UPDATE' THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER warehousing_bw
  BEFORE INSERT OR UPDATE ON public.warehousing
  FOR EACH ROW EXECUTE FUNCTION public.warehousing_before_write();

-- ============ 20260718142744_0744555f-39d1-48bd-9721-17bbb428eedd.sql ============

-- Create the admin auth user if not exists
DO $$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = 'routesagro@gmail.com';
  IF v_user_id IS NULL THEN
    v_user_id := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email,
      encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', v_user_id, 'authenticated', 'authenticated',
      'routesagro@gmail.com',
      crypt('Routesadmin@123', gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"full_name":"Routes Admin"}'::jsonb,
      now(), now(), '', '', '', ''
    );
    INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    VALUES (gen_random_uuid(), v_user_id, v_user_id::text, jsonb_build_object('sub', v_user_id::text, 'email', 'routesagro@gmail.com', 'email_verified', true), 'email', now(), now(), now());
  ELSE
    UPDATE auth.users
      SET encrypted_password = crypt('Routesadmin@123', gen_salt('bf')),
          email_confirmed_at = COALESCE(email_confirmed_at, now()),
          updated_at = now()
      WHERE id = v_user_id;
  END IF;
END $$;

-- ============ 20260719032238_137e3fe2-595b-491b-bb2e-f25feee416b2.sql ============

ALTER TABLE public.warehousing
  ADD COLUMN IF NOT EXISTS total_amount NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS amount_received NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pending_amount NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending';

CREATE OR REPLACE FUNCTION public.warehousing_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  total NUMERIC;
  paid NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.entry_no IS NULL OR NEW.entry_no = '') THEN
    NEW.entry_no := public.generate_warehouse_entry_no(COALESCE(NEW.entry_date, CURRENT_DATE));
  END IF;
  NEW.storage_days := GREATEST(0, COALESCE(NEW.warehouse_out_date, CURRENT_DATE) - NEW.warehouse_in_date);
  NEW.warehouse_charge := ROUND(COALESCE(NEW.net_weight,0) * NEW.storage_days * COALESCE(NEW.rate_per_kg_per_day, 0.10), 2);

  -- Payment derivation. If total_amount is 0, fall back to computed warehouse_charge.
  total := COALESCE(NULLIF(NEW.total_amount, 0), NEW.warehouse_charge, 0);
  NEW.total_amount := total;
  paid := COALESCE(NEW.amount_received, 0);
  IF paid > total THEN paid := total; END IF;
  NEW.amount_received := paid;
  NEW.pending_amount := GREATEST(0, total - paid);
  IF paid <= 0 THEN NEW.payment_status := 'pending';
  ELSIF paid >= total THEN NEW.payment_status := 'paid';
  ELSE NEW.payment_status := 'partial';
  END IF;

  IF TG_OP = 'UPDATE' THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END;
$function$;

-- ============ 20260720024736_4fffc424-df67-4b33-bb67-63e938b43251.sql ============

ALTER TABLE public.warehousing ADD COLUMN IF NOT EXISTS customer_phone TEXT;

CREATE OR REPLACE FUNCTION public.warehousing_before_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  total NUMERIC;
  paid NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.entry_no IS NULL OR NEW.entry_no = '') THEN
    NEW.entry_no := public.generate_warehouse_entry_no(COALESCE(NEW.entry_date, CURRENT_DATE));
  END IF;
  NEW.storage_days := GREATEST(0, COALESCE(NEW.warehouse_out_date, CURRENT_DATE) - NEW.warehouse_in_date);
  NEW.warehouse_charge := ROUND(COALESCE(NEW.net_weight,0) * NEW.storage_days * COALESCE(NEW.rate_per_kg_per_day, 0.10), 2);

  -- Payment: keep totals numerically consistent but DO NOT override payment_status if caller supplied it.
  total := COALESCE(NULLIF(NEW.total_amount, 0), NEW.warehouse_charge, 0);
  NEW.total_amount := total;
  paid := COALESCE(NEW.amount_received, 0);
  IF paid < 0 THEN paid := 0; END IF;
  NEW.amount_received := paid;
  NEW.pending_amount := GREATEST(0, total - paid);

  -- Only auto-set payment_status when missing (manual override allowed).
  IF NEW.payment_status IS NULL OR NEW.payment_status = '' THEN
    IF paid <= 0 THEN NEW.payment_status := 'pending';
    ELSIF paid >= total THEN NEW.payment_status := 'paid';
    ELSE NEW.payment_status := 'partial';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END;
$function$;

-- ============ 20260722033916_5dba6c97-78f6-4664-93c7-09f7ac40f81f.sql ============

DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM auth.users WHERE email='routesagro@gmail.com';
  IF v_id IS NULL THEN
    v_id := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data, is_super_admin, is_sso_user
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      'routesagro@gmail.com', crypt('Routesadmin@123', gen_salt('bf')),
      now(), now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"full_name":"Routes Admin"}'::jsonb, false, false
    );
  ELSE
    UPDATE auth.users
      SET encrypted_password = crypt('Routesadmin@123', gen_salt('bf')),
          email_confirmed_at = COALESCE(email_confirmed_at, now()),
          updated_at = now()
      WHERE id = v_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE provider='email' AND user_id=v_id) THEN
    INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
    VALUES (gen_random_uuid(), v_id,
      jsonb_build_object('sub', v_id::text, 'email', 'routesagro@gmail.com', 'email_verified', true),
      'email', 'routesagro@gmail.com', now(), now(), now());
  END IF;
END $$;

-- ============ 20260723023435_7549515b-4311-429f-9fd6-3a345355f5b0.sql ============

INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data, is_super_admin, is_sso_user, is_anonymous
) VALUES (
  '00000000-0000-0000-0000-000000000000',
  gen_random_uuid(),
  'authenticated', 'authenticated',
  'routesagro@gmail.com',
  crypt('Routesadmin@123', gen_salt('bf')),
  now(), now(), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb,
  false, false, false
);

-- ============ 20260723023613_9e458b35-268d-42bd-b2a2-da26d77aa290.sql ============

INSERT INTO public.profiles (id, full_name)
VALUES ('7beb6c20-a7a0-4786-a7db-e7d155ac71fb', 'Routes Admin')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
VALUES ('7beb6c20-a7a0-4786-a7db-e7d155ac71fb', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;

-- ============ 20260723024031_f99b2e0c-5eef-406d-ae5f-ec0f722ff56c.sql ============
UPDATE auth.users
SET
  confirmation_token = COALESCE(confirmation_token, ''),
  recovery_token = COALESCE(recovery_token, ''),
  email_change_token_new = COALESCE(email_change_token_new, ''),
  email_change_token_current = COALESCE(email_change_token_current, ''),
  phone_change_token = COALESCE(phone_change_token, ''),
  reauthentication_token = COALESCE(reauthentication_token, '')
WHERE lower(email) = 'routesagro@gmail.com';
-- ============ 20260723024105_665a76f1-a0cd-4503-b234-83d240c6e7c1.sql ============
UPDATE auth.users
SET
  aud = COALESCE(aud, 'authenticated'),
  role = COALESCE(role, 'authenticated'),
  confirmation_token = COALESCE(confirmation_token, ''),
  recovery_token = COALESCE(recovery_token, ''),
  email_change_token_new = COALESCE(email_change_token_new, ''),
  email_change = COALESCE(email_change, ''),
  phone = COALESCE(phone, ''),
  phone_change = COALESCE(phone_change, ''),
  phone_change_token = COALESCE(phone_change_token, ''),
  email_change_token_current = COALESCE(email_change_token_current, ''),
  reauthentication_token = COALESCE(reauthentication_token, '')
WHERE lower(email) = 'routesagro@gmail.com';
-- ============ 20260724032009_f8b2164e-ca3c-4cf8-ad96-5f445c79bc22.sql ============
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchases','sorting','warehousing','payments','farmers']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', t);
  END LOOP;
END $$;
