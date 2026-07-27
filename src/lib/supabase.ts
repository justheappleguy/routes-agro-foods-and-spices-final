import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? "";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

/**
 * Browser-side Supabase client configured with your project's public
 * anon key. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in your
 * environment to connect your own Supabase project.
 */
export const supabase = createClient(supabaseUrl, supabaseAnonKey);
