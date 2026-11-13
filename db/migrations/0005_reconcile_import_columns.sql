-- Routes Agro schema reconciliation for the captured Supabase data export.
-- Apply after 0002_app_schema.sql and before the data import.
-- Every change is additive and safe to re-run on Neon migration-test.

ALTER TABLE public.farmers
  ADD COLUMN IF NOT EXISTS previous_balance numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS previous_balance_paid numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS previous_balance_date date,
  ADD COLUMN IF NOT EXISTS previous_balance_note text,
  ADD COLUMN IF NOT EXISTS previous_balance_original numeric(14,2),
  ADD COLUMN IF NOT EXISTS alternate_mobile text;

ALTER TABLE public.farms
  ADD COLUMN IF NOT EXISTS opening_balance numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS opening_balance_paid numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS opening_balance_date date,
  ADD COLUMN IF NOT EXISTS opening_balance_note text,
  ADD COLUMN IF NOT EXISTS opening_balance_original numeric(14,2);

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS advance_adjusted_amount numeric(14,2) NOT NULL DEFAULT 0;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS farm_id uuid REFERENCES public.farms(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_payments_farm_id ON public.payments(farm_id);
CREATE INDEX IF NOT EXISTS idx_farms_farmer_id ON public.farms(farmer_id);
CREATE INDEX IF NOT EXISTS idx_purchases_farm_id ON public.purchases(farm_id);
CREATE INDEX IF NOT EXISTS idx_purchases_farmer_date ON public.purchases(farmer_id, purchase_date);
CREATE INDEX IF NOT EXISTS idx_warehouse_lots_farmer ON public.warehouse_lots(farmer_id);
CREATE INDEX IF NOT EXISTS idx_warehouse_lots_status ON public.warehouse_lots(status);
CREATE INDEX IF NOT EXISTS idx_purchase_dispatches_purchase ON public.purchase_dispatches(purchase_id);
CREATE INDEX IF NOT EXISTS idx_purchase_dispatches_date ON public.purchase_dispatches(dispatch_date);
CREATE INDEX IF NOT EXISTS idx_warehouse_lot_dispatches_lot ON public.warehouse_lot_dispatches(lot_id);
