import { paymentExcess } from "./balance-data";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db";
import { lotCharge, lotStorageDays, type WarehouseLot } from "@/lib/godown";
import { type PaymentStatus } from "@/lib/payment-status";
import { historicalOpeningBalance } from "@/lib/advance-accounting";
import { todayIso } from "@/lib/format";
import { SACK_RATE } from "@/lib/sack-export";

export type Farmer = {
  id: string;
  name: string;
  mobile: string;
  whatsapp?: string | null;
  previous_balance?: number | null;
  previous_balance_paid?: number | null;
  previous_balance_date?: string | null;
  previous_balance_note?: string | null;
  previous_balance_original?: number | null;
};

export type Receivable = {
  source: "collection" | "drying" | "sorting" | "grading" | "warehouse" | "godown" | "sack" | "previous_balance";
  id: string;
  date: string;
  party: string;
  farm?: string | null;
  farm_id?: string | null;
  farmer_id: string | null;
  total: number;
  paid: number;
  pending: number;
  creditAvailable?: number;
  status: PaymentStatus;
  reference: string | null;
  weight?: number;
  raw_qty_kg?: number | null;
  dry_qty_kg?: number | null;
  advanceAdjusted?: number;
  historicalTotal?: number;
  autoAdvanceApplied?: number;
};

export type FarmBalanceRow = {
    id: string;
    farmer_id: string;
    name: string;
    location?: string | null;
    opening_balance: number | null;
    opening_balance_original?: number | null;
    opening_balance_paid: number | null;
    opening_balance_date?: string | null;
    opening_balance_note?: string | null;
  };

export const paymentHistoricalOpeningBalance = (
  farmer: Farmer,
  farms: FarmBalanceRow[],
): number => {
  const normalizedFarms = farms.map((farm) => {
    const original = Number(farm.opening_balance_original ?? 0);
    const current = Number(farm.opening_balance ?? 0);

    return {
      ...farm,
      opening_balance_original:
        Math.abs(original) > 0.005 ? original : current,
    };
  });

  return historicalOpeningBalance({
    farmerPreviousOriginal:
      farmer.previous_balance_original != null
        ? Number(farmer.previous_balance_original)
        : Number(farmer.previous_balance ?? 0),
    farmerPreviousFallback: Number(farmer.previous_balance ?? 0),
    farms: normalizedFarms,
  });
};
const FETCH_PAGE_SIZE = 1000;
const FETCH_PAGE_CONCURRENCY = 4;

export async function fetchAllRows<T = any>(
  buildQuery: (includeCount: boolean) => any,
): Promise<T[]> {
  const first = await buildQuery(true).range(0, FETCH_PAGE_SIZE - 1);
  if (first.error) throw first.error;

  const firstRows = (first.data ?? []) as T[];
  if (first.count == null) throw new Error("Could not verify the full record count");
  const total = Number(first.count);
  if (firstRows.length >= total) return firstRows;
  if (firstRows.length === 0 && total > 0) {
    throw new Error("Supabase reported records but returned an empty first page.");
  }

  // If the project has a Max Rows setting below 1,000, use the actual first-page
  // size as the offset step. This prevents gaps between pages in that setup too.
  const pageSize = Math.min(FETCH_PAGE_SIZE, firstRows.length);
  const offsets: number[] = [];
  for (let offset = pageSize; offset < total; offset += pageSize) {
    offsets.push(offset);
  }

  const all = [...firstRows];
  for (let i = 0; i < offsets.length; i += FETCH_PAGE_CONCURRENCY) {
    const pageResults = await Promise.all(
      offsets.slice(i, i + FETCH_PAGE_CONCURRENCY).map((offset) =>
        buildQuery(false).range(offset, offset + pageSize - 1),
      ),
    );
    for (const result of pageResults) {
      if (result.error) throw result.error;
      all.push(...((result.data ?? []) as T[]));
    }
  }

  if (all.length !== total) {
    throw new Error(`Could not load all records (${all.length} of ${total}). Please refresh and try again.`);
  }
  return all;
}

