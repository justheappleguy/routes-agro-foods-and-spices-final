import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Download, Printer, Search } from "lucide-react";
import { inr, kg, fmtDate } from "@/lib/format";
import { fetchWarehouseLots, type WarehouseLot } from "@/lib/godown";

export const Route = createFileRoute("/_authenticated/warehouse-history")({
  component: WarehouseHistory,
});


type Row = {
  id: string; entry_no: string | null; entry_date: string; farmer_name: string;
  commodity: string; grade: string | null; net_weight: number; storage_days: number;
  warehouse_charge: number; status: string; remarks: string | null;
};

function WarehouseHistory() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [commodity, setCommodity] = useState("");
  const [grade, setGrade] = useState("");
  const [status, setStatus] = useState("all");
  const [entryNo, setEntryNo] = useState("");

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["warehousing", "history"],
    queryFn: async () => {
      const { data, error } = await supabase.from("warehousing").select("*").order("entry_date", { ascending: false }).limit(500);
      if (error) throw error;
      return (data ?? []) as unknown as Row[];
    },
  });

  const { data: lots = [] } = useQuery({
    queryKey: ["warehouse_lots"],
    queryFn: fetchWarehouseLots,
    retry: false,
  });
  const releasedLots = useMemo(
    () => (lots as WarehouseLot[]).filter((l) => l.status === "released"),
    [lots],
  );

  const filtered = useMemo(() => rows.filter((r) => {
    if (from && r.entry_date < from) return false;
    if (to && r.entry_date > to) return false;
    if (commodity && !r.commodity.toLowerCase().includes(commodity.toLowerCase())) return false;
    if (grade && (r.grade ?? "").toLowerCase() !== grade.toLowerCase()) return false;
    if (status !== "all" && r.status !== status) return false;
    if (entryNo && !(r.entry_no ?? "").toLowerCase().includes(entryNo.toLowerCase())) return false;
    if (search && !r.farmer_name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }), [rows, from, to, commodity, grade, status, entryNo, search]);

  const totals = useMemo(() => ({
    weight: filtered.reduce((s, r) => s + Number(r.net_weight || 0), 0),
    charge: filtered.reduce((s, r) => s + Number(r.warehouse_charge || 0), 0),
    count: filtered.length,
  }), [filtered]);

  const exportCsv = () => {
    const header = ["Entry #", "Date", "Farmer", "Commodity", "Grade", "Weight (kg)", "Storage Days", "Charge", "Status", "Remarks"];
    const rowsCsv = filtered.map((r) => [
      r.entry_no ?? "", r.entry_date, r.farmer_name, r.commodity, r.grade ?? "",
      r.net_weight, r.storage_days, r.warehouse_charge, r.status, (r.remarks ?? "").replace(/"/g, '""'),
    ]);
    const csv = [header, ...rowsCsv].map((r) => r.map((c) => `"${c}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `warehousing-history-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Warehousing History</h1>
          <p className="text-sm text-muted-foreground mt-1">All warehouse entries with filters and export.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => window.print()}><Printer className="size-4 mr-1" />Print</Button>
          <Button onClick={exportCsv}><Download className="size-4 mr-1" />Export CSV</Button>
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Filters</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
          <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="space-y-1"><Label className="text-xs">Entry #</Label><Input value={entryNo} onChange={(e) => setEntryNo(e.target.value)} placeholder="W…" /></div>
          <div className="space-y-1"><Label className="text-xs">Farmer</Label>
            <div className="relative"><Search className="size-3.5 absolute left-2 top-2.5 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} className="pl-7" placeholder="Search" />
            </div>
          </div>
          <div className="space-y-1"><Label className="text-xs">Commodity</Label><Input value={commodity} onChange={(e) => setCommodity(e.target.value)} /></div>
          <div className="space-y-1"><Label className="text-xs">Grade</Label><Input value={grade} onChange={(e) => setGrade(e.target.value)} /></div>
          <div className="space-y-1"><Label className="text-xs">Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="in_storage">In Storage</SelectItem>
                <SelectItem value="released">Released</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Released Warehousing Stock ({releasedLots.length})</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="overflow-auto max-h-[70vh]">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground sticky top-0 z-30 backdrop-blur-md">
                <tr>
                  <th className="text-left p-3">Farmer</th>
                  <th className="text-left p-3">Approved On</th>
                  <th className="text-left p-3">Released On</th>
                  <th className="text-right p-3">Weight</th>
                  <th className="text-right p-3">Days</th>
                  <th className="text-right p-3">Charge</th>
                  <th className="text-left p-3">Released By</th>
                </tr>
              </thead>
              <tbody>
                {releasedLots.length === 0 && (
                  <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No released warehousing stock yet.</td></tr>
                )}
                {releasedLots.map((l) => (
                  <tr key={l.id} className="border-t hover:bg-muted/40 transition-colors">
                    <td className="p-3">{l.farmer_name}</td>
                    <td className="p-3">{l.approval_date ? fmtDate(l.approval_date) : "—"}</td>
                    <td className="p-3">{l.release_date ? fmtDate(l.release_date) : "—"}</td>
                    <td className="p-3 text-right tabular-nums">{kg(l.total_weight)}</td>
                    <td className="p-3 text-right tabular-nums">{l.storage_days_final ?? 0}</td>
                    <td className="p-3 text-right tabular-nums font-medium">{inr(l.final_charge ?? 0)}</td>
                    <td className="p-3 text-xs text-muted-foreground">{l.released_by ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Manual Entries ({totals.count})</CardTitle>
          <div className="text-sm text-muted-foreground">
            Total Weight: <span className="font-semibold text-foreground">{kg(totals.weight)}</span> · Total Charge: <span className="font-semibold text-brand">{inr(totals.charge)}</span>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-auto max-h-[70vh]">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground sticky top-0 z-30 backdrop-blur-md">
                <tr>
                  <th className="text-left p-3">Entry #</th>
                  <th className="text-left p-3">Date</th>
                  <th className="text-left p-3">Farmer</th>
                  <th className="text-left p-3">Commodity</th>
                  <th className="text-left p-3">Grade</th>
                  <th className="text-right p-3">Weight</th>
                  <th className="text-right p-3">Days</th>
                  <th className="text-right p-3">Charge</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-left p-3">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {isLoading && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
                {!isLoading && filtered.length === 0 && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">No entries match filters.</td></tr>}
                {filtered.map((r) => (
                  <tr key={r.id} className="border-t hover:bg-muted/40 even:bg-muted/10 transition-colors">
                    <td className="p-3 font-mono text-xs">{r.entry_no}</td>
                    <td className="p-3">{fmtDate(r.entry_date)}</td>
                    <td className="p-3">{r.farmer_name}</td>
                    <td className="p-3">{r.commodity}</td>
                    <td className="p-3">{r.grade ?? "—"}</td>
                    <td className="p-3 text-right tabular-nums">{kg(r.net_weight)}</td>
                    <td className="p-3 text-right tabular-nums">{r.storage_days}</td>
                    <td className="p-3 text-right tabular-nums font-medium">{inr(r.warehouse_charge)}</td>
                    <td className="p-3">{r.status.replace("_", " ")}</td>
                    <td className="p-3 text-xs text-muted-foreground max-w-[220px] truncate">{r.remarks ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
