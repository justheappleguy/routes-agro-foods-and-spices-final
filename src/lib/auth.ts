import { betterAuth } from "better-auth";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { Pool } from "pg";
import { PostgresDialect } from "kysely";

const connectionString = process.env.DATABASE_URL;
if (!connectionString && process.env.NODE_ENV === "production") {
  throw new Error("DATABASE_URL is required for Better Auth");
}

// Keep auth tables isolated from public application tables.
const authPool = new Pool({
  connectionString,
  max: 1,
});

// Supabase Auth stored passwords as bcrypt hashes. Better Auth defaults to scrypt,
// so its default verifier rejects otherwise-valid migrated Supabase credentials.
// Use PostgreSQL pgcrypto's bcrypt implementation for both legacy and new passwords.
const password = {
  hash: async (plainText: string) => {
    const result = await authPool.query<{ hash: string }>(
      "select public.crypt($1, public.gen_salt('bf', 12)) as hash",
      [plainText],
    );
    return result.rows[0].hash;
  },
  verify: async ({ password: plainText, hash }: { password: string; hash: string }) => {
    const result = await authPool.query<{ valid: boolean }>(
      "select public.crypt($1, $2) = $2 as valid",
      [plainText, hash],
    );
    return result.rows[0]?.valid === true;
  },
};

export const auth = betterAuth({
  // Vercel creates a different hostname for each preview deployment. Use an
  // explicit allowlist for this project rather than pinning auth to one preview URL.
  // Better Auth automatically adds allowedHosts to its trusted-origin list.
  baseURL: {
    allowedHosts: [
      "operations.routesagro.in",
      "routes-agro-foods-and-spices-final.vercel.app",
      "routes-agro-foods-and-spices-final-*.vercel.app",
      "localhost:*",
    ],
    fallback: "https://operations.routesagro.in",
  },
  database: {
    dialect: new PostgresDialect({ pool: authPool }),
    type: "postgres",
    schemaName: "auth",
  },
  emailAndPassword: {
    enabled: true,
    password,
  },
  advanced: {
    database: {
      generateId: "uuid",
    },
  },
  trustedOrigins: process.env.BETTER_AUTH_TRUSTED_ORIGINS
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  plugins: [tanstackStartCookies()],
});
