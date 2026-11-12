import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { auth } from "@/lib/auth";
import { Pool } from "pg";

const appPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
});

export const getAuthSession = createServerFn({ method: "GET" }).handler(async () => {
  return auth.api.getSession({ headers: getRequestHeaders() });
});

export const getAuthorizedSession = createServerFn({ method: "GET" }).handler(async () => {
  const session = await auth.api.getSession({ headers: getRequestHeaders() });
  if (!session) return { session: null, roles: [] as string[] };

  const result = await appPool.query<{ role: string }>(
    "select role::text as role from public.user_roles where user_id = $1 limit 10",
    [session.user.id],
  );
  const roles = result.rows.map((row) => row.role);
  return { session, roles };
});

export async function requireAppSession() {
  const session = await auth.api.getSession({ headers: getRequestHeaders() });
  if (!session) throw new Error("Unauthorized");
  return session;
}

export async function requireAppRole(allowed: string[]) {
  const session = await requireAppSession();
  const result = await appPool.query<{ role: string }>(
    "select role::text as role from public.user_roles where user_id = $1 and role::text = any($2::text[])",
    [session.user.id, allowed],
  );
  if (!result.rowCount) throw new Error("Forbidden");
  return { session, roles: result.rows.map((row) => row.role) };
}
