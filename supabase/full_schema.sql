-- =====================================================================
-- Routes Operations — COMPLETE SCHEMA (single consolidated migration)
-- Target: your own Supabase project. Run once in the SQL Editor.
-- Idempotent: safe to re-run.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =====================================================================
-- 1. ENUMS
-- =====================================================================
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('admin', 'staff', 'accountant', 'owner');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- =====================================================================
-- 2. SHARED FUNCTIONS
-- =====================================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

-- =====================================================================
-- 3. PROFILES
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name  TEXT,
  phone      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Signed-in users can read profiles" ON public.profiles;
CREATE POLICY "Signed-in users can read profiles" ON public.profiles
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles
  FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

-- =====================================================================
-- 4. USER ROLES + ROLE FUNCTIONS
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.user_roles (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role       public.app_role NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
CREATE INDEX IF NOT EXISTS idx_user_roles_user ON public.user_roles (user_id);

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

DROP POLICY IF EXISTS "Users can read their own roles" ON public.user_roles;
CREATE POLICY "Users can read their own roles" ON public.user_roles
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins can insert roles" ON public.user_roles;
CREATE POLICY "Admins can insert roles" ON public.user_roles
  FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins can delete roles" ON public.user_roles;
CREATE POLICY "Admins can delete roles" ON public.user_roles
  FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- New user -> profile + role (first user becomes admin)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE is_first BOOLEAN;
BEGIN
  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.raw_user_meta_data->>'phone'
  )
  ON CONFLICT (id) DO NOTHING;

  SELECT NOT EXISTS (SELECT 1 FROM public.user_roles) INTO is_first;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, CASE WHEN is_first THEN 'admin'::public.app_role ELSE 'staff'::public.app_role END)
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

