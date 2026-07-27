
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
