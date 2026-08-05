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
import { inr, kg, fmtDate } from "@/lib/format";
import { openWhatsApp, godownReminderMessage } from "@/lib/whatsapp";
import { useActionAnimation, LoadingRow } from "@/components/ui/action-animation";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import {
  fetchWarehouseLots, lotCharge, lotStorageDays, holdDaysLeft, lotStatusLabel,
  lotStatusTone, todayIso, type WarehouseLot,
} from "@/lib/godown";
import {
  BellRing, CheckCircle2, Clock, IndianRupee, MessageCircle, PackageCheck, XCircle, Timer,
} from "lucide-react";

export function AutoGodown() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [approveLot, setApproveLot] = useState<WarehouseLot | null>(null);
  const [approveDate, setApproveDate] = useState(todayIso());
  const [releaseLot, setReleaseLot] = useState<WarehouseLot | null>(null);
  const [releaseDate, setReleaseDate] = useState(todayIso());
  const [releaseRemarks, setReleaseRemarks] = useState("");

  const { play, animation } = useActionAnimation();

  useRealtimeInvalidate(["purchases", "warehouse_lots"], [["warehouse_lots"]], { pollMs: 10_000 });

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
    () => groups.stored.reduce((s, l) => s + Number(l.total_weight || 0), 0),
    [groups.stored],
  );

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["warehouse_lots"] });
    qc.invalidateQueries({ queryKey: ["purchases"] });
    qc.invalidateQueries({ queryKey: ["receivables"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const approve = useMutation({
    mutationFn: async () => {
      if (!approveLot) return;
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
      if (!releaseLot) return;
      const { error } = await db.rpc("release_warehouse_lot", {
        p_lot_id: releaseLot.id,
        p_release_date: releaseDate,
        p_released_by: user?.email ?? "system",
        p_remarks: releaseRemarks || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      play("release", "Stock released");
      toast.success("Stock released and removed from the warehouse");
      setReleaseLot(null); setReleaseRemarks("");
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

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <MiniCard icon={Timer} label="In Hold Period" value={String(groups.hold.length)} tone="text-muted-foreground" />
        <MiniCard icon={Clock} label="Waiting Approval" value={String(groups.waiting.length)} tone="text-amber-600" />
        <MiniCard icon={PackageCheck} label="In Godown" value={kg(storedWeight)} tone="text-emerald-600" />
        <MiniCard icon={IndianRupee} label="Live Charges" value={inr(liveCharges)} tone="text-sky-600" />
      </div>

      <Tabs defaultValue="waiting">
        <TabsList>
          <TabsTrigger value="waiting">Waiting Approval ({groups.waiting.length})</TabsTrigger>
          <TabsTrigger value="stored">In Godown ({groups.stored.length})</TabsTrigger>
          <TabsTrigger value="hold">Hold Period ({groups.hold.length})</TabsTrigger>
          <TabsTrigger value="released">Released ({groups.released.length})</TabsTrigger>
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
                  <Button size="sm" onClick={() => { setApproveLot(l); setApproveDate(todayIso()); }}>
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
            columns={["Farmer", "Approved On", "Weight", "Storage Days", "Live Charge", ""]}
            render={(l) => (
              <>
                <td className="p-3 font-medium">{l.farmer_name}</td>
                <td className="p-3">{l.approval_date ? fmtDate(l.approval_date) : "—"}</td>
                <td className="p-3 text-right tabular-nums">{kg(l.total_weight)}</td>
                <td className="p-3 text-right tabular-nums">{lotStorageDays(l)}</td>
                <td className="p-3 text-right tabular-nums font-semibold text-sky-600">{inr(lotCharge(l))}</td>
                <td className="p-3 text-right whitespace-nowrap">
                  <Button size="sm" variant="outline" onClick={() => sendReminder(l)}>
                    <MessageCircle className="size-4" />
                  </Button>
                  <Button size="sm" className="ml-1" onClick={() => { setReleaseLot(l); setReleaseDate(todayIso()); }}>
                    Release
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
                <td className="p-3 text-right text-xs text-muted-foreground">No charges yet</td>
              </>
            )}
          />
        </TabsContent>

        <TabsContent value="released" className="mt-4">
          <LotTable
            rows={groups.released} isLoading={isLoading} empty="Nothing released yet."
            columns={["Farmer", "Approved On", "Released On", "Weight", "Days", "Final Charge"]}
            render={(l) => (
              <>
                <td className="p-3 font-medium">{l.farmer_name}</td>
                <td className="p-3">{l.approval_date ? fmtDate(l.approval_date) : "—"}</td>
                <td className="p-3">{l.release_date ? fmtDate(l.release_date) : "—"}</td>
                <td className="p-3 text-right tabular-nums">{kg(l.total_weight)}</td>
                <td className="p-3 text-right tabular-nums">{l.storage_days_final ?? 0}</td>
                <td className="p-3 text-right tabular-nums font-semibold">{inr(l.final_charge ?? 0)}</td>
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
          <DialogHeader><DialogTitle>Release Stock</DialogTitle></DialogHeader>
          {releaseLot && (
            <div className="space-y-3 text-sm">
              <div className="space-y-1">
                <Label className="text-xs">Release Date</Label>
                <Input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Remarks</Label>
                <Textarea value={releaseRemarks} onChange={(e) => setReleaseRemarks(e.target.value)} rows={2} />
              </div>
              <p className="text-xs text-muted-foreground">
                Final charge: {inr(lotCharge({ ...releaseLot, status: "approved" }, releaseDate))} for{" "}
                {lotStorageDays({ ...releaseLot, status: "approved" }, releaseDate)} day(s).
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReleaseLot(null)}>Cancel</Button>
            <Button onClick={() => release.mutate()} disabled={release.isPending}>Release</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