REVOKE EXECUTE ON FUNCTION public.has_role(UUID, public.app_role) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.current_user_has_any_role(public.app_role[]) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- =====================================================================
-- 5. FARMERS
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.farmers (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  mobile         TEXT NOT NULL UNIQUE,
  whatsapp       TEXT,
  farm_location  TEXT,
  panchayat      TEXT,
  district       TEXT,
  address        TEXT,
  bank_name      TEXT,
  account_number TEXT,
  ifsc_code      TEXT,
  notes          TEXT,
  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_farmers_mobile        ON public.farmers (mobile);
CREATE INDEX IF NOT EXISTS idx_farmers_name          ON public.farmers (name);
CREATE INDEX IF NOT EXISTS idx_farmers_name_lower    ON public.farmers (LOWER(name));
CREATE INDEX IF NOT EXISTS idx_farmers_farm_location ON public.farmers (farm_location);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.farmers TO authenticated;
GRANT ALL ON public.farmers TO service_role;
ALTER TABLE public.farmers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated full access" ON public.farmers;
CREATE POLICY "Authenticated full access" ON public.farmers
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP TRIGGER IF EXISTS trg_farmers_updated_at ON public.farmers;
CREATE TRIGGER trg_farmers_updated_at BEFORE UPDATE ON public.farmers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =====================================================================
-- 6. PRODUCTS
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.products (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL UNIQUE,
  unit       TEXT NOT NULL DEFAULT 'kg',
  active     BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
GRANT ALL ON public.products TO service_role;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated full access" ON public.products;
CREATE POLICY "Authenticated full access" ON public.products
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Cardamom is the active default product
INSERT INTO public.products (name, unit, active)
SELECT 'Cardamom', 'kg', true
WHERE NOT EXISTS (SELECT 1 FROM public.products WHERE lower(name) = 'cardamom');
UPDATE public.products SET active = true WHERE lower(name) = 'cardamom';

-- =====================================================================
-- 7. ORDER SEQUENCES + ORDER NUMBER GENERATOR
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.order_sequences (
  seq_date   DATE PRIMARY KEY,
  last_seq   INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.order_sequences TO authenticated;
GRANT ALL ON public.order_sequences TO service_role;
ALTER TABLE public.order_sequences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "seq read auth" ON public.order_sequences;
CREATE POLICY "seq read auth" ON public.order_sequences
  FOR SELECT TO authenticated USING (true);

CREATE OR REPLACE FUNCTION public.generate_order_no(p_date DATE DEFAULT CURRENT_DATE)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_seq INT;
BEGIN
  INSERT INTO public.order_sequences (seq_date, last_seq) VALUES (p_date, 1)
  ON CONFLICT (seq_date) DO UPDATE
    SET last_seq = public.order_sequences.last_seq + 1, updated_at = now()
  RETURNING last_seq INTO v_seq;
  RETURN 'R' || to_char(p_date, 'DDMMYY') || lpad(v_seq::text, 3, '0');
END;
$$;
GRANT EXECUTE ON FUNCTION public.generate_order_no(DATE) TO authenticated;

-- =====================================================================
-- 8. PURCHASES (collection + drying + dispatch + payments)
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.purchases (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no            TEXT,
  receipt_no          TEXT,
  purchase_date       DATE NOT NULL DEFAULT CURRENT_DATE,
  farmer_id           UUID NOT NULL REFERENCES public.farmers(id) ON DELETE RESTRICT,
  product_id          UUID REFERENCES public.products(id) ON DELETE RESTRICT,
  vehicle_number      TEXT,
  bags                INTEGER,
  gross_weight        NUMERIC(12,3) NOT NULL DEFAULT 0,
  tare_weight         NUMERIC(12,3) NOT NULL DEFAULT 0,
  net_weight          NUMERIC(12,3) NOT NULL DEFAULT 0,
  moisture            NUMERIC(6,2),
  grade               TEXT,
  rate                NUMERIC(12,2) NOT NULL DEFAULT 0,
  bonus               NUMERIC(12,2) NOT NULL DEFAULT 0,
  deduction           NUMERIC(12,2) NOT NULL DEFAULT 0,
  gross_amount        NUMERIC(14,2) NOT NULL DEFAULT 0,
  final_amount        NUMERIC(14,2) NOT NULL DEFAULT 0,
  -- drying / polishing
  raw_qty_kg          NUMERIC(12,3),
  sacks_count         INTEGER,
  dryer_no            TEXT,
  drying_date         DATE,
  drying_time         TIME,
  polishing_date      DATE,
  polishing_time      TIME,
  dry_qty_kg          NUMERIC(12,3),
  dry_sacks_count     INTEGER,
  drying_ratio        NUMERIC(8,3),
  -- operations
  used_transportation BOOLEAN NOT NULL DEFAULT false,
  dispatch_status     TEXT NOT NULL DEFAULT 'in_warehouse',
  dispatch_type       TEXT,
  dispatch_date       DATE,
  dispatched_by       UUID,
  collection_status   TEXT NOT NULL DEFAULT 'pending',
  additional_charges  NUMERIC(12,2) NOT NULL DEFAULT 0,
  additional_comments TEXT,
  -- payments
  payment_status      TEXT NOT NULL DEFAULT 'pending',
  amount_paid         NUMERIC NOT NULL DEFAULT 0,
  pending_amount      NUMERIC NOT NULL DEFAULT 0,
  remarks             TEXT,
  staff_id            UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  whatsapp_sent_at    TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT purchases_payment_status_check CHECK (payment_status IN ('pending','partial','paid'))
);

CREATE INDEX IF NOT EXISTS idx_purchases_farmer            ON public.purchases (farmer_id);
CREATE INDEX IF NOT EXISTS idx_purchases_product           ON public.purchases (product_id);
CREATE INDEX IF NOT EXISTS idx_purchases_date              ON public.purchases (purchase_date DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_dispatch_status   ON public.purchases (dispatch_status);
CREATE INDEX IF NOT EXISTS idx_purchases_collection_status ON public.purchases (collection_status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchases_order_no
  ON public.purchases (order_no) WHERE order_no IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchases TO authenticated;
GRANT ALL ON public.purchases TO service_role;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated full access" ON public.purchases;
CREATE POLICY "Authenticated full access" ON public.purchases
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP TRIGGER IF EXISTS trg_purchases_updated_at ON public.purchases;
CREATE TRIGGER trg_purchases_updated_at BEFORE UPDATE ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.assign_purchase_order_no()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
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

CREATE OR REPLACE FUNCTION public.purchases_autoderive_payment_status()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE total NUMERIC; paid NUMERIC;
BEGIN
  total := COALESCE(NEW.gross_amount, 0);
  paid  := COALESCE(NEW.amount_paid, 0);
  NEW.pending_amount := GREATEST(0, total - paid);
  IF paid <= 0 THEN NEW.payment_status := 'pending';
  ELSIF paid >= total THEN NEW.payment_status := 'paid';
  ELSE NEW.payment_status := 'partial';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_purchases_autoderive_payment_status ON public.purchases;
CREATE TRIGGER trg_purchases_autoderive_payment_status
BEFORE INSERT OR UPDATE OF amount_paid, gross_amount ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.purchases_autoderive_payment_status();

-- =====================================================================
-- 9. SORTING
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.sorting (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no          TEXT,
  sort_date           DATE NOT NULL DEFAULT CURRENT_DATE,
  customer_name       TEXT NOT NULL,
  customer_phone      TEXT,
  quantity_kg         NUMERIC(12,3),
  start_time          TIME,
  end_time            TIME,
  rate_per_kg         NUMERIC(12,2),
  amount              NUMERIC(14,2),
  sacks_used_and_paid INTEGER,
  additional_charges  NUMERIC(12,2) NOT NULL DEFAULT 0,
  additional_comments TEXT,
  amount_paid         NUMERIC NOT NULL DEFAULT 0,
  pending_amount      NUMERIC NOT NULL DEFAULT 0,
  payment_status      TEXT NOT NULL DEFAULT 'pending',
  notes               TEXT,
  created_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sorting_sort_date_idx ON public.sorting (sort_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS sorting_receipt_no_unique
  ON public.sorting (receipt_no) WHERE receipt_no IS NOT NULL AND receipt_no <> '';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sorting TO authenticated;
GRANT ALL ON public.sorting TO service_role;
ALTER TABLE public.sorting ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Any signed-in user can manage sorting" ON public.sorting;
CREATE POLICY "Any signed-in user can manage sorting" ON public.sorting
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP TRIGGER IF EXISTS trg_sorting_updated_at ON public.sorting;
CREATE TRIGGER trg_sorting_updated_at BEFORE UPDATE ON public.sorting
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =====================================================================
-- 10. PAYMENTS
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.payments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_date        DATE NOT NULL DEFAULT CURRENT_DATE,
  kind                TEXT NOT NULL CHECK (kind IN ('collection','sorting','other')),
  direction           TEXT NOT NULL DEFAULT 'in' CHECK (direction IN ('in','out')),
  farmer_id           UUID REFERENCES public.farmers(id) ON DELETE SET NULL,
  party_name          TEXT,
  purchase_id         UUID REFERENCES public.purchases(id) ON DELETE SET NULL,
  sorting_id          UUID REFERENCES public.sorting(id) ON DELETE SET NULL,
  amount              NUMERIC(14,2) NOT NULL,
  additional_charges  NUMERIC(12,2) NOT NULL DEFAULT 0,
  additional_comments TEXT,
  method              TEXT,
  reference_no        TEXT,
  notes               TEXT,
  created_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payments_date_idx     ON public.payments (payment_date DESC);
CREATE INDEX IF NOT EXISTS payments_farmer_idx   ON public.payments (farmer_id);
CREATE INDEX IF NOT EXISTS payments_purchase_idx ON public.payments (purchase_id);
CREATE INDEX IF NOT EXISTS payments_sorting_idx  ON public.payments (sorting_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO authenticated;
GRANT ALL ON public.payments TO service_role;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Any signed-in user can manage payments" ON public.payments;
CREATE POLICY "Any signed-in user can manage payments" ON public.payments
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =====================================================================
-- 11. WAREHOUSING (+ entry-number sequence)
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.warehouse_sequences (
  seq_date   DATE PRIMARY KEY,
  last_seq   INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.warehouse_sequences TO authenticated;
GRANT ALL ON public.warehouse_sequences TO service_role;
ALTER TABLE public.warehouse_sequences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth all warehouse_sequences" ON public.warehouse_sequences;
CREATE POLICY "auth all warehouse_sequences" ON public.warehouse_sequences
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.warehousing (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_no            TEXT UNIQUE,
  entry_date          DATE NOT NULL DEFAULT CURRENT_DATE,
  reference_no        TEXT,
  farmer_id           UUID REFERENCES public.farmers(id) ON DELETE SET NULL,
  farmer_name         TEXT NOT NULL,
  customer_phone      TEXT,
  commodity           TEXT NOT NULL,
  grade               TEXT,
  net_weight          NUMERIC(12,2) NOT NULL DEFAULT 0,
  num_sacks           INTEGER DEFAULT 0,
  warehouse_in_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  warehouse_out_date  DATE,
  storage_days        INTEGER NOT NULL DEFAULT 0,
  rate_per_kg_per_day NUMERIC(8,4) NOT NULL DEFAULT 0.10,
  warehouse_charge    NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_amount        NUMERIC NOT NULL DEFAULT 0,
  amount_received     NUMERIC NOT NULL DEFAULT 0,
  pending_amount      NUMERIC NOT NULL DEFAULT 0,
  payment_status      TEXT NOT NULL DEFAULT 'pending',
  remarks             TEXT,
  status              TEXT NOT NULL DEFAULT 'in_storage',
  created_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_warehousing_farmer     ON public.warehousing (farmer_id);
CREATE INDEX IF NOT EXISTS idx_warehousing_entry_date ON public.warehousing (entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_warehousing_status     ON public.warehousing (status);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.warehousing TO authenticated;
GRANT ALL ON public.warehousing TO service_role;
ALTER TABLE public.warehousing ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated can read warehousing"   ON public.warehousing;
DROP POLICY IF EXISTS "Authenticated can insert warehousing" ON public.warehousing;
DROP POLICY IF EXISTS "Authenticated can update warehousing" ON public.warehousing;
DROP POLICY IF EXISTS "Authenticated can delete warehousing" ON public.warehousing;
CREATE POLICY "Authenticated can read warehousing"   ON public.warehousing FOR SELECT TO authenticated USING (true);
CREATE POLICY "Authenticated can insert warehousing" ON public.warehousing FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Authenticated can update warehousing" ON public.warehousing FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated can delete warehousing" ON public.warehousing FOR DELETE TO authenticated USING (true);

CREATE OR REPLACE FUNCTION public.generate_warehouse_entry_no(p_date DATE DEFAULT CURRENT_DATE)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_seq INT;
BEGIN
  INSERT INTO public.warehouse_sequences (seq_date, last_seq) VALUES (p_date, 1)
  ON CONFLICT (seq_date) DO UPDATE
    SET last_seq = public.warehouse_sequences.last_seq + 1, updated_at = now()
  RETURNING last_seq INTO v_seq;
  RETURN 'W' || to_char(p_date, 'DDMMYY') || lpad(v_seq::text, 3, '0');
END;
$$;
GRANT EXECUTE ON FUNCTION public.generate_warehouse_entry_no(DATE) TO authenticated;

CREATE OR REPLACE FUNCTION public.warehousing_before_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE total NUMERIC; paid NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.entry_no IS NULL OR NEW.entry_no = '') THEN
    NEW.entry_no := public.generate_warehouse_entry_no(COALESCE(NEW.entry_date, CURRENT_DATE));
  END IF;

  NEW.storage_days := GREATEST(0, COALESCE(NEW.warehouse_out_date, CURRENT_DATE) - NEW.warehouse_in_date);
  NEW.warehouse_charge := ROUND(COALESCE(NEW.net_weight,0) * NEW.storage_days * COALESCE(NEW.rate_per_kg_per_day, 0.10), 2);

  total := COALESCE(NULLIF(NEW.total_amount, 0), NEW.warehouse_charge, 0);
  NEW.total_amount := total;
  paid := GREATEST(0, COALESCE(NEW.amount_received, 0));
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
$$;

DROP TRIGGER IF EXISTS warehousing_bw ON public.warehousing;
CREATE TRIGGER warehousing_bw
BEFORE INSERT OR UPDATE ON public.warehousing
FOR EACH ROW EXECUTE FUNCTION public.warehousing_before_write();

-- =====================================================================
-- 12. SETTINGS (company + WhatsApp message template)
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.settings (
  id                INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name      TEXT NOT NULL DEFAULT 'Routes Agro Foods and Spices',
  company_logo_url  TEXT,
  whatsapp_template TEXT NOT NULL DEFAULT 'Dear {{farmer_name}}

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
  currency          TEXT NOT NULL DEFAULT '₹',
  default_unit      TEXT NOT NULL DEFAULT 'kg',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.settings TO authenticated;
GRANT ALL ON public.settings TO service_role;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated full access" ON public.settings;
CREATE POLICY "Authenticated full access" ON public.settings
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

INSERT INTO public.settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- =====================================================================
-- 13. STORAGE BUCKETS
-- Only one bucket is used (public company/branding assets). Safe no-op
-- if you don't upload logos.
-- =====================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('company-assets', 'company-assets', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public can read company assets" ON storage.objects;
CREATE POLICY "Public can read company assets" ON storage.objects
  FOR SELECT TO public USING (bucket_id = 'company-assets');

DROP POLICY IF EXISTS "Authenticated can upload company assets" ON storage.objects;
CREATE POLICY "Authenticated can upload company assets" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'company-assets');

DROP POLICY IF EXISTS "Authenticated can update company assets" ON storage.objects;
CREATE POLICY "Authenticated can update company assets" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'company-assets') WITH CHECK (bucket_id = 'company-assets');

DROP POLICY IF EXISTS "Authenticated can delete company assets" ON storage.objects;
CREATE POLICY "Authenticated can delete company assets" ON storage.objects
  FOR DELETE TO authenticated USING (bucket_id = 'company-assets');

-- =====================================================================
-- 14. REALTIME PUBLICATION
-- =====================================================================
DO $$
DECLARE t TEXT;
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

-- =====================================================================
-- 15. SEED ADMIN USER (email/password login)
-- Change the password after first sign-in.
-- =====================================================================
DO $$
DECLARE v_id UUID;
BEGIN
  SELECT id INTO v_id FROM auth.users WHERE lower(email) = 'routesagro@gmail.com';

  IF v_id IS NULL THEN
    v_id := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data,
      confirmation_token, recovery_token, email_change, email_change_token_new,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token,
      is_super_admin, is_sso_user, is_anonymous
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      'routesagro@gmail.com', crypt('Routesadmin@123', gen_salt('bf')),
      now(), now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"full_name":"Routes Admin"}'::jsonb,
      '', '', '', '', '', '', '', '',
      false, false, false
    );
  ELSE
    UPDATE auth.users SET
      encrypted_password         = crypt('Routesadmin@123', gen_salt('bf')),
      email_confirmed_at         = COALESCE(email_confirmed_at, now()),
      aud                        = COALESCE(aud, 'authenticated'),
      role                       = COALESCE(role, 'authenticated'),
      confirmation_token         = COALESCE(confirmation_token, ''),
      recovery_token             = COALESCE(recovery_token, ''),
      email_change               = COALESCE(email_change, ''),
      email_change_token_new     = COALESCE(email_change_token_new, ''),
      email_change_token_current = COALESCE(email_change_token_current, ''),
      phone_change               = COALESCE(phone_change, ''),
      phone_change_token         = COALESCE(phone_change_token, ''),
      reauthentication_token     = COALESCE(reauthentication_token, ''),
      updated_at                 = now()
    WHERE id = v_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE provider = 'email' AND user_id = v_id) THEN
    INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    VALUES (gen_random_uuid(), v_id, v_id::text,
      jsonb_build_object('sub', v_id::text, 'email', 'routesagro@gmail.com', 'email_verified', true),
      'email', now(), now(), now());
  END IF;

  INSERT INTO public.profiles (id, full_name) VALUES (v_id, 'Routes Admin')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role) VALUES (v_id, 'admin')
  ON CONFLICT (user_id, role) DO NOTHING;
END $$;

-- =====================================================================
-- DONE. In Supabase Dashboard: Authentication → Providers → enable
-- Email, and turn OFF "Confirm email" for instant staff sign-in.
-- =====================================================================
