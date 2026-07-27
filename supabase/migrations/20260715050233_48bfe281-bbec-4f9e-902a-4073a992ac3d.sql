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