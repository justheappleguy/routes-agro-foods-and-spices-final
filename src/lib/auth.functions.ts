import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

export const getAuthSession = createServerFn({ method: "GET" }).handler(async () => {
  const { auth } = await import("@/lib/auth.server");
  return auth.api.getSession({ headers: getRequestHeaders() });
});

export const getAuthorizedSession = createServerFn({ method: "GET" }).handler(async () => {
  const [{ auth }, { appPool }] = await Promise.all([
    import("@/lib/auth.server"),
    import("@/lib/db.server"),
  ]);
  const session = await auth.api.getSession({ headers: getRequestHeaders() });
  if (!session) return { session: null, roles: [] as string[] };

  const result = await appPool.query<{ role: string }>(
    "select role::text as role from public.user_roles where user_id = $1 limit 10",
    [session.user.id],
  );
  return { session, roles: result.rows.map((row) => row.role) };
});