export async function loadReceivables(farmers: Farmer[], farmBalances: FarmBalanceRow[]) {
  const farmsByFarmer = new Map<string, FarmBalanceRow[]>();
  for (const farm of farmBalances) {
    const list = farmsByFarmer.get(farm.farmer_id) ?? [];
    list.push(farm);
    farmsByFarmer.set(farm.farmer_id, list);
  }
  const [purchaseRows, sortingRows, warehouseRows, openingPaymentRows] = await Promise.all([
    fetchAllRows<any>((includeCount) =>
      (supabase.from("purchases") as any)
        .select(
          "id,purchase_date,order_no,receipt_no,gross_amount,amount_paid,pending_amount,payment_status,farmer_id,farm_id,dry_qty_kg,raw_qty_kg,net_weight,farm_name_snapshot,advance_adjusted_amount,farm:farms(name),farmer:farmers(name)",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("purchase_date", { ascending: false })
        .order("id", { ascending: true }),
    ),
    fetchAllRows<any>((includeCount) =>
      (supabase.from("sorting") as any)
        .select(
          "id,sort_date,receipt_no,amount,amount_paid,pending_amount,payment_status,customer_name,notes",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("sort_date", { ascending: false })
        .order("id", { ascending: true }),
    ),
    fetchAllRows<any>((includeCount) =>
      (supabase.from("warehousing") as any)
        .select(
          "id,entry_date,reference_no,farmer_id,farmer_name,total_amount,warehouse_charge,amount_received,pending_amount,payment_status",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("entry_date", { ascending: false })
        .order("id", { ascending: true }),
    ),
    fetchAllRows<any>((includeCount) =>
      supabase.from("payments")
        .select(
          "id,payment_date,farmer_id,amount,reference_no,notes,direction",
          includeCount ? { count: "exact" } : undefined,
        )
        .eq("direction", "out")
        .order("id", { ascending: true }),
    ),
  ]);
  const purchases: Receivable[] = purchaseRows.map((r: any) => ({
    source: "collection" as const,
    id: r.id,
    date: r.purchase_date,
    party: r.farmer?.name ?? "—",
    farm: r.farm_name_snapshot ?? r.farm?.name ?? null,
    farm_id: r.farm_id ?? null,
    farmer_id: r.farmer_id ?? null,
    total: Number(r.gross_amount ?? 0),
    paid: Math.min(Number(r.gross_amount ?? 0), Math.max(0, Number(r.amount_paid ?? 0))),
    pending: Number(Math.max(0, Number(r.gross_amount ?? 0) - Number(r.amount_paid ?? 0)).toFixed(2)),
    status: (r.payment_status ?? "pending") as PaymentStatus,
    // Collections use the real receipt number; imported/older rows may have
    // the order number populated instead, so use it as the reliable fallback.
    reference: r.receipt_no ?? r.order_no ?? null,
    weight: Number(r.raw_qty_kg ?? r.net_weight ?? 0),
    raw_qty_kg: r.raw_qty_kg != null ? Number(r.raw_qty_kg) : null,
    dry_qty_kg: r.dry_qty_kg != null ? Number(r.dry_qty_kg) : null,
    advanceAdjusted: Math.max(0, Math.min(Number(r.amount_paid ?? 0), Number(r.advance_adjusted_amount ?? 0))),

  }));
  // Legacy rows lack allocation IDs. Keep the stored opening payment as a floor.
  const openingPaidByFarmer = new Map<string, number>();
  for (const row of openingPaymentRows as any[]) {
    if (!row?.farmer_id || row.posting_detail || String(row.notes ?? "").startsWith("[Manual journal] ")) continue;
    const reference = String(row.reference_no ?? "").trim().toLowerCase();
    const notes = String(row.notes ?? "").trim().toLowerCase();
    const isOpeningPayment =
      reference === "opening balance" ||
      notes.includes("payment against previous balance");
    if (!isOpeningPayment) continue;

    const amount = Math.max(0, Number(row.amount ?? 0));
    if (amount <= 0) continue;
    openingPaidByFarmer.set(
      row.farmer_id,
      (openingPaidByFarmer.get(row.farmer_id) ?? 0) + amount,
    );
  }

  const previousBalances: Receivable[] = [];
  for (const f of farmers ?? []) {
    const farms = farmsByFarmer.get(f.id) ?? [];

    const farmOpeningRows = farms
      .map((farm) => {
        const original = Number(farm.opening_balance_original ?? 0);
        const current = Number(farm.opening_balance ?? 0);
        const opening = Math.abs(original) > 0.005 ? original : current;
        return { farm, opening };
      })
      .filter((item) => Math.abs(item.opening) > 0.005);

    if (farmOpeningRows.length > 0) {
      // Farm-wise opening balances must use the paid amount stored on the
      // matching farm record. Do not redistribute the farmer-level payment
      // ledger across farms, because that can mark the wrong farm as paid.
      farmOpeningRows.forEach(({ farm, opening }) => {
        const storedPaid = Math.max(
          0,
          Number(farm.opening_balance_paid ?? 0),
        );

        const paid =
          opening > 0 ? Math.min(storedPaid, opening) : 0;

        const pending =
          opening > 0
            ? Number((opening - paid).toFixed(2))
            : Number(opening.toFixed(2));

        const status: PaymentStatus =
          opening <= 0
            ? "pending"
            : pending <= 0.005
              ? "paid"
              : paid > 0
                ? "partial"
                : "pending";

        previousBalances.push({
          source: "previous_balance",
          id: `opening-farm-${farm.id}`,
          date: farm.opening_balance_date ?? "1900-01-01",
          party: f.name,
          farm: farm.name,
          farm_id: farm.id,
          farmer_id: f.id,
          total: opening,
          paid,
          pending,
          creditAvailable: Math.max(0, -opening),
          status,
          reference: "Opening Balance",
          weight: 0,
          advanceAdjusted: 0,
          autoAdvanceApplied: 0,
        });
      });
    } else {
      // No farm-wise opening balance exists, so keep the legacy farmer-level row.
      const opening = paymentHistoricalOpeningBalance(f, farms);
      if (Math.abs(opening) <= 0.005) continue;

      const ledgerPaid = Math.max(
        0,
        Number(openingPaidByFarmer.get(f.id) ?? 0),
      );
      const storedPaid = Math.max(
        0,
        Number(f.previous_balance_paid ?? 0),
      );

      const paid =
        opening > 0 ? Math.max(storedPaid, ledgerPaid) : 0;
      const pending =
        opening > 0
          ? Number((opening - paid).toFixed(2))
          : Number(opening.toFixed(2));

      const status: PaymentStatus =
        opening <= 0
          ? "pending"
          : pending <= 0.005
            ? "paid"
            : paid > 0
              ? "partial"
              : "pending";

      previousBalances.push({
        source: "previous_balance",
        id: `opening-${f.id}`,
        date: f.previous_balance_date ?? "1900-01-01",
        party: f.name,
        farm: null,
        farm_id: null,
        farmer_id: f.id,
        total: opening,
        paid,
        pending,
        creditAvailable: Math.max(0, -opening),
        status,
        reference: "Opening Balance",
        weight: 0,
        advanceAdjusted: 0,
        autoAdvanceApplied: 0,
      });
    }
  }

  const sortings: Receivable[] = sortingRows.map((r: any) => ({
    source: /^\[GRADING\]/i.test(r.notes ?? "") ? "grading" as const : "sorting" as const,
    id: r.id,
    date: r.sort_date,
    party: r.customer_name,
    farmer_id: r.farmer_id ?? null,
    total: Number(r.amount ?? 0),
    paid: Math.min(Number(r.amount ?? 0), Math.max(0, Number(r.amount_paid ?? 0))),
    pending: Number(Math.max(0, Number(r.amount ?? 0) - Number(r.amount_paid ?? 0)).toFixed(2)),
    status: (r.payment_status ?? "pending") as PaymentStatus,
    reference: r.receipt_no ?? null,
    weight: 0,
  }));
  const warehouses: Receivable[] = warehouseRows.map((r: any) => {
    const total = Number(r.total_amount ?? r.warehouse_charge ?? 0);
    const paid = Math.min(total, Math.max(0, Number(r.amount_received ?? 0)));
    return {
      source: "warehouse" as const,
      id: r.id,
      date: r.entry_date,
      party: r.farmer_name,
      farmer_id: r.farmer_id ?? null,
      total,
      paid,
      pending: Number(Math.max(0, total - paid).toFixed(2)),
      status: (r.payment_status ?? "pending") as PaymentStatus,
      reference: r.reference_no ?? null,
      weight: 0,
    };
  });
  // Automatic warehouse records. Stock still in storage accrues a live
  // daily charge, so it appears here from the approval date onward and the
  // amount grows every day until the lot is released.
  const lotRows = await fetchAllRows<any>((includeCount) =>
    (db.from("warehouse_lots") as any)
      .select(
        "id,release_date,approval_date,last_collection_date,farmer_id,farmer_name,final_charge,rate_per_kg_per_day,storage_days_final,amount_received,pending_amount,payment_status,total_weight,dispatched_weight,status",
        includeCount ? { count: "exact" } : undefined,
      )
      .in("status", ["approved", "released"])
      .order("id", { ascending: true }),
  );
  const godown: Receivable[] = lotRows.map((r: any) => {
    const lot = r as WarehouseLot;
    const live = lot.status !== "released";
    const total = live
      ? Math.round(lotCharge(lot) * 100) / 100
      : Number(r.final_charge ?? 0);
    const paid = Number(r.amount_received ?? 0);
    const days = live ? lotStorageDays(lot) : Number(r.storage_days_final ?? 0);
    return {
      source: "godown" as const,
      id: r.id,
      date: (live ? r.approval_date : r.release_date) ?? r.last_collection_date,
      party: r.farmer_name,
      farmer_id: r.farmer_id ?? null,
      total,
      paid,
      pending: Math.max(0, total - paid),
      status: (total > 0 && paid >= total ? "paid" : paid > 0 ? "partial" : "pending") as PaymentStatus,
      reference: live
        ? `In storage · ${days} day${days === 1 ? "" : "s"} @ ₹${Number(r.rate_per_kg_per_day ?? 0.1).toFixed(2)}/kg/day`
        : `Released · ${days} day${days === 1 ? "" : "s"}`,
      weight: Number(r.total_weight ?? 0),
    };
  }).filter((r: Receivable) => r.total > 0);

  // Sack charges (₹40 per Routes sack used in Drying & Polishing).
  // Sacks the farmer returns are deducted before billing.
  const [sackUseRows, sackReturnRows, sackPaymentRows] = await Promise.all([
    fetchAllRows<any>((includeCount) =>
      (db.from("purchases") as any)
        .select(
          "id,farmer_id,purchase_date,drying_date,total_sacks_used,dry_sacks_count,farm_name_snapshot,farmer:farmers(name)",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("purchase_date", { ascending: false })
        .order("id", { ascending: true }),
    ),
    fetchAllRows<any>((includeCount) =>
      (db.from("sack_returns") as any)
        .select(
          "id,farmer_id,return_date,sacks_returned",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("return_date", { ascending: false })
        .order("id", { ascending: true }),
    ),
    fetchAllRows<any>((includeCount) =>
      (db.from("sack_payments") as any)
        .select(
          "id,farmer_id,payment_date,sacks_paid,amount",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("payment_date", { ascending: false })
        .order("id", { ascending: true }),
    ),
  ]);
  const sackMap = new Map<string, {
    name: string; farm: string | null; used: number; returned: number; paid: number; date: string;
  }>();
  const ensureSack = (id: string, name: string) => {
    let row = sackMap.get(id);
    if (!row) { row = { name, farm: null, used: 0, returned: 0, paid: 0, date: "" }; sackMap.set(id, row); }
    return row;
  };
  for (const r of sackUseRows as any[]) {
    if (!r.farmer_id) continue;
    const used = Number(r.dry_sacks_count ?? 0);
    if (used <= 0) continue;
    const row = ensureSack(r.farmer_id, r.farmer?.name ?? "—");
    row.used += used;
    row.farm = row.farm ?? r.farm_name_snapshot ?? null;
    const d = r.drying_date ?? r.purchase_date ?? "";
    if (d > row.date) row.date = d;
  }
  for (const r of sackReturnRows as any[]) {
    if (!r.farmer_id) continue;
    ensureSack(r.farmer_id, "—").returned += Number(r.sacks_returned ?? 0);
  }
  for (const r of sackPaymentRows as any[]) {
    if (!r.farmer_id) continue;
    ensureSack(r.farmer_id, "—").paid += Number(r.amount ?? Number(r.sacks_paid ?? 0) * SACK_RATE);
  }
  const sacks: Receivable[] = [];
  for (const [farmer_id, s] of sackMap.entries()) {
    // Sacks the farmer still holds are billed; anything returned is not.
    const billableSacks = Math.max(0, s.used - s.returned);
    const total = billableSacks * SACK_RATE;
    const paid = Math.min(s.paid, total);
    const pending = Math.max(0, total - paid);
    const date = s.date || todayIso();

    if (total > 0) {
      sacks.push({
        source: "sack" as const,
        id: farmer_id,
        date,
        party: s.name,
        farm: s.farm,
        farmer_id,
        total,
        paid,
        pending,
        status: (pending <= 0 ? "paid" : paid > 0 ? "partial" : "pending") as PaymentStatus,
        reference: `${billableSacks} sacks @ ₹${SACK_RATE}`,
        weight: 0,
      });
    }

    // Sacks returned after the farmer had already paid for them. That money
    // is owed back, so it shows as a credit line that reduces the farmer's
    // total outstanding automatically.
    const credit = Math.round(Math.max(0, s.paid - total) * 100) / 100;
    if (credit > 0) {
      sacks.push({
        source: "sack" as const,
        id: `${farmer_id}:sack-credit`,
        date,
        party: s.name,
        farm: s.farm,
        farmer_id,
        total: -credit,
        paid: 0,
        pending: -credit,
        status: "pending" as PaymentStatus,
        reference: `Sack return credit — ₹${credit.toFixed(2)} deducted from total due`,
        weight: 0,
      });
    }
  }


  // A credit is shown at its outstanding value. Keep its face value for dated statements.
  for (const payment of openingPaymentRows as any[]) {
    const excess = paymentExcess(payment);
    if (excess <= 0 || !payment.farmer_id) continue;
    previousBalances.push({ source: "previous_balance", id: "advance-" + payment.id,
      farmer_id: payment.farmer_id, party: farmers.find(f => f.id === payment.farmer_id)?.name ?? "—",
      date: payment.payment_date, total: -excess, paid: 0, pending: -excess, status: "paid",
      reference: "Payment advance" });
  }
  const spent = new Map<string, number>();
  for (const r of purchases) if (r.farmer_id) {
    spent.set(r.farmer_id, (spent.get(r.farmer_id) ?? 0) + (r.advanceAdjusted ?? 0));
  }
  for (const r of [...previousBalances].sort((a,b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    if (r.total >= 0 || !r.farmer_id) continue;
    const consumed = Math.min(-r.total, spent.get(r.farmer_id) ?? 0);
    r.historicalTotal = r.total;
    r.total = Number((r.total + consumed).toFixed(2));
    r.pending = r.total;
    r.creditAvailable = -r.total;
    spent.set(r.farmer_id, (spent.get(r.farmer_id) ?? 0) - consumed);
  }
  for (const row of [...purchases,...sortings,...warehouses]) {
    row.pending = Number(Math.max(0,row.total-row.paid).toFixed(2));
    row.status = row.total>0 && row.pending<=0.005 ? "paid" : row.paid>0 ? "partial" : "pending";
  }
  const allReceivables = [...previousBalances, ...purchases, ...sortings, ...warehouses, ...godown, ...sacks];
  return allReceivables;
}
