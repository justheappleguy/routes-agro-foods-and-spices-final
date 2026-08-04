import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Boxes } from "lucide-react";
import { kg, fmtDate } from "@/lib/format";
import { StatusBadge } from "@/lib/order-status";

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
  raw_qty_kg: number | null;
  dispatch_status: string | null;
  collection_status: string | null;
  farm_name_snapshot: string | null;
  farm: { name: string } | null;
  farmer: { name: string } | null;
};

function WarehouseStockPage() {
  const { data = [], isLoading } = useQuery({
    queryKey: ["warehouse-stock"],
    queryFn: async () => {
      const { data, error } = await supabase.from("purchases")
        .select("id, order_no, receipt_no, purchase_date, polishing_date, drying_date, dry_qty_kg, raw_qty_kg, dispatch_status, collection_status, farm_name_snapshot, farm:farms(name), farmer:farmers(name)")
        .not("dry_qty_kg", "is", null)
        .neq("dispatch_status", "dispatched")
        .order("polishing_date", { ascending: false, nullsFirst: false });
      if (error) throw error;
      return (data ?? []) as unknown as StockRow[];
    },
  });

  const totalKg = data.reduce((s, r) => s + Number(r.dry_qty_kg ?? 0), 0);
  const farmers = new Set(data.map((r) => r.farmer?.name).filter(Boolean)).size;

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
        <div className="flex gap-6 text-sm">
          <div>
            <div className="text-[11px] uppercase text-muted-foreground">Total Quantity</div>
            <div className="text-2xl font-semibold tabular-nums text-brand">{kg(totalKg)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-muted-foreground">Total Farmers</div>
            <div className="text-2xl font-semibold tabular-nums">{farmers}</div>
          </div>
        </div>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Order # / Receipt</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Farmer</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Process</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Quantity (kg)</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Completion Date</th>
                <th className="px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Loading…</td></tr>}
              {!isLoading && data.length === 0 && (
                <tr><td colSpan={6} className="p-10 text-center text-muted-foreground">No stock waiting for dispatch.</td></tr>
              )}
              {data.map((r) => (
                <tr key={r.id} className="hover:bg-muted/30">
                  <td className="px-3 py-3 font-mono text-xs">{r.order_no ?? r.receipt_no ?? "—"}</td>
                  <td className="px-3 py-3 font-medium">
                    <div>{r.farmer?.name ?? "—"}</div>
                    {(r.farm_name_snapshot ?? r.farm?.name) && (
                      <div className="text-[11px] font-normal text-muted-foreground">{r.farm_name_snapshot ?? r.farm?.name}</div>
                    )}
                  </td>
                  <td className="px-3 py-3">{r.polishing_date && r.drying_date ? "Drying & Polishing" : r.polishing_date ? "Polishing" : r.drying_date ? "Drying" : "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "—"}</td>
                  <td className="px-3 py-3 whitespace-nowrap">{fmtDate(r.polishing_date ?? r.drying_date ?? r.purchase_date)}</td>
                  <td className="px-3 py-3"><StatusBadge status="process_completed" /></td>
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