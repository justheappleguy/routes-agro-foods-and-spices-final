import { listWarehouseLots, getLotCollections, dispatchStockLot, dispatchPurchaseQuantity, releaseLotsForDispatch } from "@/lib/operations.functions";

export type LotStatus = "hold" | "waiting_approval" | "approved" | "released" | "rejected";

export type WarehouseLot = {
  id: string;
  farmer_id: string;
  farmer_name: string;
  farm_names?: string[];
  commodity: string;
  first_collection_date: string;
  last_collection_date: string;
  total_weight: number;
  dispatched_weight: number | null;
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

export { todayIso } from "./format";
import { todayIso } from "./format";

export const daysBetween = (from: string, to: string) =>
  Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000));

/** Storage days counted from the approval date (charges start only after approval). */
export const lotStorageDays = (lot: WarehouseLot, asOf = todayIso()) => {
  if (lot.status === "released") return lot.storage_days_final ?? 0;
  if (!lot.approval_date) return 0;
  return daysBetween(lot.approval_date, asOf);
};

/** Weight still physically sitting in the godown (total minus everything dispatched). */
export const lotRemaining = (lot: WarehouseLot) =>
  Math.max(0, Number(lot.total_weight ?? 0) - Number(lot.dispatched_weight ?? 0));

export const lotCharge = (lot: WarehouseLot, asOf = todayIso()) => {
  if (lot.status === "released") return Number(lot.final_charge ?? 0);
  const rate = Number(lot.rate_per_kg_per_day ?? GODOWN_RATE);
  // Charges are always calculated on what is still in the godown, plus what
  // has already been billed on earlier partial dispatches.
  const live = lotRemaining(lot) * rate * lotStorageDays(lot, asOf);
  return Number(lot.final_charge ?? 0) + live;
};

export type LotCollection = {
  id: string;
  order_no: string | null;
  receipt_no: string | null;
  purchase_date: string;
  dry_qty_kg: number | null;
  dispatched_qty_kg: number | null;
  raw_qty_kg: number | null;
  total_sacks_used: number | null;
  drying_date: string | null;
  polishing_date: string | null;
  dispatch_status: string | null;
  collection_status: string | null;
};

/** Collections that make up a hidden lot — used by the Details dialog. */
export async function fetchLotCollections(lot: WarehouseLot): Promise<LotCollection[]> {
 const ids=lot.purchase_ids??[];if(!ids.length)return [];
 return await getLotCollections({data:{ids}}) as LotCollection[];
}
export async function dispatchFromLot(args:{lotId:string;weight:number;date:string;by:string;dispatchType?:string;remarks?:string|null}) {
 return await dispatchStockLot({data:{lotId:args.lotId,weight:args.weight,date:args.date,dispatchType:args.dispatchType,remarks:args.remarks??null}}) as {dispatched:number;remaining:number;charge:number;days:number};
}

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
 return await listWarehouseLots() as WarehouseLot[];
}

/**
 * Releases every open godown lot that contains one of the given collections.
 * Called when stock is dispatched from the Collection & Dispatch page so the
 * Warehouse page immediately moves that stock into the Released tab.
 */
export async function releaseLotsForPurchases(purchaseIds:string[],releaseDate:string,_releasedBy:string):Promise<number>{
 if(!purchaseIds.length)return 0;
 return await releaseLotsForDispatch({data:{purchaseIds,date:releaseDate}}) as number;
}

/** Dispatch a quantity out of one collection; keeps the godown lot in sync. */
export async function dispatchPurchaseQty(args:{purchaseId:string;weight:number;date:string;by:string;dispatchType?:string}) {
 return await dispatchPurchaseQuantity({data:{purchaseId:args.purchaseId,weight:args.weight,date:args.date,dispatchType:args.dispatchType}}) as {dispatched:number;remaining:number;charge:number};
}
