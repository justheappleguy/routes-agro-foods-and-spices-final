import { supabase } from "@/integrations/supabase/client";

/**
 * Untyped escape hatch for tables and columns that were added after the last
 * type generation (sack_returns, sack_payments, farm transportation fees…).
 * Prefer the generated `supabase` client everywhere else.
 */
export const db = supabase as any;
