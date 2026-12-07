import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { inr, kg, fmtDate } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { Download, Truck, MessageCircle, FileSpreadsheet, FileText, Image as ImageIcon, Clock3, CheckCircle2, PackageCheck, Warehouse, CircleHelp } from "lucide-react";
import { exportFarmerExcel, exportFarmerPdf, exportFarmerJpeg, farmerExportTotals, type FarmerExportRow } from "@/lib/farmer-export";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DISPATCH_TYPE_LABELS, DISPATCH_STATUS_LABELS,
  COLLECTION_STATUS_LABELS, dispatchStateOf, dispatchDatesLabel,
  type DispatchType, type CollectionStatus,
} from "@/lib/order-status";
import { openWhatsApp, collectionsSummaryMessage } from "@/lib/whatsapp";
import { PAYMENT_STATUS_OPTIONS, paymentStatusLabel, paymentStatusTone } from "@/lib/payment-status";
import { releaseLotsForPurchases, dispatchPurchaseQty } from "@/lib/godown";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { useActionAnimation } from "@/components/ui/action-animation";


export const Route = createFileRoute("/_authenticated/history")({
  component: HistoryPage,
});

type Row = {
  id: string;
  farmer_id: string | null;
  order_no: string | null;
  receipt_no: string | null;
  purchase_date: string;
  bags: number | null;
  sacks_count: number | null;
  dry_sacks_count: number | null;
  total_sacks_used: number | null;

  farm_name_snapshot: string | null;
  net_weight: number;
  rate: number;
  gross_amount: number;
  additional_charges: number | null;
  used_transportation: boolean | null;
  transportation_amount: number | null;
  transportation_rate_used: number | null;
  transport_fee_per_kg: number | null;
  remarks: string | null;
  raw_qty_kg: number | null;
  dry_qty_kg: number | null;
  dispatched_qty_kg: number | null;
  drying_ratio: number | null;
  drying_date: string | null;
  polishing_date: string | null;
  dryer_no: string | null;
  dispatch_status: string | null;
  dispatch_type: string | null;
  dispatch_date: string | null;
  first_dispatch_date?: string | null;
  last_dispatch_date?: string | null;
  collection_status: string | null;
  payment_status: string | null;
  amount_paid: number | null;
  advance_adjusted_amount?: number | null;
  pending_amount: number | null;
  updated_at: string | null;
  collection_charge: number | null;
  farmer: { name: string; mobile: string | null } | null;
  farm: { name: string } | null;
};

// Dispatch status is authoritative for stock availability. Some legacy/bulk
// dispatch records were marked "dispatched" without updating dispatched_qty_kg;
// in those cases, the full processed quantity is considered dispatched for display.
const isFullyDispatched = (row: Partial<Row>) =>
  dispatchStateOf(row as any) === "dispatched" ||
  String(row.dispatch_status ?? "").trim().toLowerCase() === "dispatched";

const dispatchedQtyOf = (row: Partial<Row>) => {
  const recordedQty = Math.max(0, Number(row.dispatched_qty_kg ?? 0));
  if (!isFullyDispatched(row)) return recordedQty;
  return Math.max(recordedQty, Number(row.dry_qty_kg ?? row.raw_qty_kg ?? 0));
};

const remainingStockOf = (row: Partial<Row>) => {
  if (isFullyDispatched(row)) return 0;
  return Math.max(
    0,
    Number(row.dry_qty_kg ?? row.raw_qty_kg ?? 0) -
      Number(row.dispatched_qty_kg ?? 0),
  );
};

const CHUNK = 1000;

// UI-only collection status: show only the three physical-processing stages.
const simpleCollectionStatus = (r: any): "in_process" | "process_completed" | "dispatched" => {
  if (dispatchStateOf(r) === "dispatched" || r?.dispatch_status === "dispatched") return "dispatched";
  const completed = Boolean(
    r?.drying_date &&
    r?.polishing_date &&
    r?.dry_qty_kg != null &&
    Number(r.dry_qty_kg) > 0
  );
  return completed ? "process_completed" : "in_process";
};

// Compact display-only labels keep the ledger readable without changing status values.
const compactStatusDetails: Record<string, { title: string; tone: string; icon: ReactNode }> = {
  in_process: {
    title: "In Process — Waiting for Drying & Polishing",
    tone: "text-amber-700 bg-amber-100 ring-1 ring-amber-300 dark:text-amber-300 dark:bg-amber-500/15 dark:ring-amber-400/40",
    icon: <Clock3 className="size-4 text-amber-700 dark:text-amber-300" strokeWidth={2.75} />,
  },
  process_completed: {
    title: "Process Completed",
    tone: "text-emerald-700 bg-emerald-100 ring-1 ring-emerald-300 dark:text-emerald-300 dark:bg-emerald-500/15 dark:ring-emerald-400/40",
    icon: <CheckCircle2 className="size-4 text-emerald-700 dark:text-emerald-300" strokeWidth={2.75} />,
  },
  partially_dispatched: {
    title: "Partially Dispatched",
    tone: "text-orange-700 bg-orange-100 ring-1 ring-orange-300 dark:text-orange-300 dark:bg-orange-500/15 dark:ring-orange-400/40",
    icon: <PackageCheck className="size-4 text-orange-700 dark:text-orange-300" strokeWidth={2.75} />,
  },
  in_godown: {
    title: "In Godown",
    tone: "text-sky-700 bg-sky-100 ring-1 ring-sky-300 dark:text-sky-300 dark:bg-sky-500/15 dark:ring-sky-400/40",
    icon: <Warehouse className="size-4 text-sky-700 dark:text-sky-300" strokeWidth={2.75} />,
  },
  dispatched: {
    title: "Dispatched",
    tone: "text-violet-700 bg-violet-100 ring-1 ring-violet-300 dark:text-violet-300 dark:bg-violet-500/15 dark:ring-violet-400/40",
    icon: <Truck className="size-4 text-violet-700 dark:text-violet-300" strokeWidth={2.75} />,
  },
  in_warehouse: {
    title: "In Warehouse",
    tone: "text-blue-700 bg-blue-100 ring-1 ring-blue-300 dark:text-blue-300 dark:bg-blue-500/15 dark:ring-blue-400/40",
    icon: <Warehouse className="size-4 text-blue-700 dark:text-blue-300" strokeWidth={2.75} />,
  },
};

function CompactStatus({ status, tooltip }: { status: string; tooltip?: string }) {
  const details = compactStatusDetails[status] ?? {
    title: status.replace(/_/g, " "),
    tone: "text-muted-foreground bg-muted/50",
    icon: <CircleHelp className="size-4 text-muted-foreground" strokeWidth={2.5} />,
  };

  return (
    <span
      title={tooltip ? `${details.title}\n${tooltip}` : details.title}
      aria-label={tooltip ? `${details.title}. ${tooltip}` : details.title}
      role="img"
      className={`inline-flex size-7 items-center justify-center rounded-full ${details.tone}`}
    >
      {details.icon}
    </span>
  );
}

