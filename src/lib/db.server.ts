import { Pool, types } from "pg";

// Match Supabase's date-only JSON behavior. node-postgres otherwise parses
// PostgreSQL DATE (OID 1082) as a JavaScript Date, which breaks the app's
// YYYY-MM-DD comparisons and localeCompare sorting on dashboard/payment rows.
types.setTypeParser(1082, (value: string) => value);

const connectionString = process.env.DATABASE_URL;
if (!connectionString && process.env.NODE_ENV === "production") {
  throw new Error("DATABASE_URL is required for application database access");
}

export const appPool = new Pool({ connectionString, max: 8, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
