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
  // Better Auth uses unqualified table names; route those to the isolated auth schema.
  options: "-c search_path=auth",
});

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
