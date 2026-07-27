
INSERT INTO public.profiles (id, full_name)
VALUES ('7beb6c20-a7a0-4786-a7db-e7d155ac71fb', 'Routes Admin')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
VALUES ('7beb6c20-a7a0-4786-a7db-e7d155ac71fb', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;
