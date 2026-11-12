-- Routes Agro Neon operational functions and triggers.
-- Apply after 0002_app_schema.sql and 0003_warehouse_dispatch_functions.sql.
-- Restores PostgreSQL business rules required by the data import and live workflows.
-- Safe to re-run: functions are replaced and triggers are dropped/recreated.

CREATE OR REPLACE FUNCTION public.generate_warehouse_entry_no(p_date date DEFAULT CURRENT_DATE)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_seq integer;
BEGIN
  INSERT INTO public.warehouse_sequences (seq_date, last_seq)
  VALUES (p_date, 1)
  ON CONFLICT (seq_date) DO UPDATE
    SET last_seq = public.warehouse_sequences.last_seq + 1,
        updated_at = now()
  RETURNING last_seq INTO v_seq;

  RETURN 'W' || to_char(p_date, 'DDMMYY') || lpad(v_seq::text, 3, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_original_balance_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'farmers' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.previous_balance_original :=
        COALESCE(NEW.previous_balance_original, NEW.previous_balance, 0);
    ELSE
      NEW.previous_balance_original := OLD.previous_balance_original;
    END IF;
  ELSIF TG_TABLE_NAME = 'farms' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.opening_balance_original :=
        COALESCE(NEW.opening_balance_original, NEW.opening_balance, 0);
    ELSE
      NEW.opening_balance_original := OLD.opening_balance_original;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.warehouse_lot_status_sync()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'approved' AND COALESCE(OLD.status, '') <> 'approved' THEN
    UPDATE public.purchases
       SET collection_status = 'in_godown'
     WHERE id = ANY(NEW.purchase_ids)
       AND COALESCE(dispatch_status, '') <> 'dispatched';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.warehousing_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_total numeric;
  v_paid numeric;
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.entry_no IS NULL OR NEW.entry_no = '') THEN
    NEW.entry_no := public.generate_warehouse_entry_no(
      COALESCE(NEW.entry_date, CURRENT_DATE)
    );
  END IF;

  NEW.storage_days :=
    GREATEST(0, COALESCE(NEW.warehouse_out_date, CURRENT_DATE) - NEW.warehouse_in_date);
  NEW.warehouse_charge :=
    ROUND(COALESCE(NEW.net_weight, 0) * NEW.storage_days *
      COALESCE(NEW.rate_per_kg_per_day, 0.10), 2);

  v_total := COALESCE(NULLIF(NEW.total_amount, 0), NEW.warehouse_charge, 0);
  NEW.total_amount := v_total;
  v_paid := GREATEST(0, COALESCE(NEW.amount_received, 0));
  NEW.amount_received := v_paid;
  NEW.pending_amount := GREATEST(0, v_total - v_paid);

  IF NEW.payment_status IS NULL OR NEW.payment_status = '' THEN
    IF v_paid <= 0 THEN
      NEW.payment_status := 'pending';
    ELSIF v_paid >= v_total THEN
      NEW.payment_status := 'paid';
    ELSE
      NEW.payment_status := 'partial';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_farmers_original_balance_immutable ON public.farmers;
CREATE TRIGGER trg_farmers_original_balance_immutable
BEFORE INSERT OR UPDATE ON public.farmers
FOR EACH ROW EXECUTE FUNCTION public.protect_original_balance_columns();

DROP TRIGGER IF EXISTS trg_farms_original_balance_immutable ON public.farms;
CREATE TRIGGER trg_farms_original_balance_immutable
BEFORE INSERT OR UPDATE ON public.farms
FOR EACH ROW EXECUTE FUNCTION public.protect_original_balance_columns();

DROP TRIGGER IF EXISTS trg_farmers_updated_at ON public.farmers;
CREATE TRIGGER trg_farmers_updated_at
BEFORE UPDATE ON public.farmers
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_farms_updated_at ON public.farms;
CREATE TRIGGER trg_farms_updated_at
BEFORE UPDATE ON public.farms
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
BEFORE UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_purchases_updated_at ON public.purchases;
CREATE TRIGGER trg_purchases_updated_at
BEFORE UPDATE ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS payments_set_updated_at ON public.payments;
CREATE TRIGGER payments_set_updated_at
BEFORE UPDATE ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS sorting_set_updated_at ON public.sorting;
CREATE TRIGGER sorting_set_updated_at
BEFORE UPDATE ON public.sorting
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS warehouse_lots_set_updated_at ON public.warehouse_lots;
CREATE TRIGGER warehouse_lots_set_updated_at
BEFORE UPDATE ON public.warehouse_lots
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS warehouse_lots_status_sync ON public.warehouse_lots;
CREATE TRIGGER warehouse_lots_status_sync
AFTER UPDATE OF status ON public.warehouse_lots
FOR EACH ROW EXECUTE FUNCTION public.warehouse_lot_status_sync();

DROP TRIGGER IF EXISTS warehousing_bw ON public.warehousing;
CREATE TRIGGER warehousing_bw
BEFORE INSERT OR UPDATE ON public.warehousing
FOR EACH ROW EXECUTE FUNCTION public.warehousing_before_write();
