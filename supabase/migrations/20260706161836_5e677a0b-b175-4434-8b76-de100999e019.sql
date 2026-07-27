
ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS receipt_no TEXT,
  ADD COLUMN IF NOT EXISTS raw_qty_kg NUMERIC(12,3),
  ADD COLUMN IF NOT EXISTS sacks_count INTEGER,
  ADD COLUMN IF NOT EXISTS dryer_no TEXT,
  ADD COLUMN IF NOT EXISTS drying_date DATE,
  ADD COLUMN IF NOT EXISTS drying_time TIME,
  ADD COLUMN IF NOT EXISTS polishing_date DATE,
  ADD COLUMN IF NOT EXISTS polishing_time TIME,
  ADD COLUMN IF NOT EXISTS dry_qty_kg NUMERIC(12,3),
  ADD COLUMN IF NOT EXISTS dry_sacks_count INTEGER,
  ADD COLUMN IF NOT EXISTS drying_ratio NUMERIC(8,3);

INSERT INTO public.farmers (name, mobile, whatsapp, village, district)
VALUES
  ('Goutham Shoolapara', '9845012345', '9845012345', 'Shoolapara', 'Wayanad'),
  ('Ravi Kumar',         '9845098765', '9845098765', 'Meppadi',    'Wayanad'),
  ('Suresh Nair',        '9847012312', '9847012312', 'Sulthan Bathery', 'Wayanad'),
  ('Anitha Devi',        '9846543210', '9846543210', 'Kalpetta',   'Wayanad'),
  ('Mohan Das',          '9847777777', '9847777777', 'Vythiri',    'Wayanad')
ON CONFLICT (mobile) DO NOTHING;

INSERT INTO public.purchases (
  receipt_no, purchase_date, farmer_id, product_id,
  raw_qty_kg, sacks_count, dryer_no, drying_date, polishing_date,
  dry_qty_kg, dry_sacks_count, drying_ratio,
  gross_weight, tare_weight, net_weight, rate, gross_amount, final_amount
)
SELECT r.receipt_no, r.purchase_date, f.id, p.id,
       r.raw_qty, r.sacks, r.dryer, r.drying_date, r.polishing_date,
       r.dry_qty, r.dry_sacks, ROUND(r.raw_qty / NULLIF(r.dry_qty,0), 3),
       r.raw_qty, 0, r.raw_qty, 1600, r.raw_qty*1600, r.raw_qty*1600
FROM (VALUES
  ('2327','2026-04-02'::date, 148.00, 6, '3', '2026-04-02'::date, '2026-04-03'::date, 29.95, 1),
  ('2329','2026-04-03'::date, 137.00, 5, '5', '2026-04-03'::date, '2026-04-04'::date, 27.45, 1),
  ('2339','2026-04-04'::date, 139.00, 6, '4', '2026-04-04'::date, '2026-04-05'::date, 26.50, 1),
  ('2354','2026-04-06'::date,  92.00, 4, '5', '2026-04-06'::date, '2026-04-07'::date, 18.35, 1),
  ('2363','2026-04-07'::date, 142.00, 5, '4', '2026-04-07'::date, '2026-04-08'::date, 28.55, 1),
  ('2374','2026-04-08'::date, 104.00, 4, '2', '2026-04-08'::date, '2026-04-09'::date, 20.75, 1),
  ('2395','2026-04-11'::date, 109.00, 5, '4', '2026-04-11'::date, '2026-04-12'::date, 21.15, 1),
  ('2426','2026-04-16'::date,  68.00, 3, '2', '2026-04-16'::date, '2026-04-17'::date, 26.30, 1)
) AS r(receipt_no, purchase_date, raw_qty, sacks, dryer, drying_date, polishing_date, dry_qty, dry_sacks)
CROSS JOIN LATERAL (SELECT id FROM public.farmers WHERE mobile = '9845012345' LIMIT 1) f
CROSS JOIN LATERAL (SELECT id FROM public.products WHERE name = 'Cardamom' LIMIT 1) p
WHERE NOT EXISTS (SELECT 1 FROM public.purchases WHERE receipt_no = r.receipt_no);
