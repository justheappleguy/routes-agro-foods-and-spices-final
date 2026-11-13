import { createFileRoute } from "@tanstack/react-router";
import { getRequestHeaders } from "@tanstack/react-start/server";

/**
 * Authenticated, aggregate-only diagnostic for the Neon migration preview.
 * Returns counts and query status only; never exposes business or personal rows.
 * The backend-migration preview uses an isolated Neon QA branch, not the
 * populated migration branch or the production Supabase database.
 */
export const Route = createFileRoute("/api/health/neon-data")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const [{ auth }, { appPool }] = await Promise.all([
            import("@/lib/auth.server"),
            import("@/lib/db.server"),
          ]);
          const headers = getRequestHeaders();
          const session = await auth.api.getSession({ headers });
          if (!session) {
            return Response.json(
              { ok: false, error: "Authentication required" },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const role = await appPool.query(
            "select role::text as role from public.user_roles where user_id = $1",
            [session.user.id],
          );
          if (!role.rows.length) {
            return Response.json(
              { ok: false, error: "No application role is assigned" },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }

          const result = await appPool.query(`
            select
              current_database() as database,
              current_user as database_role,
              (select count(*)::int from public.farmers) as farmers,
              (select count(*)::int from public.farms) as farms,
              (select count(*)::int from public.purchases) as purchases,
              (select count(*)::int from public.purchases where purchase_date >= date_trunc('month', current_date)::date) as month_purchases,
              (select coalesce(sum(gross_amount), 0)::numeric from public.purchases where purchase_date >= date_trunc('month', current_date)::date) as month_purchase_value,
              (select count(*)::int from public.payments) as payments,
              (select count(*)::int from public.sorting) as sorting,
              (select count(*)::int from public.warehousing) as manual_warehousing,
              (select count(*)::int from public.warehouse_lots) as warehouse_lots,
              (select count(*)::int from public.warehouse_lots where status = 'waiting_approval') as waiting_approval_lots
          `);

          return Response.json(
            {
              ok: true,
              authenticated: true,
              roles: role.rows.map((row) => row.role),
              counts: result.rows[0],
            },
            { status: 200, headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          console.error("[Neon data diagnostic] Query failed:", error);
          return Response.json(
            { ok: false, error: "Database diagnostic failed" },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
