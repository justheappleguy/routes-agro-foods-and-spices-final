import { db } from "@/lib/db";

export type LotStatus = "hold" | "waiting_approval" | "approved" | "released" | "rejected";

export type WarehouseLot = {
  id: string;
  farmer_id: string;
  farmer_name: string;
  commodity: string;
  first_collection_date: string;
  last_collection_date: string;
  total_weight: number;
  order_numbers: string[] | null;
  purchase_ids: string[] | null;
  hold_until: string;
  status: LotStatus;
  warehouse_created_date: string | null;
  approval_date: string | null;
  approval_time: string | null;
  approved_by_name: string | null;
  rate_per_kg_per_day: number;
  release_date: string | null;
  released_by: string | null;
  storage_days_final: number | null;
  final_charge: number | null;
  amount_received: number;
  pending_amount: number;
  payment_status: string;
  remarks: string | null;
};

export const GODOWN_RATE = 0.10; // ₹ per kg per day

export const todayIso = () => new Date().toISOString().slice(0, 10);

export const daysBetween = (from: string, to: string) =>
  Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000));

/** Storage days counted from the approval date (charges start only after approval). */
export const lotStorageDays = (lot: WarehouseLot, asOf = todayIso()) => {
  if (lot.status === "released") return lot.storage_days_final ?? 0;
  if (!lot.approval_date) return 0;
  return daysBetween(lot.approval_date, asOf);
};

export const lotCharge = (lot: WarehouseLot, asOf = todayIso()) => {
  if (lot.status === "released") return Number(lot.final_charge ?? 0);
  const rate = Number(lot.rate_per_kg_per_day ?? GODOWN_RATE);
  return Number(lot.total_weight ?? 0) * rate * lotStorageDays(lot, asOf);
};

/** Days remaining in the mandatory 15-day hold period. */
export const holdDaysLeft = (lot: WarehouseLot, asOf = todayIso()) =>
  daysBetween(asOf, lot.hold_until);

export const lotStatusLabel: Record<LotStatus, string> = {
  hold: "Hold Period",
  waiting_approval: "Waiting for Approval",
  approved: "In Storage",
  released: "Released",
  rejected: "Rejected",
};

export const lotStatusTone: Record<LotStatus, string> = {
  hold: "bg-muted text-muted-foreground",
  waiting_approval: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  approved: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  released: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  rejected: "bg-destructive/15 text-destructive",
};

/** Rebuilds hidden lots then returns every lot ordered newest first. */
export async function fetchWarehouseLots(): Promise<WarehouseLot[]> {
  await db.rpc("sync_warehouse_lots");

  const result = await db
    .from("warehouse_lots")
    .select("*")
    .order("last_collection_date", { ascending: false });

  if (result.error) {
    console.error(result.error);
    throw result.error;
  }

  return (result.data ?? []) as WarehouseLot[];
}

/**
 * Releases every open godown lot that contains one of the given collections.
 * Called when stock is dispatched from the Collection & Dispatch page so the
 * Warehouse page immediately moves that stock into the Released tab.
 */
export async function releaseLotsForPurchases(
  purchaseIds: string[],
  releaseDate: string,
  releasedBy: string,
): Promise<number> {
  if (!purchaseIds.length) return 0;

  const { data, error } = await db
    .from("warehouse_lots")
    .select("*")
    .in("status", ["hold", "waiting_approval", "approved"]);
  if (error || !data) return 0;

  const affected = (data as WarehouseLot[]).filter((lot) =>
    (lot.purchase_ids ?? []).some((id) => purchaseIds.includes(id)),
  );

  for (const lot of affected) {
    const days = lot.approval_date ? daysBetween(lot.approval_date, releaseDate) : 0;
    const charge =
      lot.status === "approved"
        ? Math.round(
            Number(lot.total_weight ?? 0) *
              Number(lot.rate_per_kg_per_day ?? GODOWN_RATE) *
              days *
              100,
          ) / 100
        : 0;
    const received = Number(lot.amount_received ?? 0);
    await db
      .from("warehouse_lots")
      .update({
        status: "released",
        release_date: releaseDate,
        released_by: releasedBy,
        storage_days_final: days,
        final_charge: charge,
        pending_amount: Math.max(0, charge - received),
        payment_status:
          charge > 0 && received >= charge ? "paid" : received > 0 ? "partial" : "pending",
        remarks: lot.remarks ?? "Released automatically on dispatch",
      } as never)
      .eq("id", lot.id);
  }

  return affected.length;
}
