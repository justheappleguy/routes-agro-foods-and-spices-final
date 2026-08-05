// Central definitions for collection workflow + dispatch statuses.
import { fmtDate } from "@/lib/format";

export type CollectionStatus =
  | "pending" | "in_process" | "processing" | "drying" | "polishing" | "ready_for_dispatch" | "process_completed" | "in_godown" | "partially_dispatched" | "dispatched";

export type DispatchStatus = "in_warehouse" | "partially_dispatched" | "dispatched";
export type DispatchType = "collected_by_farmer" | "purchased_by_routes";

export const COLLECTION_STATUS_LABELS: Record<CollectionStatus, string> = {
  pending: "Pending",
  in_process: "In Process, Waiting for Drying & Polishing",
  processing: "Processing",
  drying: "Drying",
  polishing: "Polishing",
  ready_for_dispatch: "Ready for Dispatch",
  process_completed: "Process Completed, Waiting for Dispatch",
  in_godown: "Process Completed — Now at Warehouse, Waiting for Dispatch",
  partially_dispatched: "Partially Collected — Balance in Godown",
  dispatched: "Dispatched",
};

export const COLLECTION_STATUS_STYLES: Record<CollectionStatus, string> = {
  pending: "bg-slate-500/15 text-slate-700 dark:text-slate-300 ring-slate-500/30",
  in_process: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 ring-cyan-500/30",
  processing: "bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-sky-500/30",
  drying: "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-500/30",
  polishing: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 ring-indigo-500/30",
  ready_for_dispatch: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/30",
  process_completed: "bg-teal-500/15 text-teal-700 dark:text-teal-300 ring-teal-500/30",
  in_godown: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/30",
  partially_dispatched: "bg-orange-500/15 text-orange-700 dark:text-orange-300 ring-orange-500/30",
  dispatched: "bg-brand/20 text-brand ring-brand/30",
};

export const DISPATCH_STATUS_LABELS: Record<DispatchStatus, string> = {
  in_warehouse: "In Warehouse",
  partially_dispatched: "Partially Collected",
  dispatched: "Dispatched",
};

export const DISPATCH_STATUS_STYLES: Record<DispatchStatus, string> = {
  in_warehouse: "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-500/30",
  partially_dispatched: "bg-orange-500/15 text-orange-700 dark:text-orange-300 ring-orange-500/30",
  dispatched: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/30",
};

export const DISPATCH_TYPE_LABELS: Record<DispatchType, string> = {
  collected_by_farmer: "Collected by Farmer",
  purchased_by_routes: "Purchased by Routes",
};

/* -------------------------- Partial dispatch helpers ----------------------- */
export type DispatchRow = {
  dispatch_status?: string | null;
  dry_qty_kg?: number | null;
  dispatched_qty_kg?: number | null;
  dispatch_date?: string | null;
  first_dispatch_date?: string | null;
  last_dispatch_date?: string | null;
};

/** True dispatch state derived from quantities (partial collections included). */
export function dispatchStateOf(row: DispatchRow): DispatchStatus {
  const dry = Number(row.dry_qty_kg ?? 0);
  const done = Number(row.dispatched_qty_kg ?? 0);
  if (dry > 0 && done >= dry - 0.001) return "dispatched";
  if (done > 0.001) return "partially_dispatched";
  if (row.dispatch_status === "dispatched") return "dispatched";
  if (row.dispatch_status === "partially_dispatched") return "partially_dispatched";
  return "in_warehouse";
}

export const dispatchStatusLabel = (row: DispatchRow) => DISPATCH_STATUS_LABELS[dispatchStateOf(row)];

/** Collection dates in order: first collection, then the final one when different. */
export function dispatchDatesOf(row: DispatchRow): string[] {
  const first = row.first_dispatch_date ?? row.dispatch_date ?? null;
  const last = row.last_dispatch_date ?? null;
  const out: string[] = [];
  if (first) out.push(first);
  if (last && last !== first && dispatchStateOf(row) !== "in_warehouse") out.push(last);
  return out;
}

/** "05 Aug 2026" or "05 Aug 2026 → 19 Aug 2026" (first + final collection). */
export function dispatchDatesLabel(row: DispatchRow, joiner = " → "): string {
  const dates = dispatchDatesOf(row);
  if (!dates.length) return "—";
  return dates.map((d) => fmtDate(d)).join(joiner);
}

/** Compute status from workflow fields (fallback when no explicit status is stored). */
export function computeCollectionStatus(row: {
  dispatch_status?: string | null;
  polishing_date?: string | null;
  drying_date?: string | null;
  dry_qty_kg?: number | null;
  dispatched_qty_kg?: number | null;
  collection_status?: string | null;
}): CollectionStatus {
  const state = dispatchStateOf(row);
  if (state === "dispatched") return "dispatched";
  if (state === "partially_dispatched") return "partially_dispatched";
  if (row.collection_status && row.collection_status in COLLECTION_STATUS_LABELS) {
    return row.collection_status as CollectionStatus;
  }
  if (row.dry_qty_kg && row.polishing_date) return "ready_for_dispatch";
  if (row.polishing_date) return "polishing";
  if (row.drying_date) return "drying";
  return "in_process";
}

export function StatusBadge({ status, kind = "collection" }: {
  status: string | null | undefined;
  kind?: "collection" | "dispatch";
}) {
  if (kind === "dispatch") {
    const s = (status ?? "in_warehouse") as DispatchStatus;
    const label = DISPATCH_STATUS_LABELS[s] ?? "In Warehouse";
    const cls = DISPATCH_STATUS_STYLES[s] ?? DISPATCH_STATUS_STYLES.in_warehouse;
    return (
      <span className={`inline-flex max-w-[9rem] items-center justify-center whitespace-normal break-words rounded-lg px-2 py-1 text-center text-[11px] font-medium leading-snug ring-1 ring-inset ${cls}`}>
        {label}
      </span>
    );
  }
  const s = (status ?? "pending") as CollectionStatus;
  const label = COLLECTION_STATUS_LABELS[s] ?? "Pending";
  const cls = COLLECTION_STATUS_STYLES[s] ?? COLLECTION_STATUS_STYLES.pending;
  return (
    <span className={`inline-flex max-w-[11rem] items-center justify-center whitespace-normal break-words rounded-lg px-2 py-1 text-center text-[11px] font-medium leading-snug ring-1 ring-inset ${cls}`}>
      {label}
    </span>
  );
}
