import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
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
import { Download, Truck, MessageCircle, FileSpreadsheet, FileText, Image as ImageIcon } from "lucide-react";
import { exportFarmerExcel, exportFarmerPdf, exportFarmerJpeg, farmerExportTotals, type FarmerExportRow } from "@/lib/farmer-export";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import {
  StatusBadge, computeCollectionStatus, DISPATCH_TYPE_LABELS, DISPATCH_STATUS_LABELS,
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
  pending_amount: number | null;
  updated_at: string | null;
  collection_charge: number | null;
  farmer: { name: string; mobile: string | null } | null;
  farm: { name: string } | null;
};

const CHUNK = 1000;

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


  // Dispatch dialog
  const [dispatchTarget, setDispatchTarget] = useState<Row | null>(null);
  const [dispatchType, setDispatchType] = useState<DispatchType>("collected_by_farmer");
  const [dispatchDate, setDispatchDate] = useState("");
  const [dispatchQty, setDispatchQty] = useState("");

  // Bulk selection
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkType, setBulkType] = useState<DispatchType>("collected_by_farmer");
  const [bulkDate, setBulkDate] = useState("");

  // Farmer Export
  const [farmerExportOpen, setFarmerExportOpen] = useState(false);
  const [exportFarmerId, setExportFarmerId] = useState<string>("");
  const [exportFarmId, setExportFarmId] = useState<string>("all");
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const [exportStatus, setExportStatus] = useState<string>("all");
  const [exportBusy, setExportBusy] = useState(false);



  const { data, isLoading } = useQuery({
    queryKey: ["purchases", "history", { from, to, q, dispatchFilter, statusFilter, transportFilter }],
    queryFn: async () => {
      const BASE =
        "id, order_no, receipt_no, purchase_date, bags, sacks_count, dry_sacks_count, total_sacks_used, farm_id, farm_name_snapshot, net_weight, rate, gross_amount, additional_charges, collection_charge, transportation_amount, transport_fee_per_kg, transportation_rate_used, used_transportation, remarks, raw_qty_kg, dry_qty_kg, dispatched_qty_kg, drying_ratio, drying_date, polishing_date, dryer_no, dispatch_status, dispatch_type, dispatch_date, collection_status, payment_status, amount_paid, pending_amount, updated_at, farmer:farmers(name,mobile), farm:farms(name)";
      const WITH_DATES = `${BASE}, first_dispatch_date, last_dispatch_date`;

      const build = (columns: string) => {
        let query = supabase.from("purchases")
          .select(columns, { count: "exact" })
          .order("purchase_date", { ascending: false })
          .order("created_at", { ascending: false });
        if (from) query = query.gte("purchase_date", from);
        if (to) query = query.lte("purchase_date", to);
        if (dispatchFilter !== "all") query = query.eq("dispatch_status", dispatchFilter);
        if (transportFilter === "yes") query = query.eq("used_transportation", true);
        if (transportFilter === "no") query = query.eq("used_transportation", false);
        return query;
      };

      // Load every matching record (chunked) so the table and all exports
      // always work on the full dataset instead of a single page.
      const loadAll = async (columns: string) => {
        const all: Row[] = [];
        let total = 0;
        for (let offset = 0; ; offset += CHUNK) {
          const { data, error, count } = await build(columns).range(offset, offset + CHUNK - 1);
          if (error) throw error;
          const batch = (data ?? []) as unknown as Row[];
          all.push(...batch);
          total = count ?? all.length;
          if (batch.length < CHUNK || all.length >= total) break;
        }
        return { all, total };
      };

      let loaded: { all: Row[]; total: number };
      try {
        loaded = await loadAll(WITH_DATES);
      } catch {
        // Dispatch-date columns not migrated yet — fall back gracefully.
        loaded = await loadAll(BASE);
      }
      let rows = loaded.all;
      const total = loaded.total;
      if (q.trim()) {
        const s = q.toLowerCase();
        rows = rows.filter((r) =>
          r.farmer?.name?.toLowerCase().includes(s) ||
          (r.farmer?.mobile ?? "").toLowerCase().includes(s) ||
          (r.order_no ?? "").toLowerCase().includes(s) ||
          (r.receipt_no ?? "").toLowerCase().includes(s),
        );
      }

      // Farm name search. This works with both the current farm relation
      // and the saved farm_name_snapshot on older records.
      if (farmSearch.trim()) {
        const s = farmSearch.trim().toLowerCase();
        rows = rows.filter((r) =>
          (r.farm_name_snapshot ?? r.farm?.name ?? "").toLowerCase().includes(s),
        );
      }

      if (statusFilter !== "all") {
        rows = rows.filter((r) => computeCollectionStatus(r) === statusFilter);
      }
      return { rows, total };
    },
  });

  /** Every dispatch event (2nd, 3rd… partial dispatch included). */
  const { data: dispatchEvents } = useQuery({
    queryKey: ["purchase_dispatches", "history"],
    queryFn: async () => {
      const map = new Map<string, Array<{ date: string; weight: number }>>();
      const { data, error } = await supabase
        .from("purchase_dispatches" as any)
        .select("purchase_id, dispatch_date, weight")
        .order("dispatch_date", { ascending: true });
      if (error) return map; // ledger not migrated yet
      for (const d of (data ?? []) as any[]) {
        const list = map.get(d.purchase_id) ?? [];
        list.push({ date: d.dispatch_date, weight: Number(d.weight ?? 0) });
        map.set(d.purchase_id, list);
      }
      return map;
    },
  });

  const eventsOf = (id: string) => dispatchEvents?.get(id) ?? [];

  const { data: farmOptions = [] } = useQuery({
    queryKey: ["farms", "filter-options"],
    queryFn: async () => {
      const { data, error } = await supabase.from("farms").select("id,name").order("name");
      if (error) throw error;
      return data as Array<{ id: string; name: string }>;
    },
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
        remaining_kg: Math.max(0, Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0)),
        dispatch_status: DISPATCH_STATUS_LABELS[dispatchStateOf(r)],
        
        drying_ratio: Number(r.drying_ratio ?? 0),
        payment_status: paymentStatusLabel(r.payment_status),
        amount: Number(r.gross_amount ?? 0),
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
    { pollMs: 1_500 },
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

  const remainingOf = (r: Row) =>
    Math.max(0, Number(r.dry_qty_kg ?? r.raw_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0));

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

  const rows = data?.rows ?? [];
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
        dispatched_kg: Number(r.dispatched_qty_kg ?? 0) > 0 ? Number(Number(r.dispatched_qty_kg).toFixed(2)) : null,
        dispatch_dates: dispatchDatesLabel(r, " and "),
        amount: Number(r.gross_amount ?? 0),
        status: COLLECTION_STATUS_LABELS[computeCollectionStatus(r) as CollectionStatus],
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
    if (!data?.rows.length) { toast.error("Nothing to export"); return; }
    const header = [
      "Order #", "Date", "Farmer", "Farm", "Mobile",
      "Raw Qty (kg)", "Bags (Raw)", "Rate", "Base Amount", "Transportation Charge (₹)", "Additional Charges", "Final Amount",
      "Transport", "Transportation Rate (₹/kg)", "Dryer", "Drying Date", "Polishing Date",
      "Dry Qty (kg)", "Bags (Dry)", "Drying Ratio", "Dispatched (kg)", "Remaining in Godown (kg)",
      "Collection Status", "Dispatch Status", "Dispatch Type", "Dispatch Date",
      "Final Collection Date",
      "Remarks",
    ];
    const lines = data.rows.map((r) => {
      const status = computeCollectionStatus(r);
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
        Number(r.dispatched_qty_kg ?? 0), Math.max(0, Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0)),

        status,
        DISPATCH_STATUS_LABELS[dispatchStateOf(r)],
        r.dispatch_type ? DISPATCH_TYPE_LABELS[r.dispatch_type as DispatchType] ?? r.dispatch_type : "",
        r.first_dispatch_date ?? r.dispatch_date ?? "",
        dispatchStateOf(r) === "dispatched" ? r.last_dispatch_date ?? "" : "",
        r.remarks ?? "",
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    });
    const csv = [header.join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `collections-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totals = useMemo(() => {
    const rows = data?.rows ?? [];
    const ratios = rows.map((r) => Number(r.drying_ratio ?? 0)).filter((v) => v > 0);
    return {
      amount: rows.reduce((s, r) => s + Number(r.gross_amount), 0),
      rawQty: rows.reduce((s, r) => s + Number(r.raw_qty_kg ?? 0), 0),
      dryQty: rows.reduce((s, r) => s + Number(r.dry_qty_kg ?? 0), 0),
      remainingQty: rows.reduce((s, r) => s + Math.max(0, Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0)), 0),
      bags: rows.reduce((s, r) => s + Number(r.total_sacks_used ?? 0), 0),
      rawBags: rows.reduce((s, r) => s + Number(r.bags ?? r.sacks_count ?? 0), 0),
      dryBags: rows.reduce((s, r) => s + Number(r.dry_sacks_count ?? 0), 0),
      avgRatio: ratios.length ? ratios.reduce((s, v) => s + v, 0) / ratios.length : 0,
    };
  }, [data?.rows]);


  const H = ({ children, right }: { children: ReactNode; right?: boolean }) => (
    <th
      className={`px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap ${right ? "text-right" : ""}`}
      style={{ position: "sticky", top: 0, zIndex: 500, background: "rgba(242,245,235,1)" }}
    >
      {children}
    </th>
  );

  return (
    <div className="max-w-[120rem] mx-auto space-y-6">
      <style>{`
        .history-table-scroll {
          position: relative !important;
          width: 100% !important;
          max-width: 100% !important;
          max-height: calc(100vh - 330px) !important;
          overflow: auto !important;
          scrollbar-gutter: stable;
        }
        .history-table {
          width: 2750px !important;
          min-width: 2750px !important;
          table-layout: fixed !important;
          border-collapse: separate !important;
          border-spacing: 0 !important;
        }
        .history-table thead th {
          position: sticky !important;
          top: 0 !important;
          z-index: 500 !important;
          background: rgba(242,245,235,1) !important;
          opacity: 1 !important;
        }
        .history-table thead th:nth-child(4) {
          left: 0 !important;
          width: 180px !important;
          min-width: 180px !important;
          max-width: 180px !important;
          z-index: 700 !important;
        }
        .history-table thead th:nth-child(7) {
          left: 180px !important;
          width: 110px !important;
          min-width: 110px !important;
          max-width: 110px !important;
          z-index: 699 !important;
        }
        .history-table tbody td:nth-child(4) {
          position: sticky !important;
          left: 0 !important;
          width: 180px !important;
          min-width: 180px !important;
          max-width: 180px !important;
          z-index: 400 !important;
          background: rgba(226,235,207,0.98) !important;
          opacity: 1 !important;
          box-shadow: 4px 0 8px rgba(0,0,0,0.08) !important;
        }
        .history-table tbody td:nth-child(7) {
          position: sticky !important;
          left: 180px !important;
          width: 110px !important;
          min-width: 110px !important;
          max-width: 110px !important;
          z-index: 399 !important;
          background: rgba(248,249,246,0.98) !important;
          opacity: 1 !important;
          box-shadow: 4px 0 8px rgba(0,0,0,0.05) !important;
        }
        .history-table tbody td:nth-child(4),
        .history-table tbody td:nth-child(7) {
          transform: none !important;
        }
        .history-table tbody td:not(:nth-child(4)):not(:nth-child(7)) {
          position: static !important;
          left: auto !important;
          right: auto !important;
          transform: none !important;
        }
        .history-table .history-actions-cell,
        .history-table td:last-child {
          position: static !important;
          left: auto !important;
          right: auto !important;
          z-index: auto !important;
          width: 130px !important;
          min-width: 130px !important;
        }
        .history-table tbody tr.history-total-row {
          position: sticky !important;
          bottom: 0 !important;
          z-index: 1000 !important;
          background: rgba(226,235,207,1) !important;
          opacity: 1 !important;
        }
        .history-table tbody tr.history-total-row > td {
          position: static !important;
          background: rgba(226,235,207,1) !important;
          opacity: 1 !important;
          z-index: auto !important;
        }
        .history-table tbody tr.history-total-row > td:last-child {
          background: rgba(226,235,207,1) !important;
        }
        .dark .history-table thead th {
          background: rgba(35,43,31,1) !important;
        }
        .dark .history-table tbody td:nth-child(4),
        .dark .history-table tbody td:nth-child(7),
        .dark .history-table tbody tr.history-total-row > td {
          background: rgba(35,45,31,1) !important;
        }
      `}</style>
      {animation}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Collection and Dispatch</h1>
          <p className="text-sm text-muted-foreground mt-1">{data?.total ?? 0} total records</p>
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
                    setBulkType("collected_by_farmer"); setBulkDate(""); setBulkOpen(true);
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
          <div className="space-y-1.5 md:col-span-2">
            <Label>Search farmer / mobile / order</Label>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" />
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
                <SelectItem value="drying">Drying</SelectItem>
                <SelectItem value="polishing">Polishing</SelectItem>
                <SelectItem value="ready_for_dispatch">Ready for Dispatch</SelectItem>
                <SelectItem value="process_completed">Process Completed</SelectItem>
                <SelectItem value="partially_dispatched">Partially Collected</SelectItem>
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
        <CardContent className="p-0">
          <div className="history-table-scroll" style={{ position: "relative", width: "100%", maxWidth: "100%", maxHeight: "calc(100vh - 330px)", overflow: "auto", WebkitOverflowScrolling: "touch" }}>
            <table className="history-table text-sm" style={{ tableLayout: "fixed", width: "2750px", minWidth: "2750px", borderCollapse: "separate", borderSpacing: 0 }}>
              <colgroup>
                <col style={{ width: 40 }} /><col style={{ width: 90 }} /><col style={{ width: 110 }} />
                <col style={{ width: 180 }} /><col style={{ width: 140 }} /><col style={{ width: 130 }} />
                <col style={{ width: 110 }} /><col style={{ width: 90 }} /><col style={{ width: 110 }} />
                <col style={{ width: 90 }} /><col style={{ width: 90 }} /><col style={{ width: 120 }} />
                <col style={{ width: 120 }} /><col style={{ width: 150 }} /><col style={{ width: 90 }} />
                <col style={{ width: 110 }} /><col style={{ width: 110 }} /><col style={{ width: 170 }} />
                <col style={{ width: 180 }} /><col style={{ width: 130 }} /><col style={{ width: 130 }} />
                <col style={{ width: 130 }} /><col style={{ width: 130 }} />
              </colgroup>
            <thead className="bg-muted/40 text-left" style={{ position: "sticky", top: 0, zIndex: 500 }}>
              <tr>
                <th className="px-3 py-3 w-10" style={{ position: "sticky", top: 0, zIndex: 500, background: "rgba(242,245,235,1)" }}>
                  <Checkbox checked={allSelected} onCheckedChange={toggleAll} aria-label="Select all on page" />
                </th>
                <H>Order #</H>
                <H>Date</H>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap" style={{ position: "sticky", left: 0, top: 0, zIndex: 700, width: 180, minWidth: 180, maxWidth: 180, background: "rgba(242,245,235,1)" }}>Farmer</th>
                <H>Farm</H>
                <H>Mobile</H>
                <th className="px-3 py-3 text-right text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap" style={{ position: "sticky", left: 180, top: 0, zIndex: 699, width: 110, minWidth: 110, maxWidth: 110, background: "rgba(242,245,235,1)" }}>Raw Qty</th>
                <H right>Bags (Raw)</H>
                <H right>Dry Qty</H>
                <H right>Bags (Dry)</H>
                <H right>Dry Ratio</H>
                <H right>In Godown</H>
                <H right>Total</H>
                <H right>Transportation Fee</H>

                <H>Transport</H>
                <H>Drying</H>
                <H>Polishing</H>
                <H>Collection Status</H>
                <H>Payment</H>
                <H>Dispatch</H>
                <H>Dispatch Type</H>
                <H>Dispatch Date</H>
                <H>&nbsp;</H>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && <tr><td colSpan={23} className="p-8 text-center text-muted-foreground">Loading...</td></tr>}
              {!isLoading && (data?.rows ?? []).length === 0 && (
                <tr><td colSpan={23} className="p-8 text-center text-muted-foreground">No collections match these filters.</td></tr>
              )}
              {data?.rows.map((r) => {
                const status = computeCollectionStatus(r);
                const ready = Boolean(
                  r.drying_date &&
                  r.polishing_date &&
                  r.dry_qty_kg != null &&
                  Number(r.dry_qty_kg) > 0 &&
                  status === "ready_for_dispatch"
                );
                const dispatchState = dispatchStateOf(r);
                const dispatched = dispatchState === "dispatched";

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

                return (
                  <tr key={r.id} className={`hover:bg-muted/40 even:bg-muted/10 transition-colors align-top ${selected.has(r.id) ? "bg-brand/5" : ""}`}>
                    <td className="px-3 py-3">
                      <Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggleRow(r.id)} aria-label="Select row" />
                    </td>
                    <td className="px-3 py-3 tabular-nums font-mono text-xs">{r.order_no ?? r.receipt_no ?? "—"}</td>

                    <td className="px-3 py-3 whitespace-nowrap">
                      <div>{fmtDate(r.purchase_date)}</div>
                      {r.updated_at && (
                        <div className="text-[10px] text-muted-foreground">edited {timeAgo(r.updated_at)}</div>
                      )}
                    </td>
                    <td
                      className="history-farmer-cell px-3 py-3 font-medium"
                      style={{ position: "sticky", left: 0, zIndex: 400, width: 180, minWidth: 180, maxWidth: 180, background: "rgba(226,235,207,0.98)", boxShadow: "4px 0 8px rgba(0,0,0,0.08)" }}
                    >
                      {r.farmer?.name ?? "—"}
                    </td>
                    <td className="px-3 py-3 text-xs text-muted-foreground">{r.farm_name_snapshot ?? "—"}</td>
                    <td className="px-3 py-3 tabular-nums text-muted-foreground">{r.farmer?.mobile ?? "—"}</td>
                    <td
                      className="history-rawqty-cell px-3 py-3 text-right tabular-nums"
                      style={{ position: "sticky", left: 180, zIndex: 399, width: 110, minWidth: 110, maxWidth: 110, background: "rgba(248,249,246,0.98)", boxShadow: "4px 0 8px rgba(0,0,0,0.05)" }}
                    >{r.raw_qty_kg != null ? kg(r.raw_qty_kg) : "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.bags ?? r.sacks_count ?? "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.dry_sacks_count ?? "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.drying_ratio != null ? Number(r.drying_ratio).toFixed(2) : "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {remainingOf(r) <= 0 && !Number(r.dispatched_qty_kg ?? 0) ? "—" : (
                        <>
                          <div className={remainingOf(r) > 0 ? "font-semibold" : "text-muted-foreground"}>{kg(remainingOf(r))}</div>
                          {r.dry_qty_kg == null && remainingOf(r) > 0 && (
                            <div className="text-[10px] text-muted-foreground">raw (not dried yet)</div>
                          )}
                          {Number(r.dispatched_qty_kg ?? 0) > 0 && (
                            <div className="text-[10px] text-muted-foreground">out {kg(Number(r.dispatched_qty_kg))}</div>
                          )}
                        </>
                      )}
                    </td>


                    <td className="px-3 py-3 text-right tabular-nums font-semibold">{inr(Number(r.gross_amount ?? 0))}</td>
                    <td className="px-3 py-3 text-right tabular-nums font-medium">
                      {r.used_transportation ? inr(transportationFee) : "—"}
                    </td>

                    <td className="px-3 py-3 text-xs">{r.used_transportation ? "Yes" : "No"}</td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs">{r.drying_date ? fmtDate(r.drying_date) : "—"}</td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs">{r.polishing_date ? fmtDate(r.polishing_date) : "—"}</td>
                    <td className="px-3 py-3"><StatusBadge status={
                        dispatchState === "partially_dispatched"
                          ? "partially_dispatched"
                          : godownPurchaseIds?.has(r.id) && remainingOf(r) > 0
                          ? "in_godown"
                          : status === "in_process" && r.dry_qty_kg != null ? "process_completed" : status
                      } /></td>
                    <td className="px-3 py-3">
                      <div className={`text-xs font-semibold ${paymentStatusTone(r.payment_status)}`}>
                        {paymentStatusLabel(r.payment_status)}
                      </div>
                      {r.payment_status === "partial" && (
                        <div className="text-[10px] text-muted-foreground tabular-nums">
                          Paid {inr(Number(r.amount_paid ?? 0))} · Due {inr(Number(r.pending_amount ?? 0))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {r.drying_date && r.polishing_date && r.dry_qty_kg != null ? (
                        <>
                          {dispatchState === "partially_dispatched" ? (
                            <StatusBadge status="partially_dispatched" kind="dispatch" />
                          ) : dispatchState === "dispatched" ? (
                            <StatusBadge status="dispatched" kind="dispatch" />
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium">
                              In Warehouse
                            </span>
                          )}

                          {dispatchState === "partially_dispatched" && (
                            <div className="text-[10px] text-muted-foreground tabular-nums mt-1">
                              Out {kg(Number(r.dispatched_qty_kg ?? 0))} · Left {kg(remainingOf(r))}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {r.dispatch_type ? DISPATCH_TYPE_LABELS[r.dispatch_type as DispatchType] ?? "—" : "—"}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {dispatchDatesLabel(r).split(" → ").map((d, i) => (
                        <div key={i} className="whitespace-nowrap">
                          {d !== "—" && <span className="text-muted-foreground mr-1">{i === 0 ? "1st:" : "Final:"}</span>}
                          {d}
                        </div>
                      ))}
                    </td>
                    <td className="history-actions-cell px-3 py-3 text-right" style={{ position: "static", width: 130, minWidth: 130 }}>
                      {canWrite && !dispatched && (
                        <Button
                          size="sm"
                          variant="default"
                          className="rounded-xl"
                          disabled={!ready}
                          onClick={() => {
                            if (!ready) return;
                            openDispatch(r);
                          }}
                          title={
                            ready
                              ? "Dispatch this order"
                              : "Dispatch is available only after drying and polishing are completed and dry quantity is entered"
                          }
                        >
                          <Truck className="size-3.5 mr-1" />Dispatch
                        </Button>
                      )}                    </td>
                  </tr>
                );
              })}
              {data?.rows.length ? (
                <tr className="history-total-row bg-muted/30 font-semibold">
                  <td className="px-3 py-3" colSpan={6}>Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{kg(totals.rawQty)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.rawBags}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{kg(totals.dryQty)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.dryBags}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.avgRatio.toFixed(2)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{kg(totals.remainingQty)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-brand">{inr(totals.amount)}</td>

                  <td colSpan={10}></td>
                </tr>
              ) : null}
            </tbody>
            </table>
          </div>
        </CardContent>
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
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Bulk dispatch</DialogTitle>
            <DialogDescription>
              {dispatchableSelected.length} order{dispatchableSelected.length === 1 ? "" : "s"} will be marked as dispatched.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border divide-y divide-border text-xs">
              {dispatchableSelected.map((r) => (
                <div key={r.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="font-mono">{r.order_no ?? r.receipt_no ?? "—"}</span>
                  <span className="text-muted-foreground truncate">{r.farmer?.name ?? "—"}</span>
                </div>
              ))}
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
