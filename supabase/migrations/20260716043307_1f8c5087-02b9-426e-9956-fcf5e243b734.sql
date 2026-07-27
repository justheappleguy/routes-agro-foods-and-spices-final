
CREATE TABLE IF NOT EXISTS public.warehousing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_no TEXT UNIQUE,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  reference_no TEXT,
  farmer_id UUID REFERENCES public.farmers(id) ON DELETE SET NULL,
  farmer_name TEXT NOT NULL,
  commodity TEXT NOT NULL,
  grade TEXT,
  net_weight NUMERIC(12,2) NOT NULL DEFAULT 0,
  num_sacks INTEGER DEFAULT 0,
  warehouse_in_date DATE NOT NULL DEFAULT CURRENT_DATE,
  warehouse_out_date DATE,
  storage_days INTEGER NOT NULL DEFAULT 0,
  rate_per_kg_per_day NUMERIC(8,4) NOT NULL DEFAULT 0.10,
  warehouse_charge NUMERIC(14,2) NOT NULL DEFAULT 0,
  remarks TEXT,
  status TEXT NOT NULL DEFAULT 'in_storage',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.warehousing TO authenticated;
GRANT ALL ON public.warehousing TO service_role;
ALTER TABLE public.warehousing ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated can read warehousing" ON public.warehousing FOR SELECT TO authenticated USING (true);
CREATE POLICY "Authenticated can insert warehousing" ON public.warehousing FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Authenticated can update warehousing" ON public.warehousing FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated can delete warehousing" ON public.warehousing FOR DELETE TO authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.warehouse_sequences (
  seq_date DATE PRIMARY KEY,
  last_seq INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.warehouse_sequences TO authenticated;
GRANT ALL ON public.warehouse_sequences TO service_role;
ALTER TABLE public.warehouse_sequences ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth all warehouse_sequences" ON public.warehouse_sequences FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.generate_warehouse_entry_no(p_date DATE DEFAULT CURRENT_DATE)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_seq INT;
BEGIN
  INSERT INTO public.warehouse_sequences (seq_date, last_seq) VALUES (p_date, 1)
  ON CONFLICT (seq_date) DO UPDATE SET last_seq = public.warehouse_sequences.last_seq + 1, updated_at = now()
  RETURNING last_seq INTO v_seq;
  RETURN 'W' || to_char(p_date, 'DDMMYY') || lpad(v_seq::text, 3, '0');
END; $$;

CREATE OR REPLACE FUNCTION public.warehousing_before_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.entry_no IS NULL OR NEW.entry_no = '') THEN
    NEW.entry_no := public.generate_warehouse_entry_no(COALESCE(NEW.entry_date, CURRENT_DATE));
  END IF;
  NEW.storage_days := GREATEST(0, COALESCE(NEW.warehouse_out_date, CURRENT_DATE) - NEW.warehouse_in_date);
  NEW.warehouse_charge := ROUND(COALESCE(NEW.net_weight,0) * NEW.storage_days * COALESCE(NEW.rate_per_kg_per_day, 0.10), 2);
  IF TG_OP = 'UPDATE' THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER warehousing_bw
  BEFORE INSERT OR UPDATE ON public.warehousing
  FOR EACH ROW EXECUTE FUNCTION public.warehousing_before_write();
