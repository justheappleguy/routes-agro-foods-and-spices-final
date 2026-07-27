
ALTER TABLE public.purchases ALTER COLUMN product_id DROP NOT NULL;
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE public.purchases ADD CONSTRAINT purchases_payment_status_check CHECK (payment_status IN ('pending','partial','paid'));
