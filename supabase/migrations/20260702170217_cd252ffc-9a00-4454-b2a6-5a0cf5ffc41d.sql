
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
