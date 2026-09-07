import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Download, Printer, Trash2 } from "lucide-react";
import { inr, kg, fmtDate, fmtTime } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/sorting-history")({
  component: SortingHistoryPage,
});

type Row = {
  id: string;
  receipt_no: string | null;
  sort_date: string;
  customer_name: string;
  customer_phone: string | null;
  quantity_kg: number | null;
  start_time: string | null;
  end_time: string | null;
  rate_per_kg: number | null;
  amount: number | null;
  sacks_used_and_paid: number | null;
  notes: string | null;
  updated_at: string | null;
};

const CHUNK = 1000;

function SortingHistoryPage() {
  const qc = useQueryClient();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["sorting", "history", { from, to, q }],
    queryFn: async () => {
      let query = supabase.from("sorting").select("*", { count: "exact" })
        .order("sort_date", { ascending: false }).order("created_at", { ascending: false });
      if (from) query = query.gte("sort_date", from);
      if (to) query = query.lte("sort_date", to);
      const rows: Row[] = [];
      let total = 0;
      for (let offset = 0; ; offset += CHUNK) {
        const { data, error, count } = await query.range(offset, offset + CHUNK - 1);
        if (error) throw error;
        const batch = (data ?? []) as Row[];
        rows.push(...batch);
        total = count ?? rows.length;
        if (batch.length < CHUNK || rows.length >= total) break;
      }
      const filtered = q.trim()
        ? rows.filter((r) =>
            r.customer_name.toLowerCase().includes(q.toLowerCase()) ||
            (r.receipt_no ?? "").toLowerCase().includes(q.toLowerCase()),
          )
        : rows;
      return { rows: filtered, total };
    },
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("sorting").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Sorting record deleted");
      qc.invalidateQueries({ queryKey: ["sorting"] });
    },
    onError: (e: any) => toast.error(e.message),
  });


  const totals = useMemo(() => {
    const rows = data?.rows ?? [];
    return {
      qty: rows.reduce((s, r) => s + Number(r.quantity_kg ?? 0), 0),
      amount: rows.reduce((s, r) => s + Number(r.amount ?? 0), 0),
    };
  }, [data?.rows]);

  const exportCsv = () => {
    if (!data?.rows.length) { toast.error("Nothing to export"); return; }
    const header = ["Receipt", "Date", "Customer", "Quantity (kg)", "Start", "End", "Rate", "Amount", "Sacks Used & Paid", "Notes"];
    const lines = data.rows.map((r) => [
      r.receipt_no ?? "", r.sort_date, r.customer_name, r.quantity_kg ?? "",
      r.start_time ?? "", r.end_time ?? "", r.rate_per_kg ?? "", r.amount ?? 0,
      r.sacks_used_and_paid ?? "", r.notes ?? "",
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
    const csv = [header.join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `sorting-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const printPage = () => window.print();

  const H = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
    <th className={`px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap ${right ? "text-right" : ""}`}>{children}</th>
  );

  return (
    <div className="max-w-[100rem] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Sorting &amp; Grading History</h1>
          <p className="text-sm text-muted-foreground mt-1">{data?.total ?? 0} total records</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={printPage}><Printer className="size-4 mr-1.5" />Print</Button>
          <Button variant="outline" onClick={exportCsv}><Download className="size-4 mr-1.5" />Export CSV</Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label>From</Label>
            <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); }} />
          </div>
          <div className="space-y-1.5">
            <Label>To</Label>
            <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); }} />
          </div>
          <div className="space-y-1.5">
            <Label>Search customer / receipt</Label>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or receipt..." />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-auto max-h-[70vh]">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left sticky top-0 z-30 backdrop-blur-md">

              <tr>
                <H>Receipt</H><H>Date</H><H>Customer</H><H right>Quantity</H>
                <H>Start</H><H>End</H><H right>Rate</H><H right>Amount</H>
                <H right>Sacks</H><H>&nbsp;</H>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && <tr><td colSpan={10} className="p-8 text-center text-muted-foreground">Loading...</td></tr>}
              {!isLoading && (data?.rows ?? []).length === 0 && (
                <tr><td colSpan={10} className="p-8 text-center text-muted-foreground">No sorting records match these filters.</td></tr>
              )}
              {data?.rows.map((r) => (
                <tr key={r.id} className="hover:bg-muted/40 even:bg-muted/10 transition-colors">

                  <td className="px-3 py-3 tabular-nums">{r.receipt_no ?? "—"}</td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <div>{fmtDate(r.sort_date)}</div>
                    {r.updated_at && <div className="text-[10px] text-muted-foreground">edited {timeAgo(r.updated_at)}</div>}
                  </td>
                  <td className="px-3 py-3 font-medium">
                    <div>{r.customer_name}</div>
                    {r.customer_phone && <div className="text-[11px] text-muted-foreground">{r.customer_phone}</div>}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.quantity_kg != null ? kg(r.quantity_kg) : "—"}</td>
                  <td className="px-3 py-3">{r.start_time ? fmtTime(r.start_time) : "—"}</td>
                  <td className="px-3 py-3">{r.end_time ? fmtTime(r.end_time) : "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.rate_per_kg != null ? inr(r.rate_per_kg) : "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold">{inr(r.amount ?? 0)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.sacks_used_and_paid ?? "—"}</td>
                  <td className="px-3 py-3 text-right">
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="icon" className="text-destructive"><Trash2 className="size-4" /></Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Delete sorting record?</AlertDialogTitle>
                          <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction onClick={() => del.mutate(r.id)}>Delete</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </td>
                </tr>
              ))}
              {data?.rows.length ? (
                <tr className="bg-muted/30 font-semibold">
                  <td className="px-3 py-3" colSpan={3}>Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{kg(totals.qty)}</td>
                  <td colSpan={3}></td>
                  <td className="px-3 py-3 text-right tabular-nums text-brand">{inr(totals.amount)}</td>
                  <td colSpan={2}></td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
