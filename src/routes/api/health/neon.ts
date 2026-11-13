import { createFileRoute } from "@tanstack/react-router";
import { Pool } from "pg";

// Lightweight connectivity probe for the migration Preview deployment.
// Never return connection details or raw database errors to the caller.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 10_000,
});

export const Route = createFileRoute("/api/health/neon")({
  server: {
    handlers: {
      GET: async () => {
        if (!process.env.DATABASE_URL) {
          return Response.json(
            { ok: false, database: "neon", error: "DATABASE_URL is not configured" },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }

        try {
          await pool.query("select 1");
          return Response.json(
            { ok: true, database: "neon", check: "select 1" },
            { status: 200, headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          // Keep diagnostics in server logs; do not expose connection details.
          console.error("[Neon health check] Database connection failed:", error);
          return Response.json(
            { ok: false, database: "neon", error: "Database connection failed" },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
