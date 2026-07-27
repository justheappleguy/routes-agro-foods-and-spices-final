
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
