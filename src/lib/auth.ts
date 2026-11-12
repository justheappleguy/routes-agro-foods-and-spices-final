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

const authDatabase = {
  dialect: new PostgresDialect({ pool: authPool }),
  type: "postgres" as const,
  schemaName: "auth",
};

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,
  database: authDatabase,
  emailAndPassword: { enabled: true },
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
