import { allRows } from "@/lib/balance-data";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { db } from "@/lib/db";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Boxes, Download, FileSpreadsheet, FileText, Printer, Plus, Undo2, Wallet, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { inr, fmtDate, todayIso } from "@/lib/format";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { SACK_RATE, exportSackExcel, exportSackPdf, type SackSummaryRow } from "@/lib/sack-export";

export const Route = createFileRoute("/_authenticated/sacks")({
  component: SackSummaryPage,
  head: () => ({
    meta: [
      { title: "Sack Summary · Routes Agro Foods and Spices" },
      { name: "description", content: "Track farmer sacks — own sacks, Routes sacks used, returns, balances and sack billing at ₹40 per sack." },
      { property: "og:title", content: "Sack Summary · Routes Agro Foods and Spices" },
      { property: "og:description", content: "Cumulative sack balances, returns and billing for every farmer." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

type Txn = {
  id: string;
  date: string;
  farmer_id: string;
  farmer: string;
  type: "Drying (Sacks Used)" | "Return" | "Payment";
  reference: string | null;
  routes: number;
  returned: number;
  amount: number | null;
  notes: string | null;
  deletable?: "return" | "payment";
};



function SackSummaryPage() {
  const qc = useQueryClient();
  const { user, canWrite } = useAuth();
  const [search, setSearch] = useState("");
  // Separate farmer dropdown filter; the existing text search remains available.
  const [farmerFilter, setFarmerFilter] = useState("all");

  const [returnOpen, setReturnOpen] = useState(false);
  const [returnForm, setReturnForm] = useState({ farmer_id: "", return_date: "", sacks: "", notes: "" });

  const [payOpen, setPayOpen] = useState(false);
  const [payForm, setPayForm] = useState({ farmer_id: "", payment_date: "", sacks: "", method: "cash", notes: "" });

  useRealtimeInvalidate(
    ["purchases", "sack_returns", "sack_payments"],
    [["sacks"]],
  );

  const { data: farmers = [] } = useQuery({
    queryKey: ["sacks", "farmers"],
    queryFn: async () => {
      const { data, error } = await db.from("farmers").select("id,name").order("name");
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; name: string }>;
    },
  });

  const { data, isLoading } = useQuery({
    queryKey: ["sacks", "ledger"],
    queryFn: async () => {
      const [pur, ret, pay] = await Promise.all([
        allRows((from, to) => db.from("purchases")
          .select("id, order_no, receipt_no, purchase_date, drying_date, farmer_id, total_sacks_used, dry_sacks_count, farm_name_snapshot, farmer:farmers(name)")
          .order("purchase_date", { ascending: false }).order("id").range(from, to)),
        allRows((from, to) => db.from("sack_returns")
          .select("id, farmer_id, return_date, sacks_returned, notes, farmer:farmers(name)")
          .order("return_date", { ascending: false }).order("id").range(from, to)),
        allRows((from, to) => db.from("sack_payments")
          .select("id, farmer_id, payment_date, sacks_paid, rate_per_sack, amount, method, notes, farmer:farmers(name)")
          .order("payment_date", { ascending: false }).order("id").range(from, to)),
      ]);
      const txns: Txn[] = [];
      // Sacks come only from the processed count captured in Drying & Polishing.
     const usedSacks = (r: any) =>
  Number(r.dry_sacks_count ?? 0);
      for (const r of pur) {
        const routes = usedSacks(r);
        const ref = r.order_no ?? r.receipt_no ?? null;
        if (routes > 0) {
          txns.push({
            id: `routes-${r.id}`, date: r.drying_date ?? r.purchase_date, farmer_id: r.farmer_id,
            farmer: r.farmer?.name ?? "—", type: "Drying (Sacks Used)", reference: ref,
            routes, returned: 0, amount: null, notes: r.farm_name_snapshot ?? null,
          });
        }
      }
      for (const r of ret) {
        txns.push({
          id: r.id, date: r.return_date, farmer_id: r.farmer_id, farmer: r.farmer?.name ?? "—",
          type: "Return", reference: null, routes: 0, returned: Number(r.sacks_returned ?? 0),
          amount: null, notes: r.notes ?? null, deletable: "return",
        });
      }
      for (const r of pay) {
        txns.push({
          id: r.id, date: r.payment_date, farmer_id: r.farmer_id, farmer: r.farmer?.name ?? "—",
          type: "Payment", reference: r.method ?? null, routes: 0, returned: 0,
          amount: Number(r.amount ?? 0), notes: r.notes ?? null, deletable: "payment",
        });
      }
      txns.sort((a, b) => b.date.localeCompare(a.date));

      const map = new Map<string, SackSummaryRow>();
      const ensure = (farmer_id: string, farmer_name: string) => {
        let row = map.get(farmer_id);
        if (!row) {
          row = {
            farmer_id, farmer_name, total_sacks: 0, own_sacks: 0, routes_sacks_used: 0, sack_cost: 0,
            returned: 0, balance: 0, paid_sacks: 0, amount_due: 0,
          };
          map.set(farmer_id, row);
        }
        return row as SackSummaryRow;
      };
      for (const r of pur) {
        const row = ensure(r.farmer_id, r.farmer?.name ?? "—");
        row.routes_sacks_used += usedSacks(r);
      }
      for (const r of ret) {
        ensure(r.farmer_id, r.farmer?.name ?? "—").returned += Number(r.sacks_returned ?? 0);
      }
      const paidMoney = new Map<string, number>();
      for (const r of pay) {
        paidMoney.set(r.farmer_id, (paidMoney.get(r.farmer_id) ?? 0) + Number(r.amount ?? Number(r.sacks_paid ?? 0) * SACK_RATE));
        const row = ensure(r.farmer_id, r.farmer?.name ?? "—");
        row.paid_sacks += Number(r.sacks_paid ?? 0);
      }
      const summary = [...map.values()].map((r) => {
        r.total_sacks = r.routes_sacks_used;
        r.own_sacks = 0;
        r.sack_cost = r.routes_sacks_used * SACK_RATE;
        // Sacks the farmer must still return: physically returned sacks AND
        // sacks already billed/paid for both settle the obligation, so a fully
        // billed farmer shows 0 to return.
        r.balance = Math.max(0, r.routes_sacks_used - r.returned - r.paid_sacks);
        const net = Math.round((Math.max(0, r.routes_sacks_used - r.returned) * SACK_RATE - (paidMoney.get(r.farmer_id) ?? 0)) * 100) / 100;
        const billedEquivalents = Math.floor((paidMoney.get(r.farmer_id) ?? 0) / SACK_RATE);
        r.paid_sacks = billedEquivalents;
        r.balance = Math.max(0,r.routes_sacks_used-r.returned-billedEquivalents);
        r.amount_due = Math.max(0, net);
        // Returned after billing → that money is owed back to the farmer and is
        // deducted from what he owes the company on the Payments page.
        r.refund_due = Math.max(0, -net);
        return r;
      }).sort((a, b) => a.farmer_name.localeCompare(b.farmer_name));

      return { summary, txns };
    },
  });

  const summary = data?.summary ?? [];
  const txns = data?.txns ?? [];

  const filteredSummary = useMemo(() => {
    const s = search.trim().toLowerCase();
    return summary.filter((r) => {
      const matchesSelectedFarmer = farmerFilter === "all" || r.farmer_id === farmerFilter;
      const matchesTextSearch = !s || r.farmer_name.toLowerCase().includes(s);
      return matchesSelectedFarmer && matchesTextSearch;
    });
  }, [summary, search, farmerFilter]);

  const filteredTxns = useMemo(() => {
    const s = search.trim().toLowerCase();
    return txns.filter((t) => {
      const matchesSelectedFarmer = farmerFilter === "all" || t.farmer_id === farmerFilter;
      const matchesTextSearch = !s || t.farmer.toLowerCase().includes(s);
      return matchesSelectedFarmer && matchesTextSearch;
    });
  }, [txns, search, farmerFilter]);

  const totals = useMemo(() => ({
    total: filteredSummary.reduce((s, r) => s + r.total_sacks, 0),
    cost: filteredSummary.reduce((s, r) => s + r.sack_cost, 0),
    used: filteredSummary.reduce((s, r) => s + r.routes_sacks_used, 0),
    returned: filteredSummary.reduce((s, r) => s + r.returned, 0),
    balance: filteredSummary.reduce((s, r) => s + r.balance, 0),
    paid: filteredSummary.reduce((s, r) => s + r.paid_sacks, 0),
    due: filteredSummary.reduce((s, r) => s + r.amount_due, 0),
    refund: filteredSummary.reduce((s, r) => s + (r.refund_due ?? 0), 0),
  }), [filteredSummary]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["sacks"] });

  const saveReturn = useMutation({
    mutationFn: async () => {
      const sacks = Number(returnForm.sacks || 0);
      if (!returnForm.farmer_id) throw new Error("Select a farmer");
      if (!Number.isSafeInteger(sacks) || sacks <= 0) throw new Error("Enter the number of sacks returned");
      const row = summary.find((r) => r.farmer_id === returnForm.farmer_id);
      // A farmer may return sacks he has already paid for; only the physically
      // outstanding count limits the return.
      const outstanding = row ? row.routes_sacks_used - row.returned : 0;
      if (sacks > outstanding) throw new Error(`This farmer only holds ${Math.max(0, outstanding)} Routes sack(s)`);
      if (!returnForm.return_date) throw new Error("Select the return date");
      const { error } = await db.from("sack_returns").insert({
        farmer_id: returnForm.farmer_id,
        return_date: returnForm.return_date,
        sacks_returned: sacks,
        notes: returnForm.notes || null,
        created_by: user?.id ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Sack return recorded");
      refresh();
      setReturnOpen(false);
      setReturnForm({ farmer_id: "", return_date: "", sacks: "", notes: "" });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const savePayment = useMutation({
    mutationFn: async () => {
      const sacks = Number(payForm.sacks || 0);
      if (!payForm.farmer_id) throw new Error("Select a farmer");
      if (!Number.isSafeInteger(sacks) || sacks <= 0) throw new Error("Enter the number of Routes sacks being billed");
      const due = summary.find(r => r.farmer_id === payForm.farmer_id)?.amount_due ?? 0;
      if (sacks * SACK_RATE > due) throw new Error("Payment exceeds the outstanding sack charge");
      if (!payForm.payment_date) throw new Error("Select the payment date");
      const { error } = await db.from("sack_payments").insert({
        farmer_id: payForm.farmer_id,
        payment_date: payForm.payment_date,
        sacks_paid: sacks,
        rate_per_sack: SACK_RATE,
        amount: sacks * SACK_RATE,
        method: payForm.method || null,
        notes: payForm.notes || null,
        created_by: user?.id ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Sack payment recorded");
      refresh();
      setPayOpen(false);
      setPayForm({ farmer_id: "", payment_date: "", sacks: "", method: "cash", notes: "" });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const removeTxn = useMutation({
    mutationFn: async (t: Txn) => {
      const table = t.deletable === "return" ? "sack_returns" : "sack_payments";
      const { error } = await db.from(table).delete().eq("id", t.id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Entry removed"); refresh(); },
    onError: (e: any) => toast.error(e.message),
  });

  const runExport = (fmt: "xlsx" | "pdf") => {
    if (!filteredSummary.length) { toast.error("Nothing to export"); return; }
    try {
      if (fmt === "xlsx") exportSackExcel(filteredSummary);
      else exportSackPdf(filteredSummary);
      toast.success("Export ready");
    } catch (e: any) {
      toast.error(e?.message ?? "Export failed");
    }
  };

  const payingRow = summary.find((r) => r.farmer_id === payForm.farmer_id);
  const returningRow = summary.find((r) => r.farmer_id === returnForm.farmer_id);

  const H = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
    <th className={`px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap ${right ? "text-right" : ""}`}>{children}</th>
  );

  return (
    <div className="max-w-[110rem] mx-auto space-y-6">
      <div className="relative overflow-hidden rounded-3xl border border-border/60 bg-gradient-to-br from-background via-background to-muted/40 p-8 shadow-sm">
        <div className="absolute -top-24 -right-24 size-64 rounded-full bg-brand/10 blur-3xl" aria-hidden />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-brand/10 text-brand px-3 py-1 text-xs font-medium">
              <Boxes className="size-3.5" /> Sacks
            </div>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight">Sack Summary</h1>
            <p className="mt-1.5 text-sm text-muted-foreground max-w-xl">
              Sack counts flow in automatically from Drying &amp; Polishing (Total Number of Sacks Used)
              and are billed at {inr(SACK_RATE)} per sack.
            </p>
          </div>
          {canWrite && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="rounded-2xl" onClick={() => setReturnOpen(true)}>
                <Undo2 className="size-4 mr-1.5" />Record Sack Return
              </Button>
              <Button className="rounded-2xl" onClick={() => setPayOpen(true)}>
                <Wallet className="size-4 mr-1.5" />Record Sack Payment
              </Button>
            </div>
          )}
        </div>
      </div>

      <Card className="rounded-3xl">
        <CardContent className="p-4 flex flex-wrap items-end gap-3">
          <div className="space-y-1.5 flex-1 min-w-[220px]">
            <Label>Search farmer</Label>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Farmer name…" />
          </div>
          <div className="space-y-1.5 flex-1 min-w-[220px]">
            <Label>Farmer filter</Label>
            <Select value={farmerFilter} onValueChange={setFarmerFilter}>
              <SelectTrigger>
                <SelectValue placeholder="Select farmer" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All farmers</SelectItem>
                {farmers.map((f) => (
                  <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => runExport("xlsx")}><FileSpreadsheet className="size-4 mr-1.5" />Excel</Button>
            <Button variant="outline" onClick={() => runExport("pdf")}><FileText className="size-4 mr-1.5" />PDF</Button>
            <Button variant="outline" onClick={() => window.print()}><Printer className="size-4 mr-1.5" />Print</Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Total Sacks Used" value={String(totals.used)} />
        <Stat label="Total Sack Cost" value={inr(totals.cost)} />
        <Stat label="Sacks Returned" value={String(totals.returned)} />
        <Stat label="Amount Due" value={inr(totals.due)} />
      </div>

      <Card className="rounded-3xl overflow-hidden">
        <CardHeader className="border-b border-border/60 bg-muted/20">
          <CardTitle className="text-base">Cumulative Sack Position</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 text-left">
              <tr>
                <H>Farmer</H><H right>Total Sacks Used</H><H right>Rate / Sack</H><H right>Total Sack Cost</H>
                <H right>Returned</H><H right>To Return</H><H right>Billed</H><H right>Amount Due</H><H right>Refund Due</H>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">Loading…</td></tr>}
              {!isLoading && filteredSummary.length === 0 && (
                <tr><td colSpan={9} className="p-10 text-center text-muted-foreground">
                  No sack activity yet. Sacks flow in automatically from Drying &amp; Polishing.
                </td></tr>
              )}
              {filteredSummary.map((r) => (
                <tr key={r.farmer_id} className="hover:bg-muted/30">
                  <td className="px-3 py-3 font-medium">{r.farmer_name}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.routes_sacks_used}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{inr(SACK_RATE)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{inr(r.sack_cost)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.returned}</td>
                  <td className={`px-3 py-3 text-right tabular-nums font-semibold ${r.balance > 0 ? "text-brand" : ""}`}>{r.balance}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{r.paid_sacks}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold">{inr(r.amount_due)}</td>
                  <td className={`px-3 py-3 text-right tabular-nums ${(r.refund_due ?? 0) > 0 ? "text-emerald-600 font-semibold" : "text-muted-foreground"}`}>{inr(r.refund_due ?? 0)}</td>
                </tr>
              ))}
              {filteredSummary.length > 0 && (
                <tr className="bg-muted/30 font-semibold">
                  <td className="px-3 py-3">Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.used}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{inr(SACK_RATE)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{inr(totals.cost)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.returned}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.balance}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.paid}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-brand">{inr(totals.due)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600">{inr(totals.refund)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card className="rounded-3xl overflow-hidden">
        <CardHeader className="border-b border-border/60 bg-muted/20">
          <CardTitle className="text-base">Sack Transaction History</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 text-left">
              <tr>
                <H>Date</H><H>Farmer</H><H>Type</H><H>Reference</H>
                <H right>Sacks Used</H><H right>Returned</H><H right>Amount</H><H>Notes</H><H>&nbsp;</H>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {!isLoading && filteredTxns.length === 0 && (
                <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">No sack movements recorded yet.</td></tr>
              )}
              {filteredTxns.slice(0, 300).map((t) => (
                <tr key={`${t.type}-${t.id}`} className="hover:bg-muted/30">
                  <td className="px-3 py-3 whitespace-nowrap">{fmtDate(t.date)}</td>
                  <td className="px-3 py-3 font-medium">{t.farmer}</td>
                  <td className="px-3 py-3 text-xs">{t.type}</td>
                  <td className="px-3 py-3 font-mono text-xs">{t.reference ?? "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{t.routes || "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{t.returned || "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{t.amount != null ? inr(t.amount) : "—"}</td>
                  <td className="px-3 py-3 text-xs text-muted-foreground max-w-[16rem] truncate">{t.notes ?? "—"}</td>
                  <td className="px-3 py-3 text-right">
                    {canWrite && t.deletable && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="ghost" size="icon" className="text-destructive"><Trash2 className="size-4" /></Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Remove this entry?</AlertDialogTitle>
                            <AlertDialogDescription>Balances are recalculated immediately.</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => removeTxn.mutate(t)}>Remove</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Sack Return */}
      <Dialog open={returnOpen} onOpenChange={setReturnOpen}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle>Record Sack Return</DialogTitle>
            <DialogDescription>Returned Routes sacks reduce the farmer's balance.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Farmer</Label>
              <Select value={returnForm.farmer_id} onValueChange={(v) => setReturnForm((s) => ({ ...s, farmer_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Select farmer" /></SelectTrigger>
                <SelectContent>
                  {farmers.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {returningRow && <p className="text-xs text-muted-foreground">Current balance: {returningRow.balance} sack(s)</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Return Date</Label>
              <Input type="date" value={returnForm.return_date} onChange={(e) => setReturnForm((s) => ({ ...s, return_date: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Sacks Returned</Label>
              <Input type="number" min="1" value={returnForm.sacks} onChange={(e) => setReturnForm((s) => ({ ...s, sacks: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Textarea rows={2} value={returnForm.notes} onChange={(e) => setReturnForm((s) => ({ ...s, notes: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReturnOpen(false)}>Cancel</Button>
            <Button onClick={() => saveReturn.mutate()} disabled={saveReturn.isPending}>
              <Plus className="size-4 mr-1.5" />{saveReturn.isPending ? "Saving…" : "Save Return"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sack Payment */}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle>Record Sack Payment</DialogTitle>
            <DialogDescription>Billing is fixed at {inr(SACK_RATE)} per Routes sack — the amount is calculated automatically.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Farmer</Label>
              <Select value={payForm.farmer_id} onValueChange={(v) => setPayForm((s) => ({ ...s, farmer_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Select farmer" /></SelectTrigger>
                <SelectContent>
                  {farmers.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {payingRow && (
                <p className="text-xs text-muted-foreground">
                  Balance {payingRow.balance} · Already billed {payingRow.paid_sacks} · Due {inr(payingRow.amount_due)}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Payment Date</Label>
              <Input type="date" value={payForm.payment_date} onChange={(e) => setPayForm((s) => ({ ...s, payment_date: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Routes Sacks Billed</Label>
              <Input type="number" min="1" value={payForm.sacks} onChange={(e) => setPayForm((s) => ({ ...s, sacks: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Amount</Label>
              <Input readOnly className="bg-muted/40 tabular-nums" value={inr(Number(payForm.sacks || 0) * SACK_RATE)} />
            </div>
            <div className="space-y-1.5">
              <Label>Method</Label>
              <Select value={payForm.method} onValueChange={(v) => setPayForm((s) => ({ ...s, method: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="bank">Bank Transfer</SelectItem>
                  <SelectItem value="adjustment">Adjustment</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Textarea rows={2} value={payForm.notes} onChange={(e) => setPayForm((s) => ({ ...s, notes: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPayOpen(false)}>Cancel</Button>
            <Button onClick={() => savePayment.mutate()} disabled={savePayment.isPending}>
              <Download className="size-4 mr-1.5" />{savePayment.isPending ? "Saving…" : "Save Payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground font-semibold">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}
