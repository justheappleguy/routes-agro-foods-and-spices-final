import { createServerFn } from "@tanstack/react-start";

async function getDatabase() {
  const [{ auth }, { appPool }, { getRequestHeaders }] = await Promise.all([
    import("@/lib/auth.server"),
    import("@/lib/db.server"),
    import("@tanstack/react-start/server"),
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


const FARMER_COLUMNS = [
  "name", "mobile", "whatsapp", "panchayat", "district", "farm_location",
  "address", "bank_name", "account_number", "ifsc_code", "notes",
  "default_rate_per_kg", "collection_charge", "previous_balance",
  "previous_balance_paid", "previous_balance_date", "previous_balance_note",
] as const;

const FARM_FIELDS = [
  "name", "location", "transportation_fee", "opening_balance",
  "opening_balance_paid", "opening_balance_date", "opening_balance_note",
] as const;

/** Save farmer and reconcile farm rows atomically in a single Neon transaction. */
export const saveFarmer = createServerFn({ method: "POST" })
  .validator((input: { farmer: Record<string, unknown>; farms: Array<Record<string, unknown>>; farmsLoaded: boolean }) => input)
  .handler(async ({ data }) => {
    const pool = await getDatabase();
    if (!data.farmsLoaded) throw new Error("Farm data has not finished loading. Please try again.");
    const farmer = data.farmer;
    const name = String(farmer.name ?? "").trim();
    if (!name) throw new Error("Farmer Name is required");
    if (farmer.default_rate_per_kg == null || Number(farmer.default_rate_per_kg) < 0) {
      throw new Error("Default Rate per Kg cannot be negative");
    }

    const client = await pool.connect();
    try {
      await client.query("begin");
      const duplicate = await client.query(
        "select id from public.farmers where lower(trim(name)) = lower(trim($1)) and ($2::uuid is null or id <> $2::uuid) limit 1",
        [name, farmer.id ?? null],
      );
      if (duplicate.rowCount) throw new Error(`A farmer named "${name}" already exists. Please use a different name.`);

      const values: unknown[] = [];
      const cols = FARMER_COLUMNS.filter((column) => Object.prototype.hasOwnProperty.call(farmer, column));
      for (const column of cols) {
        let value = farmer[column];
        if (value === "") value = null;
        if (column === "name") value = name;
        if (column === "default_rate_per_kg" || column === "collection_charge" || column === "previous_balance") {
          value = value == null ? (column === "previous_balance" ? 0 : null) : Number(value);
        }
        if (column === "previous_balance_date" || column === "previous_balance_note") value = value || null;
        values.push(value);
      }

      let farmerId = String(farmer.id ?? "");
      if (farmerId) {
        const assignments = cols.map((column, i) => `${column} = $${i + 1}`).join(", ");
        if (assignments) await client.query(
          `update public.farmers set ${assignments}, updated_at = now() where id = $${values.length + 1}`,
          [...values, farmerId],
        );
      } else {
        if (!cols.includes("previous_balance_paid" as typeof FARMER_COLUMNS[number])) {
          cols.push("previous_balance_paid" as typeof FARMER_COLUMNS[number]);
          values.push(Math.max(0, Number(farmer.previous_balance_paid ?? 0)));
        }
        const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
        const inserted = await client.query(
          `insert into public.farmers (${cols.join(", ")}) values (${placeholders}) returning id`,
          values,
        );
        farmerId = inserted.rows[0].id;
      }

      const namedFarms = data.farms.filter((farm) => String(farm.name ?? "").trim());
      const existing = await client.query("select id from public.farms where farmer_id = $1", [farmerId]);
      const keepIds = new Set(namedFarms.filter((farm) => farm.id).map((farm) => String(farm.id)));
      const removed = existing.rows.map((row) => String(row.id)).filter((id) => !keepIds.has(id));
      if (removed.length) await client.query(
        "delete from public.farms where farmer_id = $1 and id = any($2::uuid[])",
        [farmerId, removed],
      );

      for (const farm of namedFarms) {
        const farmValues = FARM_FIELDS.map((column) => {
          if (column === "name") return String(farm.name).trim();
          if (column === "location" || column === "opening_balance_date" || column === "opening_balance_note") return farm[column] || null;
          if (column === "transportation_fee") return farm[column] == null ? 1 : Number(farm[column]);
          if (column === "opening_balance") return Number(farm[column] ?? 0);
          if (column === "opening_balance_paid") return Math.max(0, Number(farm[column] ?? 0));
          return farm[column] ?? null;
        });
        if (farm.id) {
          const setClause = FARM_FIELDS.map((column, i) => `${column} = $${i + 1}`).join(", ");
          await client.query(
            `update public.farms set ${setClause}, updated_at = now() where id = $${FARM_FIELDS.length + 1} and farmer_id = $${FARM_FIELDS.length + 2}`,
            [...farmValues, farm.id, farmerId],
          );
        } else {
          await client.query(
            `insert into public.farms (farmer_id, ${FARM_FIELDS.join(", ")}) values ($1, ${FARM_FIELDS.map((_, i) => `$${i + 2}`).join(", ")})`,
            [farmerId, ...farmValues],
          );
        }
      }
      await client.query("commit");
      return { id: farmerId };
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  });

/** Delete a farmer using Neon FK behavior and existing business constraints. */
export const deleteFarmer = createServerFn({ method: "POST" })
  .validator((input: { farmerId: string }) => input)
  .handler(async ({ data }) => {
    const pool = await getDatabase();
    const result = await pool.query("delete from public.farmers where id = $1 returning id", [data.farmerId]);
    if (!result.rowCount) throw new Error("Farmer not found");
    return { ok: true };
  });

/** Fetch all financial and stock rows used by the Farmers balance calculations. */
export const getFarmerBalanceData = createServerFn({ method: "GET" }).handler(async () => {
  const pool = await getDatabase();
  const [openingPayments, purchases, sorting, payments, sackReturns, warehouseLots] = await Promise.all([
    pool.query("select id, farmer_id, farm_id, amount, notes, reference_no from public.payments where direction = 'out' and farmer_id is not null order by id"),
    pool.query("select id, farmer_id, raw_qty_kg, net_weight, gross_weight, gross_amount, final_amount, total_sacks_used, dry_sacks_count, advance_adjusted_amount from public.purchases order by id"),
    pool.query("select id, customer_name, amount from public.sorting order by id"),
    pool.query("select id, farmer_id, party_name, amount, direction from public.payments where direction = 'out' order by id"),
    pool.query("select id, farmer_id, sacks_returned from public.sack_returns order by id"),
    pool.query("select id, farmer_id, status, total_weight, rate_per_kg_per_day, approval_date, release_date, final_charge, storage_days_final from public.warehouse_lots where status in ('approved','released') order by id"),
  ]);
  return {
    openingPayments: openingPayments.rows,
    purchases: purchases.rows,
    sorting: sorting.rows,
    payments: payments.rows,
    sackReturns: sackReturns.rows,
    warehouseLots: warehouseLots.rows,
  };
});

/** Farmer purchase history and sack-return total for the profile dialog. */
export const getFarmerProfile = createServerFn({ method: "GET" })
  .validator((input: { farmerId: string }) => input)
  .handler(async ({ data }) => {
    const pool = await getDatabase();
    const [purchases, returns] = await Promise.all([
      pool.query(
        `select p.id, p.purchase_date, p.net_weight, p.rate, p.final_amount,
                p.total_sacks_used, p.dry_sacks_count, pr.name as product_name
           from public.purchases p
           left join public.products pr on pr.id = p.product_id
          where p.farmer_id = $1
          order by p.purchase_date desc, p.created_at desc`,
        [data.farmerId],
      ),
      pool.query("select sacks_returned from public.sack_returns where farmer_id = $1", [data.farmerId]),
    ]);
    return {
      purchases: purchases.rows.map((row) => ({ ...row, product: row.product_name ? { name: row.product_name } : null })),
      sacksReturned: returns.rows.reduce((sum, row) => sum + Math.max(0, Number(row.sacks_returned ?? 0)), 0),
    };
  });
