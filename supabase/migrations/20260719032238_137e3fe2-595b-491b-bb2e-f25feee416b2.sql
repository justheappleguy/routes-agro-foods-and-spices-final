
ALTER TABLE public.warehousing
  ADD COLUMN IF NOT EXISTS total_amount NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS amount_received NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pending_amount NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending';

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

  -- Payment derivation. If total_amount is 0, fall back to computed warehouse_charge.
  total := COALESCE(NULLIF(NEW.total_amount, 0), NEW.warehouse_charge, 0);
  NEW.total_amount := total;
  paid := COALESCE(NEW.amount_received, 0);
  IF paid > total THEN paid := total; END IF;
  NEW.amount_received := paid;
  NEW.pending_amount := GREATEST(0, total - paid);
  IF paid <= 0 THEN NEW.payment_status := 'pending';
  ELSIF paid >= total THEN NEW.payment_status := 'paid';
  ELSE NEW.payment_status := 'partial';
  END IF;

  IF TG_OP = 'UPDATE' THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END;
$function$;
