import { betterAuth } from "better-auth";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString && process.env.NODE_ENV === "production") {
  throw new Error("DATABASE_URL is required for Better Auth");
}

// Keep auth tables isolated from public application tables.
const authPool = new Pool({
  connectionString,
  max: 1,
  options: "-c search_path=auth",
});

export const auth = betterAuth({
  database: authPool,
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
