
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
