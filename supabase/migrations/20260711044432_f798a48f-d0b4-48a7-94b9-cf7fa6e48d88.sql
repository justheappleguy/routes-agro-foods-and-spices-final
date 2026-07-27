
ALTER TABLE public.sorting
  ADD COLUMN IF NOT EXISTS amount_paid numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pending_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending';

-- Backfill pending_amount for existing rows
UPDATE public.sorting SET pending_amount = COALESCE(amount, 0) - COALESCE(amount_paid, 0)
  WHERE pending_amount = 0 AND amount IS NOT NULL AND amount_paid = 0;
