
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM auth.users WHERE email='routesagro@gmail.com';
  IF v_id IS NULL THEN
    v_id := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data, is_super_admin, is_sso_user
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      'routesagro@gmail.com', crypt('Routesadmin@123', gen_salt('bf')),
      now(), now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"full_name":"Routes Admin"}'::jsonb, false, false
    );
  ELSE
    UPDATE auth.users
      SET encrypted_password = crypt('Routesadmin@123', gen_salt('bf')),
          email_confirmed_at = COALESCE(email_confirmed_at, now()),
          updated_at = now()
      WHERE id = v_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE provider='email' AND user_id=v_id) THEN
    INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
    VALUES (gen_random_uuid(), v_id,
      jsonb_build_object('sub', v_id::text, 'email', 'routesagro@gmail.com', 'email_verified', true),
      'email', 'routesagro@gmail.com', now(), now(), now());
  END IF;
END $$;
