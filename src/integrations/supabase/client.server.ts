// Server-side Supabase client.
// SECURITY: This file must only be used by server functions and server routes.

import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { SUPABASE_URL_FALLBACK } from "./config";

function isNewSupabaseApiKey(value: string): boolean {
  return (
    value.startsWith("sb_publishable_") ||
    value.startsWith("sb_secret_")
  );
}

function createSupabaseFetch(
  supabaseKey: string,
): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" &&
      input instanceof Request
        ? input.headers
        : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach(
        (value, key) => headers.set(key, value),
      );
    }

    /*
     * New Supabase API keys are opaque keys.
     * The apikey header is sufficient for them.
     */
    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") ===
        `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }

    headers.set("apikey", supabaseKey);

    return fetch(input, {
      ...init,
      headers,
    });
  };
}

function createSupabaseAdminClient() {
  /*
   * URL:
   * 1. Server environment variable
   * 2. Existing external Supabase fallback
   */
  const SUPABASE_URL =
    process.env.SUPABASE_URL ||
    SUPABASE_URL_FALLBACK;

  /*
   * IMPORTANT:
   * This must exist ONLY in the server environment.
   *
   * Supports either:
   * - Legacy service_role JWT
   * - New Supabase secret key
   */
  const SUPABASE_SERVICE_KEY =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY;

  if (!SUPABASE_URL) {
    throw new Error(
      "Missing SUPABASE_URL.",
    );
  }

  if (!SUPABASE_SERVICE_KEY) {
    throw new Error(
      "Missing server-side Supabase secret. " +
        "Set SUPABASE_SERVICE_ROLE_KEY or " +
        "SUPABASE_SECRET_KEY in the server environment.",
    );
  }

  return createClient<Database>(
    SUPABASE_URL,
    SUPABASE_SERVICE_KEY,
    {
      global: {
        fetch: createSupabaseFetch(
          SUPABASE_SERVICE_KEY,
        ),
      },
      auth: {
        storage: undefined,
        persistSession: false,
        autoRefreshToken: false,
      },
    },
  );
}

let _supabaseAdmin:
  | ReturnType<typeof createSupabaseAdminClient>
  | undefined;

/*
 * Server-side admin client.
 *
 * ONLY import this dynamically inside server handlers:
 *
 * const { supabaseAdmin } = await import(
 *   "@/integrations/supabase/client.server"
 * );
 */
export const supabaseAdmin = new Proxy(
  {} as ReturnType<typeof createSupabaseAdminClient>,
  {
    get(_, prop, receiver) {
      if (!_supabaseAdmin) {
        _supabaseAdmin =
          createSupabaseAdminClient();
      }

      return Reflect.get(
        _supabaseAdmin,
        prop,
        receiver,
      );
    },
  },
);