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