// Date-only database values are formatted without timezone conversion.
const compactDate = (value: string | null | undefined) => {
  if (!value) return "—";
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1].slice(-2)}` : fmtDate(value);
};

// Return today's date in the browser's local timezone for date inputs.
const localTodayIso = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

/** Keeps keystrokes local to the search control and updates the search query
 * after a short pause. The table is paginated so filtering does not mount
 * thousands of DOM rows at once. */
function DebouncedHistorySearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [inputValue, setInputValue] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => onChange(inputValue), 300);
    return () => window.clearTimeout(timer);
  }, [inputValue, onChange]);

  useEffect(() => {
    setInputValue(value);
  }, [value]);

  return (
    <Input
      value={inputValue}
      onChange={(event) => setInputValue(event.target.value)}
      placeholder="Search…"
    />
  );
}

function HistoryPage() {
  const qc = useQueryClient();
  const { play, animation } = useActionAnimation();
  const { user, canWrite } = useAuth();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [dispatchFilter, setDispatchFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [transportFilter, setTransportFilter] = useState<string>("all");
  const [farmSearch, setFarmSearch] = useState("");
  const [farmerFilter, setFarmerFilter] = useState("all");


  // Dispatch dialog
  const [dispatchTarget, setDispatchTarget] = useState<Row | null>(null);
  const [dispatchType, setDispatchType] = useState<DispatchType>("collected_by_farmer");
  const [dispatchDate, setDispatchDate] = useState("");
  const [dispatchQty, setDispatchQty] = useState("");

  // Bulk selection
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkType, setBulkType] = useState<DispatchType>("collected_by_farmer");
  const [bulkDate, setBulkDate] = useState<string>(() => localTodayIso());

  // Farmer Export
  const [farmerExportOpen, setFarmerExportOpen] = useState(false);
  const [exportFarmerId, setExportFarmerId] = useState<string>("");
  const [exportFarmId, setExportFarmId] = useState<string>("all");
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const [exportStatus, setExportStatus] = useState<string>("all");
  const [exportBusy, setExportBusy] = useState(false);



  const { data, isLoading } = useQuery({
    queryKey: ["purchases", "history", { from, to, dispatchFilter, transportFilter }],
    queryFn: async () => {
      const BASE =
        "id, farmer_id, order_no, receipt_no, purchase_date, bags, sacks_count, dry_sacks_count, total_sacks_used, farm_id, farm_name_snapshot, net_weight, rate, gross_amount, additional_charges, collection_charge, transportation_amount, transport_fee_per_kg, transportation_rate_used, used_transportation, remarks, raw_qty_kg, dry_qty_kg, dispatched_qty_kg, drying_ratio, drying_date, polishing_date, dryer_no, dispatch_status, dispatch_type, dispatch_date, collection_status, payment_status, amount_paid, advance_adjusted_amount, pending_amount, updated_at, farmer:farmers(name,mobile), farm:farms(name)";
      const WITH_DATES = `${BASE}, first_dispatch_date, last_dispatch_date`;

      const build = (columns: string, includeCount = false) => {
        let query = supabase.from("purchases")
          .select(columns, includeCount ? { count: "exact" } : undefined)
          .order("purchase_date", { ascending: false })
          .order("created_at", { ascending: false }).order("id");
        if (from) query = query.gte("purchase_date", from);
        if (to) query = query.lte("purchase_date", to);
        if (dispatchFilter === "purchased_by_routes") {
          query = query.eq("dispatch_type", "purchased_by_routes");
        } else if (dispatchFilter !== "all") {
          query = query.eq("dispatch_status", dispatchFilter);
        }
        if (transportFilter === "yes") query = query.eq("used_transportation", true);
        if (transportFilter === "no") query = query.eq("used_transportation", false);
        return query;
      };

      // Fetch the first chunk to learn the exact row count, then fetch the
      // remaining chunks concurrently. The previous sequential loop added one
      // network round-trip per 1,000 purchases and made initial loading slow.
      const loadAll = async (columns: string) => {
        const first = await build(columns, true).range(0, CHUNK - 1);
        if (first.error) throw first.error;

        const firstBatch = (first.data ?? []) as unknown as Row[];
        const total = first.count ?? firstBatch.length;
        if (firstBatch.length >= total) {
          return { all: firstBatch, total };
        }

        const step = firstBatch.length;
        if (!step) throw new Error("Could not load purchase history");
        const offsets: number[] = [];
        for (let offset = step; offset < total; offset += step) offsets.push(offset);

        const all = [...firstBatch];
        const CONCURRENT_CHUNKS = 4;
        for (let i = 0; i < offsets.length; i += CONCURRENT_CHUNKS) {
          const pageResults = await Promise.all(
            offsets.slice(i, i + CONCURRENT_CHUNKS).map((offset) =>
              build(columns).range(offset, offset + step - 1),
            ),
          );
          for (const result of pageResults) {
            if (result.error) throw result.error;
            all.push(...((result.data ?? []) as unknown as Row[]));
          }
        }
        if (all.length !== total) throw new Error("History changed while loading. Refresh to retry.");
        return { all, total };
      };

      let loaded: { all: Row[]; total: number };
      try {
        loaded = await loadAll(WITH_DATES);
      } catch (error: any) {
        // Only retry with the legacy columns when the optional dispatch-date
        // fields are missing. Do not double-load on ordinary network errors.
        const message = String(error?.message ?? error).toLowerCase();
        const missingDispatchDateColumns =
          message.includes("first_dispatch_date") || message.includes("last_dispatch_date");
        if (!missingDispatchDateColumns) throw error;
        loaded = await loadAll(BASE);
      }
      // Apply every active filter again to the fetched rows before rendering.
      // This keeps the visible result set correct even when cached/server data
      // contains records outside the current filter selection.
      let rows = [...loaded.all];
      const total = loaded.total;
      const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase();

      // Date inputs and Supabase date columns use YYYY-MM-DD. Comparing the
      // date-only strings avoids timezone shifts and excludes older records.
      if (from || to) {
        rows = rows.filter((r) => {
          const date = String(r.purchase_date ?? "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
          return (!from || date >= from) && (!to || date <= to);
        });
      }

      // Check both names independently: a legacy snapshot may differ from
      // the current linked farm name on the purchase record.
      if (dispatchFilter === "purchased_by_routes") {
        rows = rows.filter((r) => r.dispatch_type === "purchased_by_routes");
      } else if (dispatchFilter !== "all") {
        rows = rows.filter((r) => String(r.dispatch_status ?? "") === dispatchFilter);
      }
      if (transportFilter === "yes") {
        rows = rows.filter((r) => r.used_transportation === true);
      } else if (transportFilter === "no") {
        rows = rows.filter((r) => r.used_transportation === false);
      }
      return { rows, total };
    },
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  });

  const { data: farmerOptions = [] } = useQuery({
    queryKey: ["farmers", "export-options"],
    queryFn: async () => {
      const { data, error } = await supabase.from("farmers").select("id,name").order("name");
      if (error) throw error;
      return data as Array<{ id: string; name: string }>;
    },
  });

  const { data: exportFarms = [] } = useQuery({
    queryKey: ["farms", "export-options", exportFarmerId],
    enabled: !!exportFarmerId,
    queryFn: async () => {
      const { data, error } = await supabase.from("farms").select("id,name").eq("farmer_id", exportFarmerId).order("name");
      if (error) throw error;
      return data as Array<{ id: string; name: string }>;
    },
  });

  const { data: farmerExportRows = [], isFetching: farmerExportLoading } = useQuery({
    queryKey: ["purchases", "farmer-export", exportFarmerId, exportFarmId, exportFrom, exportTo, exportStatus],
    enabled: !!exportFarmerId,
    queryFn: async () => {
      let query = supabase.from("purchases")
        .select("purchase_date, raw_qty_kg, dry_qty_kg, dispatched_qty_kg, dispatch_status, dispatch_date, drying_ratio, rate, gross_amount, additional_charges, payment_status, farm:farms(name)")
        .eq("farmer_id", exportFarmerId)
        .order("purchase_date", { ascending: true });
      if (exportFarmId !== "all") query = query.eq("farm_id", exportFarmId);
      if (exportFrom) query = query.gte("purchase_date", exportFrom);
      if (exportTo) query = query.lte("purchase_date", exportTo);
      if (exportStatus !== "all") query = query.eq("payment_status", exportStatus);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map((r: any): FarmerExportRow => ({
        date: fmtDate(r.purchase_date),
        farm: r.farm?.name ?? "—",
        raw_qty_kg: Number(r.raw_qty_kg ?? 0),
        dry_qty_kg: Number(r.dry_qty_kg ?? 0),
        remaining_kg: remainingStockOf(r),
        dispatch_status: DISPATCH_STATUS_LABELS[dispatchStateOf(r)],
        
        drying_ratio: Number(r.drying_ratio ?? 0),
        payment_status: paymentStatusLabel(r.payment_status),
        amount: Number(r.gross_amount ?? 0) + Number(r.additional_charges ?? 0),
      }));
    },
  });

  const exportFarmerName = farmerOptions.find((f) => f.id === exportFarmerId)?.name ?? "";

  const exportFilterLines = () => {
    const lines: string[] = [];
    if (exportFrom || exportTo) lines.push(`Period: ${exportFrom ? fmtDate(exportFrom) : "Start"} – ${exportTo ? fmtDate(exportTo) : "Today"}`);
    if (exportFarmId !== "all") lines.push(`Farm: ${exportFarms.find((f) => f.id === exportFarmId)?.name ?? "—"}`);
    if (exportStatus !== "all") lines.push(`Payment Status: ${paymentStatusLabel(exportStatus)}`);
    lines.push("Product: Cardamom");
    return lines;
  };

  const runFarmerExport = async (fmt: "xlsx" | "pdf" | "jpg") => {
    if (!exportFarmerId) { toast.error("Select a farmer first"); return; }
    if (!farmerExportRows.length) { toast.error("No records match the selected filters"); return; }
    const payload = { farmer_name: exportFarmerName, filters: exportFilterLines(), rows: farmerExportRows };
    try {
      setExportBusy(true);
      if (fmt === "xlsx") exportFarmerExcel(payload);
      else if (fmt === "pdf") exportFarmerPdf(payload);
      else await exportFarmerJpeg(payload);
      toast.success("Farmer export ready");
    } catch (e: any) {
      console.error("[FarmerExport]", e);
      toast.error(e?.message ?? "Export failed");
    } finally {
      setExportBusy(false);
    }
  };



  useRealtimeInvalidate(
    ["purchases", "warehouse_lots", "warehouse_lot_dispatches", "payments", "sack_returns", "sack_payments"],
    [["purchases"], ["warehouse_lots"], ["receivables"], ["dashboard"], ["payments"]],
    { pollMs: 15_000 },
  );

  const { data: godownPurchaseIds } = useQuery({
    queryKey: ["warehouse_lots", "in-warehouse-ids"],
    queryFn: async () => {
      // Anything still sitting in the warehouse — hold period, waiting for
      // approval or approved — counts as "in godown" for the collection list.
      const { data } = await supabase.from("warehouse_lots" as any)
        .select("purchase_ids,total_weight,dispatched_weight,status")
        .in("status", ["hold", "waiting_approval", "approved"]);
      const set = new Set<string>();
      for (const lot of (data ?? []) as any[]) {
        const remaining = Number(lot.total_weight ?? 0) - Number(lot.dispatched_weight ?? 0);
        if (remaining <= 0.001) continue;
        for (const id of lot.purchase_ids ?? []) set.add(id);
      }
      return set;
    },
  });

  const remainingOf = remainingStockOf;

  const refreshAll = () => {
    for (const key of [["purchases"], ["warehouse_lots"], ["warehouse-stock"], ["receivables"], ["dashboard"], ["payments"], ["farmers"], ["godown-approvals"]]) {
      qc.invalidateQueries({ queryKey: key });
    }
  };

  const dispatchMutation = useMutation({
    mutationFn: async () => {
      if (!dispatchTarget) throw new Error("No target");
      if (
        !dispatchTarget.drying_date ||
        !dispatchTarget.polishing_date ||
        dispatchTarget.dry_qty_kg == null ||
        Number(dispatchTarget.dry_qty_kg) <= 0
      ) {
        throw new Error("Dispatch is available only after drying and polishing are completed and dry quantity is recorded.");
      }
      const max = remainingOf(dispatchTarget);
      const qty = Number(dispatchQty) || 0;
      if (qty <= 0) throw new Error("Enter the quantity being dispatched");
      if (!dispatchDate) throw new Error("Select the dispatch date");
      if (qty > max + 0.001) throw new Error(`Only ${max.toFixed(2)} kg remain for this collection`);
      return dispatchPurchaseQty({
        purchaseId: dispatchTarget.id,
        weight: qty,
        date: dispatchDate,
        by: user?.email ?? "system",
        dispatchType,
      });
    },
    onSuccess: (res: any) => {
      const remaining = Number(res?.remaining ?? 0);
      play("dispatch", remaining > 0 ? `Dispatched — ${remaining.toFixed(2)} kg still in godown` : "Dispatch recorded");
      toast.success(remaining > 0
        ? `Dispatched. ${remaining.toFixed(2)} kg remain in the godown.`
        : "Dispatch recorded");
      refreshAll();
      setDispatchTarget(null);
    },
    onError: (e: any) => toast.error(e.message ?? "Failed to dispatch"),
  });

  // Precompute searchable text once per dataset. Each keystroke then performs
  // simple string matching instead of repeatedly normalizing every field.
  const searchableRows = useMemo(() =>
    (data?.rows ?? []).map((row) => ({
      row,
      searchText: [row.farmer?.name, row.farmer?.mobile, row.order_no, row.receipt_no]
        .filter(Boolean).join(" ").toLowerCase(),
      farmText: [row.farm_name_snapshot, row.farm?.name]
        .filter(Boolean).join(" ").toLowerCase(),
    })),
  [data?.rows]);

  // Search and collection-status filters run locally; typing never triggers a
  // Supabase request. Only 50 rows are rendered at a time to keep the DOM light.
  const rows = useMemo(() => {
    let filtered = searchableRows;
    const term = q.trim().toLowerCase();
    const farmTerm = farmSearch.trim().toLowerCase();

    if (term) filtered = filtered.filter((item) => item.searchText.includes(term));
    if (farmerFilter !== "all") {
      filtered = filtered.filter((item) => item.row.farmer_id === farmerFilter);
    }
    if (farmTerm) filtered = filtered.filter((item) => item.farmText.includes(farmTerm));
    if (statusFilter !== "all") {
      filtered = filtered.filter((item) => simpleCollectionStatus(item.row) === statusFilter);
    }
    return filtered.map((item) => item.row);
  }, [searchableRows, q, farmerFilter, farmSearch, statusFilter]);

  const PAGE_SIZE = 50;
  const [page, setPage] = useState(0);
  useEffect(() => {
    setPage(0);
  }, [q, farmerFilter, farmSearch, statusFilter, from, to, dispatchFilter, transportFilter]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleRows = useMemo(
    () => rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE),
    [rows, currentPage],
  );

  const selectedRows = rows.filter((r) => selected.has(r.id));
  const dispatchableSelected = selectedRows.filter(
    (r) =>
      r.dispatch_status !== "dispatched" &&
      r.drying_date &&
      r.polishing_date &&
      r.dry_qty_kg != null,
  );

  const toggleRow = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const selectedFarmerCount = new Set(selectedRows.map((r) => r.farmer?.name ?? "")).size;
  const multiFarmerSelection = selectedFarmerCount > 1;

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allSelected) rows.forEach((r) => next.delete(r.id));
      else rows.forEach((r) => next.add(r.id));
      return next;
    });

  const bulkDispatchMutation = useMutation({
    mutationFn: async () => {
      const ids = dispatchableSelected.map((r) => r.id);
      if (!ids.length) throw new Error("No dispatchable orders selected");
      if (!bulkDate) throw new Error("Select the dispatch date");
      if (selectedFarmerCount > 1) throw new Error("Bulk Dispatch can only be created for one farmer at a time.");
      const { error } = await supabase.from("purchases").update({
        dispatch_status: "dispatched",
        dispatch_type: bulkType,
        dispatch_date: bulkDate,
        dispatched_by: user?.id ?? null,
        collection_status: "dispatched",
      }).in("id", ids);
      if (error) throw error;
      await releaseLotsForPurchases(ids, bulkDate, user?.email ?? "system");
      return ids.length;
    },
    onSuccess: (n) => {
      play("dispatch", `${n} order${n === 1 ? "" : "s"} dispatched`);
      toast.success(`${n} order${n === 1 ? "" : "s"} dispatched`);
      refreshAll();
      setBulkOpen(false);
      setSelected(new Set());
    },
    onError: (e: any) => toast.error(e.message ?? "Failed to dispatch"),
  });

  const sendBulkWhatsApp = () => {
    if (!selectedRows.length) { toast.error("Select at least one record"); return; }
    const names = new Set(selectedRows.map((r) => r.farmer?.name ?? ""));
    const mobiles = new Set(selectedRows.map((r) => r.farmer?.mobile ?? ""));
    const singleParty = names.size === 1 && mobiles.size === 1 && !!selectedRows[0].farmer?.mobile;
    const message = collectionsSummaryMessage({
      recipient_name: singleParty ? selectedRows[0].farmer?.name : null,
      items: selectedRows.map((r) => ({
        order_no: r.order_no ?? r.receipt_no ?? null,
        date: fmtDate(r.purchase_date),
        farmer: r.farmer?.name ?? "—",
        bags: r.total_sacks_used ?? null,
        raw_qty_kg: r.raw_qty_kg ?? null,
        dry_qty_kg: r.dry_qty_kg ?? null,
        remaining_kg: r.dry_qty_kg != null ? Number(remainingOf(r).toFixed(2)) : null,
        dispatched_kg: dispatchedQtyOf(r) > 0 ? Number(dispatchedQtyOf(r).toFixed(2)) : null,
        dispatch_dates: dispatchDatesLabel(r, " and "),
        amount: Number(r.gross_amount ?? 0),
        status: COLLECTION_STATUS_LABELS[simpleCollectionStatus(r) as CollectionStatus],
      })),
    });
    if (singleParty) openWhatsApp(selectedRows[0].farmer!.mobile!, message);
    else window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  };

  const openDispatch = (r: Row) => {
    setDispatchTarget(r);
    setDispatchType("collected_by_farmer");
    setDispatchDate("");
    setDispatchQty(String(remainingOf(r)));
  };



  const exportCsv = () => {
    if (!rows.length) { toast.error("Nothing to export"); return; }
    const header = [
      "Order #", "Date", "Farmer", "Farm", "Mobile",
      "Raw Qty (kg)", "Bags (Raw)", "Rate", "Base Amount", "Transportation Charge (₹)", "Additional Charges", "Final Amount",
      "Transport", "Transportation Rate (₹/kg)", "Dryer", "Drying Date", "Polishing Date",
      "Dry Qty (kg)", "Bags (Dry)", "Drying Ratio", "Dispatched (kg)", "Remaining in Godown (kg)",
      "Collection Status", "Dispatch Status", "Dispatch Type", "Dispatch Date",
      "Final Collection Date",
      "Remarks",
    ];
    const lines = rows.map((r) => {
      const status = simpleCollectionStatus(r);
      const rawQty = Number(r.raw_qty_kg ?? 0);
      const rate = Number(r.rate ?? 0);
      const baseAmount = rawQty * rate;
      const extras = Number(r.additional_charges ?? 0);
      const storedTransportationFee = Number(r.transportation_amount ?? 0);
      const legacyTransportationFee = r.used_transportation
        ? Number(r.collection_charge ?? 0)
        : 0;
      const transportationRate = r.used_transportation
        ? Number(r.transportation_rate_used ?? r.transport_fee_per_kg ?? 0)
        : 0;
      const calculatedTransportationFee = r.used_transportation
        ? rawQty * transportationRate
        : 0;
      const transportationFee =
        storedTransportationFee > 0
          ? storedTransportationFee
          : legacyTransportationFee > 0
            ? legacyTransportationFee
            : calculatedTransportationFee;
      const finalAmount = baseAmount + transportationFee + extras;
      return [
        r.order_no ?? r.receipt_no ?? "",
        r.purchase_date, r.farmer?.name ?? "", r.farm_name_snapshot ?? r.farm?.name ?? "", r.farmer?.mobile ?? "",
        rawQty || "", r.bags ?? r.sacks_count ?? "", rate, baseAmount, transportationFee, extras, finalAmount,
        r.used_transportation ? "Yes" : "No", transportationRate || "", r.dryer_no ?? "",
        r.drying_date ?? "", r.polishing_date ?? "",
        r.dry_qty_kg ?? "", r.total_sacks_used ?? r.dry_sacks_count ?? "", r.drying_ratio ?? "",
        dispatchedQtyOf(r), remainingOf(r),

        status,
        DISPATCH_STATUS_LABELS[dispatchStateOf(r)],
        r.dispatch_type ? DISPATCH_TYPE_LABELS[r.dispatch_type as DispatchType] ?? r.dispatch_type : "",
        r.first_dispatch_date ?? r.dispatch_date ?? "",
        dispatchStateOf(r) === "dispatched" ? r.last_dispatch_date ?? "" : "",
        r.remarks ?? "",
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    });
    const totalRow = [
  "TOTAL", // Order #
  "", // Date
  "", // Farmer
  "", // Farm
  "", // Mobile
  totals.rawQty, // Raw Qty
  totals.rawBags, // Bags (Raw)
  "", // Rate
  "", // Base Amount
  "", // Transportation Charge
  "", // Additional Charges
  totals.amount, // Final Amount
  "", // Transport
  "", // Transportation Rate
  "", // Dryer
  "", // Drying Date
  "", // Polishing Date
  totals.dryQty, // Dry Qty
  totals.dryBags, // Bags (Dry)
  totals.avgRatio, // Drying Ratio
  "", // Dispatched
  totals.remainingQty, // Remaining
  "", // Collection Status
  "", // Dispatch Status
  "", // Dispatch Type
  "", // Dispatch Date
  "", // Final Collection Date
  "", // Remarks
].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");

const csv = [
  header.join(","),
  ...lines,
  totalRow,
].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `collections-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totals = useMemo(() => {
    // IMPORTANT: `rows` already contains every active search and filter result.
    // Calculate from this complete filtered set, not the unfiltered query data
    // and not `visibleRows` (which contains only the current page).
    const filteredRows = rows;

    const transportationFeeOf = (r: Row) => {
      const rawQty = Number(r.raw_qty_kg ?? 0);
      const storedTransportationFee = Number(r.transportation_amount ?? 0);
      const legacyTransportationFee = r.used_transportation
        ? Number(r.collection_charge ?? 0)
        : 0;
      const transportationRate = r.used_transportation
        ? Number(r.transportation_rate_used ?? r.transport_fee_per_kg ?? 0)
        : 0;
      const calculatedTransportationFee = r.used_transportation
        ? rawQty * transportationRate
        : 0;

      return storedTransportationFee > 0
        ? storedTransportationFee
        : legacyTransportationFee > 0
          ? legacyTransportationFee
          : calculatedTransportationFee;
    };

    const ratios = filteredRows
      .map((r) => Number(r.drying_ratio ?? 0))
      .filter((value) => value > 0);

    return {
      // Keeps the existing all-in amount used by the CSV Final Amount total.
      amount: filteredRows.reduce((sum, r) => {
        const rawQty = Number(r.raw_qty_kg ?? 0);
        const baseAmount = rawQty * Number(r.rate ?? 0);
        const extras = Number(r.additional_charges ?? 0);
        return sum + baseAmount + transportationFeeOf(r) + extras;
      }, 0),
      // These two values match the visible Total and Transportation Fee columns.
      grossAmount: filteredRows.reduce((sum, r) => sum + Number(r.gross_amount ?? 0), 0),
      transportationFee: filteredRows.reduce((sum, r) => sum + transportationFeeOf(r), 0),
      rawQty: filteredRows.reduce((sum, r) => sum + Number(r.raw_qty_kg ?? 0), 0),
      dryQty: filteredRows.reduce((sum, r) => sum + Number(r.dry_qty_kg ?? 0), 0),
      remainingQty: filteredRows.reduce(
        (sum, r) => sum + remainingOf(r),
        0,
      ),
      bags: filteredRows.reduce((sum, r) => sum + Number(r.total_sacks_used ?? 0), 0),
      rawBags: filteredRows.reduce((sum, r) => sum + Number(r.bags ?? r.sacks_count ?? 0), 0),
      dryBags: filteredRows.reduce((sum, r) => sum + Number(r.dry_sacks_count ?? 0), 0),
      avgRatio: ratios.length
        ? ratios.reduce((sum, value) => sum + value, 0) / ratios.length
        : 0,
    };
  }, [rows]);


  const H = ({ children, right, stickyLeft }: { children: ReactNode; right?: boolean; stickyLeft?: string }) => (
    <th
      className={`px-1 py-1.5 text-[10px] uppercase font-bold tracking-tight text-muted-foreground whitespace-normal leading-tight text-center bg-muted sticky top-0 z-20 ${
        right ? "text-right" : ""
      } ${stickyLeft ? "z-30 shadow-[2px_0_0_rgba(0,0,0,0.06)]" : ""}`}
      style={stickyLeft ? { left: stickyLeft, position: "sticky" } : undefined}
    >
      {children}
    </th>
  );

  return (
    <div className="max-w-[120rem] mx-auto space-y-6">
      {animation}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Collection and Dispatch</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {isLoading ? "Loading records…" : `${rows.length.toLocaleString("en-IN")} matching records`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectedRows.length > 0 && (
            <>
              <span className="text-xs text-muted-foreground">{selectedRows.length} selected</span>
              <Button variant="outline" onClick={sendBulkWhatsApp}>
                <MessageCircle className="size-4 mr-1.5" />Send to WhatsApp
              </Button>
              {canWrite && (
                <Button
                  onClick={() => {
                    if (multiFarmerSelection) {
                      toast.error("Bulk Dispatch can only be created for one farmer at a time.");
                      return;
                    }
                    setBulkType("collected_by_farmer"); setBulkDate(localTodayIso()); setBulkOpen(true);
                  }}
                  disabled={dispatchableSelected.length === 0 || multiFarmerSelection}
                  title={multiFarmerSelection ? "Bulk Dispatch can only be created for one farmer at a time." : dispatchableSelected.length === 0 ? "Selected orders are already dispatched or not ready" : "Bulk dispatch"}>
                  <Truck className="size-4 mr-1.5" />Bulk Dispatch ({dispatchableSelected.length})
                </Button>
              )}
            </>
          )}
          <Button variant="outline" onClick={exportCsv}>
            <Download className="size-4 mr-1.5" />Export CSV
          </Button>
          <Button variant="outline" onClick={() => setFarmerExportOpen(true)}>
            <FileText className="size-4 mr-1.5" />Farmer Export
          </Button>
        </div>

      </div>

      <Card>
        <CardContent className="p-4 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="space-y-1.5">
            <Label>From</Label>
            <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); }} />
          </div>
          <div className="space-y-1.5">
            <Label>To</Label>
            <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); }} />
          </div>
          <div className="space-y-1.5">
            <Label>Farmer</Label>
            <Select value={farmerFilter} onValueChange={setFarmerFilter}>
              <SelectTrigger><SelectValue placeholder="Select farmer" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All farmers</SelectItem>
                {farmerOptions.map((farmer) => (
                  <SelectItem key={farmer.id} value={farmer.id}>{farmer.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label>Search farmer / mobile / order</Label>
            <DebouncedHistorySearch value={q} onChange={setQ} />
          </div>
          <div className="space-y-1.5">
            <Label>Dispatch</Label>
            <Select value={dispatchFilter} onValueChange={(v) => { setDispatchFilter(v); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="in_warehouse">In Warehouse</SelectItem>
                <SelectItem value="partially_dispatched">Partially Collected</SelectItem>
                <SelectItem value="dispatched">Dispatched</SelectItem>
                <SelectItem value="purchased_by_routes">Purchased by Routes</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Collection status</Label>
            <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="in_process">In Process</SelectItem>
                <SelectItem value="process_completed">Process Completed</SelectItem>
                <SelectItem value="dispatched">Dispatched</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Transportation</Label>
            <Select value={transportFilter} onValueChange={(v) => { setTransportFilter(v); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="yes">Used</SelectItem>
                <SelectItem value="no">Not used</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Farm Search</Label>
            <Input
              value={farmSearch}
              onChange={(e) => setFarmSearch(e.target.value)}
              placeholder="Search farm name…"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent
          className="p-0 w-full max-w-full overflow-auto overscroll-x-contain touch-auto max-h-[75vh]"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          <div
            className="relative z-20 flex w-full min-w-[1735px] flex-wrap items-center gap-x-4 gap-y-1 border-b bg-card/95 px-3 py-2 text-[11px] sm:text-sm"
            aria-label="Collection and dispatch status legend"
          >
            <span className="mr-1 font-semibold text-foreground">Status guide:</span>
            {[
              "in_process",
              "process_completed",
              "partially_dispatched",
              "in_godown",
              "dispatched",
            ].map((key) => {
              const item = compactStatusDetails[key];
              return (
                <span key={key} className="inline-flex items-center gap-1.5 whitespace-nowrap" title={item.title}>
                  <span className={`inline-flex size-7 items-center justify-center rounded-full ${item.tone}`}>
                    {item.icon}
                  </span>
                  <span className="text-muted-foreground">{item.title}</span>
                </span>
              );
            })}
          </div>
          <table className="w-full min-w-[1735px] table-fixed text-[12px] relative border-collapse [&_th]:border [&_td]:border [&_th]:border-border [&_td]:border-border [&_th]:!px-2 [&_td]:!px-2 [&_th]:!py-2.5 [&_td]:!py-2.5 [&_th]:align-middle [&_td]:align-middle">
            <colgroup>
              {[38, 90, 80, 124, 58, 90, 85, 54, 68, 54, 60, 80, 88, 80, 56, 78, 78, 90, 118, 66, 64, 84, 50].map((width, index) => (
                <col key={index} style={{ width: `${width}px` }} />
              ))}
            </colgroup>
            <thead className="text-left">
              <tr className="bg-muted">
                <th className="px-1 py-1.5 bg-muted sticky top-0 z-30 text-center">
                  <Checkbox checked={allSelected} onCheckedChange={toggleAll} aria-label="Select all on page" />
                </th>
                <H><span title="Order Number">Order<br />#</span></H>
                <H>Date</H>
                <th className="px-1.5 py-2 text-[11px] uppercase font-bold tracking-tight text-muted-foreground text-center leading-tight bg-muted sticky top-0 left-0 z-40 w-[124px] min-w-[124px] shadow-[2px_0_0_rgba(0,0,0,0.04)]">Farmer</th>
                <H>Farm</H>
                <H>Mob.</H>
                <th className="px-1.5 py-2 text-[11px] uppercase font-bold tracking-tight text-muted-foreground whitespace-normal leading-tight text-center bg-muted sticky top-0 left-[124px] z-40 w-[85px] min-w-[85px] shadow-[2px_0_0_rgba(0,0,0,0.04)]">Raw<br />Qty</th>
                <H right><span>Raw<br />Bags</span></H>
                <H right><span>Dry<br />Qty</span></H>
                <H right><span>Dry<br />Bags</span></H>
                <H right>Ratio</H>
                <H right><span>In<br />Stock</span></H>
                <H right>Total</H>
                <H right><span>Trnp<br />Fee</span></H>
                <H>Trnp</H>
                <H>Drying</H>
                <H>Polish</H>
                <H><span>Collection<br />Status</span></H>
                <th
                  className="sticky top-0 z-20 w-[118px] min-w-[118px] max-w-[118px] bg-muted px-2 py-2 text-center text-[11px] uppercase font-bold tracking-tight text-muted-foreground leading-tight"
                  title="Outstanding balance and payment status"
                >
                  Balance
                </th>
                <H>Dispatch</H>
                <th
                  className="w-[64px] min-w-[64px] max-w-[64px] bg-muted px-2 py-2 text-center text-[10px] uppercase font-bold tracking-tight text-muted-foreground leading-tight"
                  title="Dispatch Type"
                >
                  <span>Dispatch<br />Type</span>
                </th>
                <th
                  className="w-[84px] min-w-[84px] max-w-[84px] bg-muted px-2 py-2 text-center text-[10px] uppercase font-bold tracking-tight text-muted-foreground leading-tight"
                  title="Dispatch Date"
                >
                  <span>Dispatch<br />Date</span>
                </th>
                <th
                  className="w-[50px] min-w-[50px] max-w-[50px] bg-muted px-2 py-2 text-center text-[10px] uppercase font-bold tracking-tight text-muted-foreground leading-tight"
                  title="Actions"
                >
                  Act
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && <tr><td colSpan={23} className="p-8 text-center text-muted-foreground">Loading...</td></tr>}
              {!isLoading && rows.length === 0 && (
                <tr><td colSpan={23} className="p-8 text-center text-muted-foreground">No collections match these filters.</td></tr>
              )}
              {visibleRows.map((r) => {
                const status = simpleCollectionStatus(r);
                const dispatchState = dispatchStateOf(r);
                const dispatched = dispatchState === "dispatched";
                const ready = Boolean(
                  r.drying_date &&
                  r.polishing_date &&
                  r.dry_qty_kg != null &&
                  Number(r.dry_qty_kg) > 0 &&
                  !dispatched
                );
                const collectionDisplayStatus =
                  dispatchState === "partially_dispatched"
                    ? "partially_dispatched"
                    : godownPurchaseIds?.has(r.id) && remainingOf(r) > 0
                      ? "in_godown"
                      : status === "in_process" && r.dry_qty_kg != null
                        ? "process_completed"
                        : status;
                const fullDispatchType = r.dispatch_type
                  ? DISPATCH_TYPE_LABELS[r.dispatch_type as DispatchType] ?? r.dispatch_type
                  : "—";
                const compactDispatchType = r.dispatch_type === "collected_by_farmer"
                  ? "Farmer"
                  : r.dispatch_type === "purchased_by_routes"
                    ? "Routes"
                    : fullDispatchType;

                const rawQty = Number(r.raw_qty_kg ?? 0);
                const storedTransportationFee = Number(r.transportation_amount ?? 0);
                const legacyTransportationFee = r.used_transportation
                  ? Number(r.collection_charge ?? 0)
                  : 0;
                const transportationRate = r.used_transportation
                  ? Number(r.transportation_rate_used ?? r.transport_fee_per_kg ?? 0)
                  : 0;
                const calculatedTransportationFee = r.used_transportation
                  ? rawQty * transportationRate
                  : 0;
                const transportationFee =
                  storedTransportationFee > 0
                    ? storedTransportationFee
                    : legacyTransportationFee > 0
                      ? legacyTransportationFee
                      : calculatedTransportationFee;
                const rowHoverDetails = [
                  `Order: ${r.order_no ?? r.receipt_no ?? "—"}`,
                  `Date: ${compactDate(r.purchase_date)}`,
                  `Farmer: ${r.farmer?.name ?? "—"}`,
                  `Farm: ${r.farm_name_snapshot ?? r.farm?.name ?? "—"}`,
                  `Mobile: ${r.farmer?.mobile ?? "—"}`,
                  `Raw quantity: ${r.raw_qty_kg != null ? kg(r.raw_qty_kg) : "—"}`,
                  `Raw bags: ${r.bags ?? r.sacks_count ?? "—"}`,
                  `Dry quantity: ${r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "—"}`,
                  `Dry bags: ${r.dry_sacks_count ?? "—"}`,
                  `Drying ratio: ${r.drying_ratio != null ? Number(r.drying_ratio).toFixed(2) : "—"}`,
                  `Remaining in stock: ${kg(remainingOf(r))}`,
                  `Dispatched quantity: ${kg(dispatchedQtyOf(r))}`,
                  `Total: ${inr(Number(r.gross_amount ?? 0))}`,
                  `Transportation: ${r.used_transportation ? `Yes · ${inr(transportationFee)} · ${transportationRate.toFixed(2)}/kg` : "No"}`,
                  `Drying date: ${r.drying_date ? compactDate(r.drying_date) : "—"}`,
                  `Polishing date: ${r.polishing_date ? compactDate(r.polishing_date) : "—"}`,
                  `Collection status: ${compactStatusDetails[collectionDisplayStatus]?.title ?? collectionDisplayStatus}`,
                  `Payment: ${paymentStatusLabel(r.payment_status)} · Paid ${inr(Number(r.amount_paid ?? 0))}${Number(r.advance_adjusted_amount ?? 0) > 0 ? ` (includes ${inr(Number(r.advance_adjusted_amount ?? 0))} advance adjusted)` : ""} · Due ${inr(Number(r.pending_amount ?? 0))}`,
                  `Dispatch status: ${DISPATCH_STATUS_LABELS[dispatchState] ?? dispatchState ?? "—"}`,
                  `Dispatch type: ${fullDispatchType}`,
                  `Dispatch dates: ${dispatchDatesLabel(r)}`,
                ].join("\n");

                return (
                  <tr
                    key={r.id}
                    title={rowHoverDetails}
                    data-selected={selected.has(r.id) ? "true" : undefined}
                    className={`group hover:bg-muted/40 even:bg-muted/10 transition-colors align-top ${selected.has(r.id) ? "bg-brand/5" : ""}`}
                  >
                    <td className="px-1 py-1.5">
                      <Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggleRow(r.id)} aria-label="Select row" />
                    </td>
                    <td className="px-1 py-1.5 tabular-nums font-mono text-xs">{r.order_no ?? r.receipt_no ?? "—"}</td>

                    <td title={r.updated_at ? `Edited ${timeAgo(r.updated_at)}` : compactDate(r.purchase_date)} className="px-1 py-1.5 text-[10px] leading-tight text-center">
                      <div className="whitespace-nowrap">{String(r.purchase_date).match(/^(\d{4})-(\d{2})-(\d{2})/) ? `${String(r.purchase_date).slice(8, 10)}/${String(r.purchase_date).slice(5, 7)}` : compactDate(r.purchase_date)}</div>
                      <div className="text-[9px] text-muted-foreground whitespace-nowrap">{String(r.purchase_date).match(/^\d{4}-\d{2}-\d{2}/) ? String(r.purchase_date).slice(0, 4) : ""}</div>
                      {r.updated_at && <div className="text-[9px] text-muted-foreground whitespace-nowrap">{timeAgo(r.updated_at)}</div>}
                    </td>
                    <td className="px-1.5 py-2 font-medium break-words sticky left-0 z-30 bg-background shadow-[2px_0_0_rgba(0,0,0,0.04)] w-[124px] min-w-[124px]" style={{ position: "sticky", left: "0px" }}>
                      {r.farmer?.name ?? "—"}
                    </td>
                    <td className="px-1 py-1.5 text-xs text-muted-foreground">{r.farm_name_snapshot ?? "—"}</td>
                    <td className="px-1 py-1.5 tabular-nums text-muted-foreground">{r.farmer?.mobile ?? "—"}</td>
                    <td className="px-1 py-1.5 text-right tabular-nums sticky left-[124px] z-20 bg-background/95 shadow-[2px_0_0_rgba(0,0,0,0.04)] w-[85px] min-w-[85px]">{r.raw_qty_kg != null ? kg(r.raw_qty_kg) : "—"}</td>
                    <td className="px-1 py-1.5 text-right tabular-nums text-[10px]">{r.bags ?? r.sacks_count ?? "—"}</td>
                    <td className="px-1 py-1.5 text-right tabular-nums text-[10px]">{r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "—"}</td>
                    <td className="px-1 py-1.5 text-right tabular-nums text-[10px]">{r.dry_sacks_count ?? "—"}</td>
                    <td className="px-1 py-1.5 text-right tabular-nums text-[10px]">{r.drying_ratio != null ? Number(r.drying_ratio).toFixed(2) : "—"}</td>
                    <td
                      title={`Dry quantity: ${r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "Not dried yet"}\nDispatched: ${kg(dispatchedQtyOf(r))}\nRemaining in stock: ${kg(remainingOf(r))}`}
                      className="px-1 py-1.5 text-right tabular-nums text-[10px]"
                    >
                      {remainingOf(r) <= 0 ? "—" : (
                        <>
                          <div className={remainingOf(r) > 0 ? "font-semibold" : "text-muted-foreground"}>{kg(remainingOf(r))}</div>
                          {r.dry_qty_kg == null && remainingOf(r) > 0 && (
                            <div className="text-[10px] text-muted-foreground">raw (not dried yet)</div>
                          )}
                          {dispatchedQtyOf(r) > 0 && (
                            <div className="text-[10px] text-muted-foreground">out {kg(dispatchedQtyOf(r))}</div>
                          )}
                        </>
                      )}
                    </td>


                    <td className="px-1 py-1.5 text-right tabular-nums font-semibold text-[10px]">{inr(Number(r.gross_amount ?? 0))}</td>
                    <td
                      title={r.used_transportation
                        ? `Transportation fee: ${inr(transportationFee)}\nRate: ${transportationRate.toFixed(2)} per kg`
                        : "Transportation was not used for this collection"}
                      className="px-1 py-1.5 text-right tabular-nums font-medium text-[10px]"
                    >
                      {r.used_transportation ? inr(transportationFee) : "—"}
                    </td>

                    <td className="px-1 py-1.5 text-xs">{r.used_transportation ? "Yes" : "No"}</td>
                    <td className="px-1 py-1.5 whitespace-nowrap text-[10px] text-center">{r.drying_date ? compactDate(r.drying_date) : "—"}</td>
                    <td className="px-1 py-1.5 whitespace-nowrap text-[10px] text-center">{r.polishing_date ? compactDate(r.polishing_date) : "—"}</td>
                    <td
                      title={`Collection status: ${compactStatusDetails[collectionDisplayStatus]?.title ?? collectionDisplayStatus}\nDrying: ${r.drying_date ? compactDate(r.drying_date) : "Pending"}\nPolishing: ${r.polishing_date ? compactDate(r.polishing_date) : "Pending"}\nDry quantity: ${r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "Not recorded"}`}
                      className="px-1 py-1.5 text-center"
                    >
                      <CompactStatus
                        status={collectionDisplayStatus}
                        tooltip={`Drying: ${r.drying_date ? compactDate(r.drying_date) : "Pending"} · Polishing: ${r.polishing_date ? compactDate(r.polishing_date) : "Pending"} · Dry qty: ${r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "—"}`}
                      />
                    </td>
                    <td
                      title={`Outstanding balance: ${inr(Number(r.pending_amount ?? 0))}\nPayment status: ${paymentStatusLabel(r.payment_status)}\nPaid total: ${inr(Number(r.amount_paid ?? 0))}${Number(r.advance_adjusted_amount ?? 0) > 0 ? `\nIncludes advance adjusted: ${inr(Number(r.advance_adjusted_amount ?? 0))}` : ""}`}
                      className="w-[118px] min-w-[118px] max-w-[118px] bg-card px-2 py-2 text-center tabular-nums group-hover:bg-muted/40 group-data-[selected=true]:bg-brand/5"
                    >
                      <div className="text-[12px] font-bold whitespace-nowrap">
                        {inr(Number(r.pending_amount ?? 0))}
                      </div>
                      <div className={`text-[9px] leading-tight font-semibold ${paymentStatusTone(r.payment_status)}`}>
                        {paymentStatusLabel(r.payment_status)}
                      </div>
                      {r.payment_status === "partial" && (
                        <div
                          title={`Paid ${inr(Number(r.amount_paid ?? 0))} · Due ${inr(Number(r.pending_amount ?? 0))}`}
                          className="text-[9px] leading-tight text-muted-foreground whitespace-nowrap"
                        >
                          Paid {inr(Number(r.amount_paid ?? 0))}
                          {Number(r.advance_adjusted_amount ?? 0) > 0 && (
                            <div className="text-[9px] leading-tight text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                              Includes {inr(Number(r.advance_adjusted_amount ?? 0))} advance
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-1 py-1.5 text-center">
                      {r.drying_date && r.polishing_date && r.dry_qty_kg != null ? (
                        <div className="flex flex-col items-center gap-1">
                          <CompactStatus
                            status={
                              dispatchState === "partially_dispatched"
                                ? "partially_dispatched"
                                : dispatchState === "dispatched"
                                  ? "dispatched"
                                  : "in_warehouse"
                            }
                            tooltip={`Dispatched: ${kg(dispatchedQtyOf(r))} · Remaining: ${kg(remainingOf(r))} · Type: ${fullDispatchType} · Dates: ${dispatchDatesLabel(r)}`}
                          />
                          {dispatchState === "partially_dispatched" && (
                            <span
                              title={`Out ${kg(dispatchedQtyOf(r))} · Left ${kg(remainingOf(r))}`}
                              className="text-[9px] leading-tight text-muted-foreground tabular-nums whitespace-nowrap"
                            >
                              O:{kg(dispatchedQtyOf(r))} L:{kg(remainingOf(r))}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td
                      title={`Dispatch type: ${fullDispatchType}`}
                      className="w-[64px] min-w-[64px] max-w-[64px] bg-card px-2 py-2 text-[11px] text-center group-hover:bg-muted/40 group-data-[selected=true]:bg-brand/5"
                    >
                      <span className="block truncate">{compactDispatchType}</span>
                    </td>
                    <td
                      title={`Dispatch dates: ${dispatchDatesLabel(r)}\nFirst dispatch: ${r.first_dispatch_date ? compactDate(r.first_dispatch_date) : "—"}\nLast dispatch: ${r.last_dispatch_date ? compactDate(r.last_dispatch_date) : "—"}`}
                      className="w-[84px] min-w-[84px] max-w-[84px] bg-card px-2 py-2 text-[10px] leading-tight text-center group-hover:bg-muted/40 group-data-[selected=true]:bg-brand/5"
                    >
                      {dispatchDatesLabel(r).split(" → ").map((d, i) => (
                        <div key={i} className="whitespace-nowrap">
                          {d !== "—" && <span className="text-muted-foreground">{i === 0 ? "1st " : "Fin "}</span>}
                          {d}
                        </div>
                      ))}
                    </td>
                    <td className="w-[50px] min-w-[50px] max-w-[50px] bg-card px-2 py-2 text-right group-hover:bg-muted/40 group-data-[selected=true]:bg-brand/5">
                      <div className="flex justify-end gap-1">
                        {canWrite && !dispatched && (
                          <Button
                            size="sm"
                            variant={ready ? "default" : "outline"}
                            className={`h-7 w-8 rounded-lg p-0 ${ready ? "bg-emerald-600 hover:bg-emerald-700 text-white border-transparent" : ""}`}
                            aria-label={ready ? "Dispatch this order" : "Dispatch unavailable until drying and polishing are completed"}
                            onClick={() => {
                              if (!ready) {
                                toast.error("Dispatch is available only after drying and polishing are completed and dry quantity is recorded.");
                                return;
                              }
                              openDispatch(r);
                            }}
                            title={
                              ready
                                ? "Dispatch this order"
                                : "Dispatch is available only after drying and polishing are completed and dry quantity is entered"
                            }
                          >
                            <Truck className={`size-3.5 ${!ready ? "text-blue-500" : ""}`} />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {rows.length ? (
              <tfoot className="sticky bottom-0 z-50">
                <tr className="relative z-50 bg-muted/95 font-semibold text-foreground shadow-[0_-4px_12px_rgba(0,0,0,0.10)]">
                  <td
                    className="px-1 py-1.5 text-[9px] bg-muted/95 border-t-2 border-primary/30"
                    colSpan={6}
                  >
                    <div className="flex flex-col gap-0.5 leading-tight">
                      <span className="text-[11px] font-bold uppercase tracking-wide">Filtered Total</span>
                      <span className="text-[10px] font-medium text-muted-foreground">
                        {rows.length.toLocaleString("en-IN")} matching records
                      </span>
                    </div>
                  </td>
                  <td
                    className="px-1 py-1.5 text-right tabular-nums text-[10px] bg-muted/95 border-t-2 border-primary/30 z-[60] shadow-[2px_0_0_rgba(0,0,0,0.06)] w-[85px] min-w-[85px]"
                    style={{ position: "sticky", left: "124px" }}
                  >
                    {kg(totals.rawQty)}
                  </td>
                  <td className="px-1 py-1.5 text-right tabular-nums text-[10px] bg-muted/95 border-t-2 border-primary/30">{totals.rawBags}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums text-[10px] bg-muted/95 border-t-2 border-primary/30">{kg(totals.dryQty)}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums text-[10px] bg-muted/95 border-t-2 border-primary/30">{totals.dryBags}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums text-[10px] bg-muted/95 border-t-2 border-primary/30">{totals.avgRatio.toFixed(2)}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums text-[10px] bg-muted/95 border-t-2 border-primary/30">{kg(totals.remainingQty)}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums text-[10px] font-bold text-primary bg-muted/95 border-t-2 border-primary/30">
                    {inr(totals.grossAmount)}
                  </td>
                  <td className="px-1 py-1.5 text-right tabular-nums text-[10px] font-semibold bg-muted/95 border-t-2 border-primary/30">
                    {totals.transportationFee > 0 ? inr(totals.transportationFee) : "—"}
                  </td>
                  <td colSpan={4} className="bg-muted/95 border-t-2 border-primary/30"></td>
                  <td className="w-[118px] min-w-[118px] max-w-[118px] bg-muted/95 border-t-2 border-primary/30"></td>
                  <td className="bg-muted/95 border-t-2 border-primary/30"></td>
                  <td className="w-[64px] min-w-[64px] bg-muted/95 border-t-2 border-primary/30"></td>
                  <td className="w-[84px] min-w-[84px] bg-muted/95 border-t-2 border-primary/30"></td>
                  <td className="w-[50px] min-w-[50px] bg-muted/95 border-t-2 border-primary/30"></td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </CardContent>
        {!isLoading && rows.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs text-muted-foreground">
              Showing {currentPage * PAGE_SIZE + 1}–{Math.min((currentPage + 1) * PAGE_SIZE, rows.length)} of {rows.length} matching records
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={currentPage === 0}
              >
                Previous
              </Button>
              <span className="min-w-[90px] text-center text-xs text-muted-foreground">
                Page {currentPage + 1} of {pageCount}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                disabled={currentPage >= pageCount - 1}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Dispatch dialog */}
      <Dialog open={!!dispatchTarget} onOpenChange={(o) => !o && setDispatchTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Dispatch order</DialogTitle>
            <DialogDescription>
              {dispatchTarget && (
                <>Order <span className="font-mono">{dispatchTarget.order_no ?? dispatchTarget.receipt_no ?? "—"}</span> · {dispatchTarget.farmer?.name}</>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Dispatch Type</Label>
              <Select value={dispatchType} onValueChange={(v) => setDispatchType(v as DispatchType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="collected_by_farmer">Collected by Farmer</SelectItem>
                  <SelectItem value="purchased_by_routes">Purchased by Routes</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Dispatch Date</Label>
              <Input type="date" value={dispatchDate} onChange={(e) => setDispatchDate(e.target.value)} />
            </div>
            {dispatchTarget && (
              <div className="space-y-1.5">
                <Label>Quantity to dispatch (kg)</Label>
                <Input type="number" step="0.01" min="0" max={remainingOf(dispatchTarget)}
                  value={dispatchQty} onChange={(e) => setDispatchQty(e.target.value)} />
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{kg(remainingOf(dispatchTarget))} available in the godown</span>
                  <button type="button" className="text-primary underline"
                    onClick={() => setDispatchQty(String(remainingOf(dispatchTarget)))}>Dispatch all</button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Anything left over stays in the godown and future storage charges are calculated on the remaining quantity only.
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDispatchTarget(null)}>Cancel</Button>
            <Button onClick={() => dispatchMutation.mutate()} disabled={dispatchMutation.isPending}>
              <Truck className="size-4 mr-1.5" />
              {dispatchMutation.isPending ? "Dispatching…" : "Confirm Dispatch"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk dispatch dialog */}
      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="max-w-md sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Bulk dispatch — {selectedRows[0]?.farmer?.name ?? "Farmer"}
            </DialogTitle>
            <DialogDescription>
              {dispatchableSelected.length} order{dispatchableSelected.length === 1 ? "" : "s"} will be marked as dispatched.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="max-h-72 overflow-auto rounded-lg border border-border bg-background/40">
              <table className="w-full table-fixed border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur-sm">
                  <tr>
                    <th className="w-[40%] border-b border-r border-border px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Collection Date
                    </th>
                    <th className="w-[30%] border-b border-r border-border px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Raw Qty
                    </th>
                    <th className="w-[30%] border-b border-border px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Dry Qty
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {dispatchableSelected.map((r, index) => (
                    <tr key={r.id} className={index % 2 === 0 ? "bg-background/20" : "bg-muted/20"}>
                      <td className="border-b border-r border-border/70 px-3 py-2.5 font-medium tabular-nums whitespace-nowrap">
                        {fmtDate(r.purchase_date)}
                      </td>
                      <td className="border-b border-r border-border/70 px-3 py-2.5 text-right font-medium tabular-nums whitespace-nowrap">
                        {r.raw_qty_kg != null ? kg(r.raw_qty_kg) : "—"}
                      </td>
                      <td className="border-b border-border/70 px-3 py-2.5 text-right font-medium tabular-nums whitespace-nowrap">
                        {r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-1.5">
              <Label>Dispatch Type</Label>
              <Select value={bulkType} onValueChange={(v) => setBulkType(v as DispatchType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="collected_by_farmer">Collected by Farmer</SelectItem>
                  <SelectItem value="purchased_by_routes">Purchased by Routes</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Dispatch Date</Label>
              <Input type="date" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setBulkOpen(false)}>Cancel</Button>
            <Button onClick={() => bulkDispatchMutation.mutate()} disabled={bulkDispatchMutation.isPending || dispatchableSelected.length === 0}>
              <Truck className="size-4 mr-1.5" />
              {bulkDispatchMutation.isPending ? "Dispatching…" : "Confirm Dispatch"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Farmer Export dialog */}
      <Dialog open={farmerExportOpen} onOpenChange={setFarmerExportOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Farmer Export</DialogTitle>
            <DialogDescription>
              Export a printable statement containing only the selected farmer's records.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Farmer</Label>
              <Select value={exportFarmerId} onValueChange={(v) => { setExportFarmerId(v); setExportFarmId("all"); }}>
                <SelectTrigger><SelectValue placeholder="Select a farmer" /></SelectTrigger>
                <SelectContent>
                  {farmerOptions.map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>From</Label>
                <Input type="date" value={exportFrom} onChange={(e) => setExportFrom(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>To</Label>
                <Input type="date" value={exportTo} onChange={(e) => setExportTo(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Farm</Label>
                <Select value={exportFarmId} onValueChange={setExportFarmId} disabled={!exportFarmerId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All farms</SelectItem>
                    {exportFarms.map((f) => (
                      <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Payment Status</Label>
                <Select value={exportStatus} onValueChange={setExportStatus}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    {PAYMENT_STATUS_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 col-span-2">
                <Label>Product</Label>
                <Input readOnly value="Cardamom" className="bg-muted/40" />
              </div>
            </div>
            {exportFarmerId && (
              <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs space-y-1">
                {farmerExportLoading ? "Loading records…" : (() => {
                  const t = farmerExportTotals(farmerExportRows);
                  return (
                    <>
                      <div>{farmerExportRows.length} record{farmerExportRows.length === 1 ? "" : "s"} match the filters</div>
                      <div className="tabular-nums">Total Raw {kg(t.raw)} · Total Dry {kg(t.dry)}</div>
                      <div className="tabular-nums">Total In Warehousing {kg(t.remaining)}</div>
                      <div className="tabular-nums">Avg Ratio {t.avgRatio.toFixed(2)} · Total {inr(t.amount)}</div>

                    </>
                  );
                })()}
              </div>
            )}
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" disabled={exportBusy || !exportFarmerId} onClick={() => runFarmerExport("xlsx")}>
              <FileSpreadsheet className="size-4 mr-1.5" />Excel
            </Button>
            <Button variant="outline" disabled={exportBusy || !exportFarmerId} onClick={() => runFarmerExport("pdf")}>
              <FileText className="size-4 mr-1.5" />PDF
            </Button>
            <Button variant="outline" disabled={exportBusy || !exportFarmerId} onClick={() => runFarmerExport("jpg")}>
              <ImageIcon className="size-4 mr-1.5" />JPEG
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
