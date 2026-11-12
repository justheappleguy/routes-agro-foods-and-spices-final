import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString && process.env.NODE_ENV === "production") {
  throw new Error("DATABASE_URL is required for application database access");
}

export const appPool = new Pool({ connectionString, max: 3 });
