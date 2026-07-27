# Routes Operations BYO

A blank React + Vite application built with TanStack Start.

## Bring your own Supabase

This project does not use Lovable Cloud. To connect your own Supabase project:

1. Copy `.env.example` to `.env`.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from your Supabase project settings.
3. Use the Supabase client exported from `src/lib/supabase.ts` in your components and server functions.

## Development

```sh
npm i
npm run dev
```

## Built with

- TanStack Start
- React
- TypeScript
- Tailwind CSS
- Vite

## Database setup (BYO Supabase)

The full schema lives in `supabase/full_schema.sql` (a concatenation of the 21 migrations
in `supabase/migrations/`, in order). To provision your own Supabase project:

1. Open your Supabase dashboard → SQL Editor.
2. Paste the contents of `supabase/full_schema.sql` and run it once.
3. Authentication → Providers → Email: enable Email/Password and turn OFF
   "Confirm email" if you want instant sign-in for staff accounts.
4. Sign up the first user in the app; the `handle_new_user` trigger creates the
   profile and role row automatically.

No storage buckets are required by this application. Realtime is enabled by the
final migration, which adds the operational tables to the `supabase_realtime`
publication.
