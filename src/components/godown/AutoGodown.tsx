import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { db } from "@/lib/db";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { inr, kg, fmtDate, todayIso } from "@/lib/format";
import { openWhatsApp, godownReminderMessage } from "@/lib/whatsapp";
import { useActionAnimation, LoadingRow } from "@/components/ui/action-animation";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  fetchWarehouseLots, lotCharge, lotStorageDays, holdDaysLeft, lotStatusLabel,
  lotStatusTone, lotRemaining, dispatchFromLot,
  type WarehouseLot,
} from "@/lib/godown";
import { DISPATCH_TYPE_LABELS, StatusBadge, computeCollectionStatus } from "@/lib/order-status";
import {
  BellRing, CheckCircle2, Clock, IndianRupee, MessageCircle, PackageCheck, XCircle, Timer, Eye, Truck,
} from "lucide-react";
export function AutoGodown() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [approveLot, setApproveLot] = useState<WarehouseLot | null>(null);
  const [approveDate, setApproveDate] = useState("");
  const [releaseLot, setReleaseLot] = useState<WarehouseLot | null>(null);
  const [releaseDate, setReleaseDate] = useState("");
  const [releaseRemarks, setReleaseRemarks] = useState("");
  const [releaseQty, setReleaseQty] = useState("");
  const [releaseType, setReleaseType] = useState("collected_by_farmer");
  const [detailsLot, setDetailsLot] = useState<WarehouseLot | null>(null);
  const { play, animation } = useActionAnimation();
  useRealtimeInvalidate(
    ["purchases", "warehouse_lots", "warehouse_lot_dispatches"],
    [["warehouse_lots"], ["purchases"], ["warehouse-stock"], ["dashboard"]],
    { pollMs: 1_500 },
  );
  const { data: lots = [], isLoading, error } = useQuery({
    queryKey: ["warehouse_lots"],
    queryFn: fetchWarehouseLots,
    retry: false,
  });
  const groups = useMemo(() => ({
    hold: lots.filter((l) => l.status === "hold"),
    waiting: lots.filter((l) => l.status === "waiting_approval"),
    stored: lots.filter((l) => l.status === "approved"),
    released: lots.filter((l) => l.status === "released"),
  }), [lots]);
  const liveCharges = useMemo(
    () => groups.stored.reduce((s, l) => s + lotCharge(l), 0),
    [groups.stored],
  );
  const storedWeight = useMemo(
    () => groups.stored.reduce((s, l) => s + lotRemaining(l), 0),
    [groups.stored],
  );
  const collectedWeight = useMemo(
    () => groups.stored.reduce((s, l) => s + Number(l.total_weight ?? 0), 0),
    [groups.stored],
  );
  const releasedWeight = useMemo(
    () => groups.released.reduce((s, l) => s + Number(l.dispatched_weight ?? l.total_weight ?? 0), 0),
    [groups.released],
  );
  const { data: releaseSources = new Map<string, string>() } = useQuery({
    queryKey: ["warehouse-release-sources", groups.released.map((l) => l.id).join(",")],
    enabled: groups.released.length > 0,
    queryFn: async () => {
      const lotIds = groups.released.map((l) => l.id);
      const purchaseIds = Array.from(new Set(groups.released.flatMap((l) => l.purchase_ids ?? []).filter(Boolean)));
      const map = new Map<string, string>();
      const [warehouseDispatches, collectionDispatches] = await Promise.all([
        db.from("warehouse_lot_dispatches" as any).select("lot_id").in("lot_id", lotIds),
        purchaseIds.length
          ? db.from("purchase_dispatches" as any).select("purchase_id").in("purchase_id", purchaseIds)
          : Promise.resolve({ data: [], error: null } as any),
      ]);
      const warehouseLotIds = new Set<string>();
      if (!warehouseDispatches.error) {
        for (const row of (warehouseDispatches.data ?? []) as any[]) {
          if (row.lot_id) warehouseLotIds.add(row.lot_id);
        }
      }
      const collectionPurchaseIds = new Set<string>();
      if (!collectionDispatches.error) {
        for (const row of (collectionDispatches.data ?? []) as any[]) {
          if (row.purchase_id) collectionPurchaseIds.add(row.purchase_id);
        }
      }
      for (const lot of groups.released) {
        const fromWarehouse = warehouseLotIds.has(lot.id);
        const fromCollectionDispatch = (lot.purchase_ids ?? []).some((id) => collectionPurchaseIds.has(id));
        if (fromWarehouse && fromCollectionDispatch) {
          map.set(lot.id, "Warehouse + Collection & Dispatch");
        } else if (fromWarehouse) {
          map.set(lot.id, "Warehouse");
        } else if (fromCollectionDispatch) {
          map.set(lot.id, "Collection & Dispatch");
        } else {
          map.set(lot.id, "—");
        }
      }
      return map;
    },
  });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["warehouse_lots"] });
    qc.invalidateQueries({ queryKey: ["purchases"] });
    qc.invalidateQueries({ queryKey: ["receivables"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["warehouse-stock"] });
    qc.invalidateQueries({ queryKey: ["farmers"] });
    qc.invalidateQueries({ queryKey: ["payments"] });
  };
  const approve = useMutation({
    mutationFn: async () => {
      if (!approveLot) return;
      if (!approveDate) throw new Error("Select the approval date");
      const now = new Date();
      const { error } = await db.from("warehouse_lots").update({
        status: "approved",
        approval_date: approveDate,
        approval_time: now.toTimeString().slice(0, 8),
        approved_by: user?.id ?? null,
        approved_by_name: user?.email ?? null,
      }).eq("id", approveLot.id);
      if (error) throw error;
    },
    onSuccess: () => {
      play("warehouse", "Approved — charges start now");
      toast.success("Warehouse entry approved — charges start now");
      setApproveLot(null);
      invalidate();
    },
    onError: (e: any) => toast.error(e.message),
  });
  const reject = useMutation({
    mutationFn: async (lot: WarehouseLot) => {
      const { error } = await db.from("warehouse_lots")
        .update({ status: "rejected", rejected_at: new Date().toISOString() })
        .eq("id", lot.id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Godown entry rejected"); invalidate(); },
    onError: (e: any) => toast.error(e.message),
  });
  const release = useMutation({
    mutationFn: async () => {
      if (!releaseLot) return null;
      const max = lotRemaining(releaseLot);
      const qty = Number(releaseQty) || 0;
      if (qty <= 0) throw new Error("Enter the quantity being dispatched");
      if (!releaseDate) throw new Error("Select the dispatch date");
      if (qty > max + 0.001) throw new Error(`Only ${max.toFixed(2)} kg remain in the godown`);
      return dispatchFromLot({
        lotId: releaseLot.id,
        weight: qty,
        date: releaseDate,
        by: user?.email ?? "system",
        dispatchType: releaseType,
        remarks: releaseRemarks || null,
      });
    },
    onSuccess: (res) => {
      const remaining = Number(res?.remaining ?? 0);
      play("dispatch", remaining > 0 ? `Dispatched — ${remaining.toFixed(2)} kg still in godown` : "Stock fully released");
      toast.success(remaining > 0
        ? `Dispatched. ${remaining.toFixed(2)} kg remain in the godown.`
        : "Stock released and removed from the warehouse");
      setReleaseLot(null); setReleaseRemarks(""); setReleaseQty("");
      invalidate();
    },
    onError: (e: any) => toast.error(e.message),
  });
  const sendReminder = async (lot: WarehouseLot) => {
    const { data } = await db.from("farmers")
      .select("mobile,whatsapp")
      .eq("id", lot.farmer_id)
      .maybeSingle();
    const phone = ((data as any)?.whatsapp || (data as any)?.mobile || "").trim();
    if (!phone) { toast.error(`No WhatsApp/mobile number saved for ${lot.farmer_name}. Add it on the Farmers page.`); return; }
    const ok = openWhatsApp(phone, godownReminderMessage({
      farmer_name: lot.farmer_name,
      commodity: lot.commodity,
      net_weight: Number(lot.total_weight).toFixed(2),
      approval_date: lot.approval_date ? fmtDate(lot.approval_date) : null,
      storage_days: lotStorageDays(lot),
      rate_per_kg_per_day: Number(lot.rate_per_kg_per_day ?? 0.1).toFixed(2),
      charge: lotCharge(lot).toFixed(2),
      released: lot.status === "released",
      release_date: lot.release_date ? fmtDate(lot.release_date) : null,
    }));
    if (!ok) toast.error("Could not open WhatsApp");
  };
  if (error) {
    return (
      <Card className="border-amber-500/40">
        <CardContent className="p-5 text-sm text-muted-foreground">
          Automatic godown tables are not installed yet. Run{" "}
          <code className="font-mono text-xs">supabase/manual/20260804_warehouse_automation.sql</code> in your
          Supabase SQL editor to enable automatic warehousing.
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {animation}
      {groups.waiting.length > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <BellRing className="size-4 text-amber-600" />
          <span className="font-medium">
            {groups.waiting.length} warehouse {groups.waiting.length === 1 ? "entry is" : "entries are"} waiting for approval.
          </span>
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <MiniCard icon={Timer} label="In Hold Period" value={String(groups.hold.length)} tone="text-muted-foreground" />
        <MiniCard icon={Clock} label="Waiting Approval" value={String(groups.waiting.length)} tone="text-amber-600" />
        <MiniCard icon={PackageCheck} label="In Godown" value={kg(storedWeight)} tone="text-emerald-600" />
        <MiniCard icon={PackageCheck} label="Total Collected" value={kg(collectedWeight)} tone="text-emerald-600" />
        <MiniCard icon={IndianRupee} label="Live Charges" value={inr(liveCharges)} tone="text-sky-600" />
      </div>
      <Tabs defaultValue="waiting">
        <TabsList>
          <TabsTrigger value="waiting">Waiting Approval ({groups.waiting.length})</TabsTrigger>
          <TabsTrigger value="stored">In Godown ({groups.stored.length})</TabsTrigger>
          <TabsTrigger value="hold">Hold Period ({groups.hold.length})</TabsTrigger>
          <TabsTrigger value="released">Released ({groups.released.length}) · {kg(releasedWeight)}</TabsTrigger>
        </TabsList>
        <TabsContent value="waiting" className="mt-4">
          <LotTable
            rows={groups.waiting} isLoading={isLoading} empty="No entries are waiting for approval."
            columns={["Farmer", "Collection Period", "Weight", "Created On", "Status", ""]}
            render={(l) => (
              <>
                <td className="p-3 font-medium">{l.farmer_name}</td>
                <td className="p-3 text-xs">{fmtDate(l.first_collection_date)} – {fmtDate(l.last_collection_date)}</td>
                <td className="p-3 text-right tabular-nums">{kg(l.total_weight)}</td>
                <td className="p-3">{l.warehouse_created_date ? fmtDate(l.warehouse_created_date) : "—"}</td>
                <td className="p-3"><StatusPill lot={l} /></td>
                <td className="p-3 text-right whitespace-nowrap">
                  <Button size="sm" variant="ghost" className="mr-1" onClick={() => setDetailsLot(l)} title="View collection details">
                    <Eye className="size-4" />
                  </Button>
                  <Button size="sm" onClick={() => { setApproveLot(l); setApproveDate(""); }}>
                    <CheckCircle2 className="size-4 mr-1" /> Approve
                  </Button>
                  <Button size="sm" variant="ghost" className="text-destructive ml-1" onClick={() => reject.mutate(l)}>
                    <XCircle className="size-4" />
                  </Button>
                </td>
              </>
            )}
          />
        </TabsContent>
        <TabsContent value="stored" className="mt-4">
          <LotTable
            rows={groups.stored} isLoading={isLoading} empty="No stock currently in the godown."
            columns={["Farmer", "Approved On", "Remaining (kg)", "Dispatched", "Storage Days", "Live Charge", ""]}
            render={(l) => (
              <>
                <td className="p-3 font-medium">{l.farmer_name}</td>
                <td className="p-3">{l.approval_date ? fmtDate(l.approval_date) : "—"}</td>
                <td className="p-3 text-right tabular-nums font-semibold">{kg(lotRemaining(l))}</td>
                <td className="p-3 text-right tabular-nums text-muted-foreground">{kg(l.dispatched_weight ?? 0)}</td>
                <td className="p-3 text-right tabular-nums">{lotStorageDays(l)}</td>
                <td className="p-3 text-right tabular-nums font-semibold text-sky-600">{inr(lotCharge(l))}</td>
                <td className="p-3 text-right whitespace-nowrap">
                  <Button size="sm" variant="ghost" onClick={() => setDetailsLot(l)} title="View collection details">
                    <Eye className="size-4" />
                  </Button>
                  <Button size="sm" variant="outline" className="ml-1" onClick={() => sendReminder(l)}>
                    <MessageCircle className="size-4" />
                  </Button>
                  <Button size="sm" className="ml-1" onClick={() => {
                    setReleaseLot(l); setReleaseDate(""); setReleaseQty(String(lotRemaining(l)));
                    setReleaseType("collected_by_farmer");
                  }}>
                    <Truck className="size-4 mr-1" /> Dispatch
                  </Button>
                </td>
              </>
            )}
          />
        </TabsContent>
        <TabsContent value="hold" className="mt-4">
          <LotTable
            rows={groups.hold} isLoading={isLoading} empty="No stock in the hold period."
            columns={["Farmer", "Collection Period", "Weight", "Hold Ends", "Days Left", ""]}
            render={(l) => (
              <>
                <td className="p-3 font-medium">{l.farmer_name}</td>
                <td className="p-3 text-xs">{fmtDate(l.first_collection_date)} – {fmtDate(l.last_collection_date)}</td>
                <td className="p-3 text-right tabular-nums">{kg(l.total_weight)}</td>
                <td className="p-3">{fmtDate(l.hold_until)}</td>
                <td className="p-3 text-right tabular-nums">{holdDaysLeft(l)}</td>
                <td className="p-3 text-right whitespace-nowrap">
                  <Button size="sm" variant="ghost" onClick={() => setDetailsLot(l)} title="View collection details">
                    <Eye className="size-4" />
                  </Button>
                </td>
              </>
            )}
          />
        </TabsContent>
        <TabsContent value="released" className="mt-4">
          <LotTable
            rows={groups.released} isLoading={isLoading} empty="Nothing released yet."
            columns={["Farmer", "Approved On", "Released On", "Released (kg)", "Released From", "Days", "Final Charge", ""]}
            render={(l) => (
              <>
                <td className="p-3 font-medium">{l.farmer_name}</td>
                <td className="p-3">{l.approval_date ? fmtDate(l.approval_date) : "—"}</td>
                <td className="p-3">{l.release_date ? fmtDate(l.release_date) : "—"}</td>
                <td className="p-3 text-right tabular-nums font-semibold">{kg(l.dispatched_weight ?? l.total_weight)}</td>
                <td className="p-3">{releaseSources.get(l.id) ?? "—"}</td>
                <td className="p-3 text-right tabular-nums">{l.storage_days_final ?? 0}</td>
                <td className="p-3 text-right tabular-nums font-semibold">{inr(l.final_charge ?? 0)}</td>
                <td className="p-3 text-right">
                  <Button size="sm" variant="ghost" onClick={() => setDetailsLot(l)} title="View collection details">
                    <Eye className="size-4" />
                  </Button>
                </td>
              </>
            )}
          />
        </TabsContent>
      </Tabs>
      <Dialog open={!!approveLot} onOpenChange={(o) => !o && setApproveLot(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Approve Godown Entry</DialogTitle></DialogHeader>
          {approveLot && (
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                {approveLot.farmer_name} · {kg(approveLot.total_weight)} · collected{" "}
                {fmtDate(approveLot.first_collection_date)} – {fmtDate(approveLot.last_collection_date)}
              </p>
              <div className="space-y-1">
                <Label className="text-xs">Approval Date (storage charges start from this date)</Label>
                <Input type="date" value={approveDate} onChange={(e) => setApproveDate(e.target.value)} />
              </div>
              <p className="text-xs text-muted-foreground">
                Charged at ₹{Number(approveLot.rate_per_kg_per_day ?? 0.1).toFixed(2)} per kg per day.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setApproveLot(null)}>Cancel</Button>
            <Button onClick={() => approve.mutate()} disabled={approve.isPending}>Approve</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!releaseLot} onOpenChange={(o) => !o && setReleaseLot(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Dispatch from Godown</DialogTitle></DialogHeader>
          {releaseLot && (() => {
            const max = lotRemaining(releaseLot);
            const qty = Math.min(Number(releaseQty) || 0, max);
            const days = lotStorageDays({ ...releaseLot, status: "approved" }, releaseDate);
            const charge = qty * Number(releaseLot.rate_per_kg_per_day ?? 0.1) * days;
            return (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  {releaseLot.farmer_name} · {kg(max)} available in the godown
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Quantity to dispatch (kg)</Label>
                    <Input type="number" step="0.01" min="0" max={max}
                      value={releaseQty} onChange={(e) => setReleaseQty(e.target.value)} />
                    <button type="button" className="text-[11px] text-primary underline"
                      onClick={() => setReleaseQty(String(max))}>Dispatch everything ({kg(max)})</button>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Dispatch Date</Label>
                    <Input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Dispatch Type</Label>
                  <Select value={releaseType} onValueChange={setReleaseType}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(DISPATCH_TYPE_LABELS).map(([v, l]) => (
                        <SelectItem key={v} value={v}>{l}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Remarks</Label>
                  <Textarea value={releaseRemarks} onChange={(e) => setReleaseRemarks(e.target.value)} rows={2} />
                </div>
                <p className="text-xs text-muted-foreground">
                  Storage charge for this dispatch: {inr(charge)} ({days} day(s) × {kg(qty)}).
                  Remaining after dispatch: <span className="font-medium text-foreground">{kg(Math.max(0, max - qty))}</span> — future
                  charges are calculated only on the remaining stock.
                </p>
              </div>
            );
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReleaseLot(null)}>Cancel</Button>
            <Button onClick={() => release.mutate()} disabled={release.isPending}>Dispatch</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <LotDetailsDialog lot={detailsLot} onClose={() => setDetailsLot(null)} />
    </div>
  );
}
function StatusPill({ lot }: { lot: WarehouseLot }) {
  return (
    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${lotStatusTone[lot.status]}`}>
      {lotStatusLabel[lot.status]}
    </span>
  );
}
function MiniCard({ icon: Icon, label, value, tone }: { icon: any; label: string; value: string; tone?: string }) {
  return (
    <Card>
      <CardContent className="p-4 flex items-start justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
          <div className={`text-lg font-semibold tabular-nums mt-1 ${tone ?? ""}`}>{value}</div>
        </div>
        <div className="size-8 rounded-lg bg-muted grid place-items-center text-muted-foreground"><Icon className="size-4" /></div>
      </CardContent>
    </Card>
  );
}
function LotTable({
  rows, columns, render, isLoading, empty,
}: {
  rows: WarehouseLot[];
  columns: string[];
  render: (l: WarehouseLot) => React.ReactNode;
  isLoading: boolean;
  empty: string;
}) {
  return (
    <Card>
      <CardHeader className="py-3"><CardTitle className="text-sm text-muted-foreground">Godown records are created automatically from processed collections.</CardTitle></CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
              <tr>{columns.map((c, i) => (
                <th key={i} className={`p-3 ${i > 1 ? "text-right" : "text-left"}`}>{c}</th>
              ))}</tr>
            </thead>
            <tbody>
              {isLoading && <LoadingRow colSpan={columns.length} />}
              {!isLoading && rows.length === 0 && (
                <tr><td colSpan={columns.length} className="p-6 text-center text-muted-foreground">{empty}</td></tr>
              )}
              {rows.map((l) => (
                <tr key={l.id} className="border-t hover:bg-muted/40 transition-colors">{render(l)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
function LotDetailsDialog({ lot, onClose }: { lot: WarehouseLot | null; onClose: () => void }) {
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["warehouse_lot_collections", lot?.id, lot?.purchase_ids],
    enabled: !!lot?.id,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    queryFn: async () => {
      const purchaseIds = Array.from(new Set((lot?.purchase_ids ?? []).filter(Boolean)));
      if (!purchaseIds.length) return [];
      // Fast path: one focused query against the purchase IDs already stored on the lot.
      // The previous helper could perform extra work per collection; the modal only needs
      // these fields, so keep the request small and single-round-trip.
      const { data, error } = await db
        .from("purchases")
        .select(
          "id,order_no,receipt_no,purchase_date,raw_qty_kg,dry_qty_kg,dispatched_qty_kg,dispatch_status,collection_status,drying_date,polishing_date",
        )
        .in("id", purchaseIds);
      if (error) throw error;
      const byId = new Map((data ?? []).map((row: any) => [row.id, row]));
      return purchaseIds.map((id) => byId.get(id)).filter(Boolean) as any[];
    },
  });
  return (
    <Dialog open={!!lot} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>Godown Entry Details</DialogTitle></DialogHeader>
        {lot && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <Detail label="Farmer" value={lot.farmer_name} />
              <Detail label="Collection Period" value={`${fmtDate(lot.first_collection_date)} – ${fmtDate(lot.last_collection_date)}`} />
              <Detail label="Total Collected" value={kg(lot.total_weight)} />
              <Detail label="Remaining in Godown" value={kg(lotRemaining(lot))} />
              <Detail label="Dispatched" value={kg(lot.dispatched_weight ?? 0)} />
              <Detail label="Approved On" value={lot.approval_date ? fmtDate(lot.approval_date) : "—"} />
              <Detail label="Storage Days" value={String(lotStorageDays(lot))} />
              <Detail label="Charges" value={inr(lotCharge(lot))} />
            </div>
            <div className="rounded-lg border overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="p-2 text-left">Order #</th>
                    <th className="p-2 text-left">Collection Date</th>
                    <th className="p-2 text-right">Dry (kg)</th>
                    <th className="p-2 text-right">Dispatched</th>
                    <th className="p-2 text-right">Remaining</th>
                    <th className="p-2 text-left">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading && <LoadingRow colSpan={6} />}
                  {!isLoading && rows.length === 0 && (
                    <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">No collections found.</td></tr>
                  )}
                  {rows.map((r) => {
                    const dry = Number(r.dry_qty_kg ?? 0);
                    const done = Number(r.dispatched_qty_kg ?? 0);
                    return (
                      <tr key={r.id} className="border-t">
                        <td className="p-2 font-mono">{r.order_no ?? r.receipt_no ?? "—"}</td>
                        <td className="p-2">{fmtDate(r.purchase_date)}</td>
                        <td className="p-2 text-right tabular-nums">{kg(dry)}</td>
                        <td className="p-2 text-right tabular-nums">{kg(done)}</td>
                        <td className="p-2 text-right tabular-nums font-medium">{kg(Math.max(0, dry - done))}</td>
                        <td className="p-2"><StatusBadge status={computeCollectionStatus(r)} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              {rows.length} collection entr{rows.length === 1 ? "y" : "ies"} are combined into this godown entry.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-muted/30 p-2">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="font-medium mt-0.5">{value}</div>
    </div>
  );
}
