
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
