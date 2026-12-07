import { allRows } from "@/lib/balance-data";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Boxes } from "lucide-react";

import { kg, fmtDate } from "@/lib/format";
import { StatusBadge, computeCollectionStatus } from "@/lib/order-status";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { LoadingRow } from "@/components/ui/action-animation";

export const Route = createFileRoute("/_authenticated/warehouse-stock")({
  component: WarehouseStockPage,
  head: () => ({
    meta: [
      { title: "Godown Stocks — Routes Agro" },
      { name: "description", content: "Completed processes currently waiting for dispatch." },
    ],
  }),
});

type StockRow = {
  id: string;
  order_no: string | null;
  receipt_no: string | null;
  purchase_date: string;
  polishing_date: string | null;
  drying_date: string | null;
  dry_qty_kg: number | null;
  dispatched_qty_kg: number | null;
  raw_qty_kg: number | null;
  dispatch_status: string | null;
  collection_status: string | null;
  farmer_id: string | null;
  farm_name_snapshot: string | null;
  farm: { name: string } | null;
  farmer: { name: string } | null;
};

type FarmerOption = {
  id: string;
  name: string;
};

function WarehouseStockPage() {
  const { data = [], isLoading } = useQuery({
    queryKey: ["warehouse-stock"],
    queryFn: async () => {
      const data = await allRows<StockRow>((from, to) => supabase.from("purchases")
        .select("id, order_no, receipt_no, purchase_date, polishing_date, drying_date, dry_qty_kg, dispatched_qty_kg, raw_qty_kg, dispatch_status, collection_status, farmer_id, farm_name_snapshot, farm:farms(name), farmer:farmers(name)")
        .not("dry_qty_kg", "is", null)
        .neq("dispatch_status", "dispatched")
        .order("polishing_date", { ascending: false, nullsFirst: false }).order("id").range(from, to));
      // Only stock that is physically still in the godown.
      return ((data ?? []) as unknown as StockRow[]).filter(
        (r) => Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0) > 0.001,
      );
    },
  });

  // Populate the farmer filter from the master farmer list.
  const { data: farmerOptions = [] } = useQuery({
    queryKey: ["farmers", "warehouse-stock-filter"],
    queryFn: async () => {
      const data = await allRows<FarmerOption>((from, to) => supabase
        .from("farmers")
        .select("id, name")
        .order("name").order("id").range(from, to));
      return (data ?? []) as FarmerOption[];
    },
  });

  useRealtimeInvalidate(
    ["purchases", "warehouse_lots", "warehouse_lot_dispatches"],
    [["warehouse-stock"], ["purchases"], ["warehouse_lots"]],
    { pollMs: 1_500 },
  );

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [farmer, setFarmer] = useState("all");
  const [orderNo, setOrderNo] = useState("");
  const [process, setProcess] = useState("all");

  const remainingKg = (r: StockRow) => Math.max(0, Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0));
  const processOf = (r: StockRow) =>
    r.polishing_date && r.drying_date ? "both" : r.polishing_date ? "polishing" : r.drying_date ? "drying" : "none";

  const filtered = useMemo(() => data.filter((r) => {
    const d = r.polishing_date ?? r.drying_date ?? r.purchase_date;
    if (from && d < from) return false;
    if (to && d > to) return false;
    if (farmer !== "all" && r.farmer_id !== farmer) return false;
    if (orderNo && !`${r.order_no ?? ""} ${r.receipt_no ?? ""}`.toLowerCase().includes(orderNo.toLowerCase())) return false;
    if (process !== "all" && processOf(r) !== process) return false;
    return true;
  }), [data, from, to, farmer, orderNo, process]);

  const totalKg = filtered.reduce((s, r) => s + remainingKg(r), 0);
  const dispatchedKg = filtered.reduce((s, r) => s + Number(r.dispatched_qty_kg ?? 0), 0);
  const collectedKg = filtered.reduce((s, r) => s + Number(r.dry_qty_kg ?? 0), 0);
  const farmers = new Set(filtered.map((r) => r.farmer?.name).filter(Boolean)).size;

  return (
    <div className="max-w-[100rem] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Link to="/" className="text-xs text-muted-foreground inline-flex items-center gap-1 hover:text-foreground">
              <ArrowLeft className="size-3.5" /> Dashboard
            </Link>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight mt-2 flex items-center gap-2">
            <Boxes className="size-6 text-primary" /> Godown Stock Summary
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Completed processes (drying / polishing) waiting for dispatch.
          </p>
        </div>
        <div className="flex flex-wrap gap-6 text-sm">
          <div>
            <div className="text-[11px] uppercase text-muted-foreground">Total Remaining</div>
            <div className="text-2xl font-semibold tabular-nums text-brand">{kg(totalKg)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-muted-foreground">Total Dispatched</div>
            <div className="text-2xl font-semibold tabular-nums">{kg(dispatchedKg)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-muted-foreground">Total Collected</div>
            <div className="text-2xl font-semibold tabular-nums">{kg(collectedKg)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-muted-foreground">Total Farmers</div>
            <div className="text-2xl font-semibold tabular-nums">{farmers}</div>
          </div>
        </div>
      </div>

      <Card>
        <CardContent className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 p-4">
          <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="space-y-1">
            <Label className="text-xs">Farmer</Label>
            <Select value={farmer} onValueChange={setFarmer}>
              <SelectTrigger>
                <SelectValue placeholder="Select farmer" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All farmers</SelectItem>
                {farmerOptions.map((f) => (
                  <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label className="text-xs">Order # / Receipt</Label><Input value={orderNo} onChange={(e) => setOrderNo(e.target.value)} placeholder="Search" /></div>
          <div className="space-y-1"><Label className="text-xs">Process</Label>
            <Select value={process} onValueChange={setProcess}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="both">Drying &amp; Polishing</SelectItem>
                <SelectItem value="drying">Drying</SelectItem>
                <SelectItem value="polishing">Polishing</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Order # / Receipt</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Farmer</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Process</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Remaining (kg)</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Dispatched (kg)</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Completion Date</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && <LoadingRow colSpan={7} />}
              {!isLoading && filtered.length === 0 && (
                <tr><td colSpan={7} className="p-10 text-center text-muted-foreground">No stock waiting for dispatch.</td></tr>
              )}
              {filtered.map((r) => (
                <tr key={r.id} className="hover:bg-muted/30">
                  <td className="px-3 py-3 font-mono text-xs">{r.order_no ?? r.receipt_no ?? "—"}</td>
                  <td className="px-3 py-3 font-medium">
                    <div>{r.farmer?.name ?? "—"}</div>
                    {(r.farm_name_snapshot ?? r.farm?.name) && (
                      <div className="text-[11px] font-normal text-muted-foreground">{r.farm_name_snapshot ?? r.farm?.name}</div>
                    )}
                  </td>
                  <td className="px-3 py-3">{r.polishing_date && r.drying_date ? "Drying & Polishing" : r.polishing_date ? "Polishing" : r.drying_date ? "Drying" : "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-medium">{kg(remainingKg(r))}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{kg(Number(r.dispatched_qty_kg ?? 0))}</td>
                  <td className="px-3 py-3 whitespace-nowrap">{fmtDate(r.polishing_date ?? r.drying_date ?? r.purchase_date)}</td>
                  <td className="px-3 py-3"><StatusBadge status={computeCollectionStatus(r)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div>
        <Button asChild variant="outline"><Link to="/history">View full Collection and Dispatch</Link></Button>
      </div>
    </div>
  );
}
