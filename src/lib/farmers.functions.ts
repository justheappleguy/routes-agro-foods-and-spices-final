import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

async function getDatabase() {
  const [{ auth }, { appPool }] = await Promise.all([
    import("@/lib/auth.server"),
    import("@/lib/db.server"),
  ]);
  const session = await auth.api.getSession({ headers: getRequestHeaders() });
  if (!session) throw new Error("Unauthorized");

  const roleResult = await appPool.query<{ role: string }>(
    "select role::text as role from public.user_roles where user_id = $1",
    [session.user.id],
  );
  if (roleResult.rows.length === 0) throw new Error("Forbidden");
  return appPool;
}

/** Read farmer records from Neon for the Farmers screen. */
export const listFarmers = createServerFn({ method: "GET" }).handler(async () => {
  const pool = await getDatabase();
  const result = await pool.query("select * from public.farmers order by name");
  return result.rows;
});

/** Read farm-level opening balances and transport settings from Neon. */
export const listFarmBalances = createServerFn({ method: "GET" }).handler(async () => {
  const pool = await getDatabase();
  const result = await pool.query(
    `select id, farmer_id, name, location, transportation_fee,
            opening_balance, opening_balance_original, opening_balance_paid,
            opening_balance_date, opening_balance_note
       from public.farms
      order by name`,
  );
  return result.rows;
});

/** Load one farmer's farms before allowing edits to the farm list. */
export const listFarmerFarms = createServerFn({ method: "GET" })
  .validator((input: { farmerId: string }) => input)
  .handler(async ({ data }) => {
    const pool = await getDatabase();
    const result = await pool.query(
      `select id, name, location, transportation_fee, opening_balance,
              opening_balance_paid, opening_balance_date, opening_balance_note
         from public.farms
        where farmer_id = $1
        order by name`,
      [data.farmerId],
    );
    return result.rows;
  });
