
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
