-- Preserve the source product UUID used by all imported purchase rows.
-- The application schema seeds a Cardamom product, but a generated UUID would
-- not match the product_id values in the controlled Supabase data export.

DO $$
DECLARE
  source_product_id CONSTANT uuid := 'b81ed9ff-a059-4ad4-a1eb-d6cdc40b2717';
  existing_cardamom_id uuid;
  conflicting_name text;
BEGIN
  IF to_regclass('public.products') IS NULL OR to_regclass('public.purchases') IS NULL THEN
    RAISE EXCEPTION 'Run the application schema migration before product reconciliation';
  END IF;

  SELECT id INTO existing_cardamom_id
  FROM public.products
  WHERE lower(name) = 'cardamom'
  ORDER BY created_at
  LIMIT 1;

  SELECT name INTO conflicting_name
  FROM public.products
  WHERE id = source_product_id;

  IF conflicting_name IS NOT NULL AND lower(conflicting_name) <> 'cardamom' THEN
    RAISE EXCEPTION 'Source product UUID is already assigned to another product: %', conflicting_name;
  END IF;

  IF existing_cardamom_id IS NOT NULL AND existing_cardamom_id <> source_product_id THEN
    -- Free the unique Cardamom name before inserting the source UUID.
    UPDATE public.products
       SET name = 'Cardamom legacy ' || left(existing_cardamom_id::text, 8),
           updated_at = now()
     WHERE id = existing_cardamom_id;
  END IF;

  INSERT INTO public.products (id, name, unit, active)
  VALUES (source_product_id, 'Cardamom', 'kg', true)
  ON CONFLICT (id) DO UPDATE
    SET name = 'Cardamom', unit = 'kg', active = true, updated_at = now();

  IF existing_cardamom_id IS NOT NULL AND existing_cardamom_id <> source_product_id THEN
    UPDATE public.purchases
       SET product_id = source_product_id
     WHERE product_id = existing_cardamom_id;

    DELETE FROM public.products
     WHERE id = existing_cardamom_id
       AND NOT EXISTS (
         SELECT 1 FROM public.purchases WHERE product_id = existing_cardamom_id
       );
  END IF;
END $$;
