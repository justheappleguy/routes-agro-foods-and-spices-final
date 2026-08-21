import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Save, MessageCircle, Eye, Lock } from "lucide-react";
import { toast } from "sonner";
import { kg, fmtDate, fmtTime, todayIso } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { openWhatsApp, dryingMessage } from "@/lib/whatsapp";
import { StatusBadge, computeCollectionStatus, dispatchStateOf, dispatchDatesLabel } from "@/lib/order-status";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { ConfirmSave } from "@/components/ui/confirm-save";

export const Route = createFileRoute("/_authenticated/drying")({
  component: DryingPage,
});

type Row = {
  id: string;
  order_no: string | null;
  receipt_no: string | null;
  purchase_date: string;
  raw_qty_kg: number | null;
  bags: number | null;
  sacks_count: number | null;
  dryer_no: string | null;
  drying_date: string | null;
  drying_time: string | null;
  polishing_date: string | null;
  polishing_time: string | null;
  dry_qty_kg: number | null;
  dry_sacks_count: number | null;
  total_sacks_used: number | null;
  drying_ratio: number | null;
  dispatch_status: string | null;
  collection_status: string | null;
  dispatched_qty_kg: number | null;
  updated_at: string | null;
  farm_name_snapshot: string | null;
  farm: { name: string } | null;
  farmer: { name: string; mobile: string | null } | null;
};

type FormState = {
  raw_qty_kg: string;
  sacks_count: string;
  dryer_no: string;
  drying_date: string;
  drying_time: string;
  polishing_date: string;
  polishing_time: string;
  dry_qty_kg: string;
  dry_sacks_count: string;
  raw_bags: string;
};

const DRYING_DRAFT_KEY = "routes-drying-form-draft-v1";

const emptyForm: FormState = {
  raw_qty_kg: "", sacks_count: "", dryer_no: "",
  drying_date: "", drying_time: "", polishing_date: "", polishing_time: "",
  dry_qty_kg: "", dry_sacks_count: "", raw_bags: "",
};

const addOneDayIso = (isoDate: string) => {
  if (!isoDate) return "";
  const date = new Date(`${isoDate}T00:00:00`);
  date.setDate(date.getDate() + 1);
  return date.toISOString().slice(0, 10);
};

function DryingPage() {
  const qc = useQueryClient();
  const { isAdmin, canWrite } = useAuth();
  const [editing, setEditing] = useState<Row | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [q, setQ] = useState("");
  const [draftRestored, setDraftRestored] = useState(false);
  const [dryerDrafts, setDryerDrafts] = useState<Record<string, string>>({});
  const polishingDateAutoRef = useRef(true);

  const readDryingDraft = (): { editingId: string; form: FormState } | null => {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(DRYING_DRAFT_KEY);
      if (!raw) return null;

      const parsed = JSON.parse(raw);

      if (!parsed?.editingId || !parsed?.form) return null;

      return {
        editingId: String(parsed.editingId),
        form: {
          ...emptyForm,
          ...parsed.form,
        },
      };
    } catch {
      window.localStorage.removeItem(DRYING_DRAFT_KEY);
      return null;
    }
  };

  const writeDryingDraft = (editingId: string, form: FormState) => {
    if (typeof window === "undefined") return;

    try {
      window.localStorage.setItem(
        DRYING_DRAFT_KEY,
        JSON.stringify({
          editingId,
          form,
          savedAt: Date.now(),
        }),
      );
    } catch {
      // Ignore storage failures; the form remains usable in memory.
    }
  };

  const clearDryingDraft = () => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(DRYING_DRAFT_KEY);
  };

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["purchases", "drying"],
    queryFn: async () => {
      const { data, error } = await db.from("purchases")
        .select("id, order_no, receipt_no, purchase_date, raw_qty_kg, bags, sacks_count, dryer_no, drying_date, drying_time, polishing_date, polishing_time, dry_qty_kg, dry_sacks_count, total_sacks_used, drying_ratio, dispatch_status, collection_status, dispatched_qty_kg, dispatch_date, updated_at, farm_name_snapshot, farm:farms(name), farmer:farmers(name,mobile)")
        .order("purchase_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as Row[];
    },
  });

  useRealtimeInvalidate(
    ["purchases", "warehouse_lots", "warehouse_lot_dispatches"],
    [["purchases"], ["warehouse_lots"]],
    { pollMs: 1_500 },
  );

  const { data: godownPurchaseIds } = useQuery({
    queryKey: ["warehouse_lots", "approved-ids"],
    queryFn: async () => {
      const { data } = await supabase.from("warehouse_lots" as any)
        .select("purchase_ids").eq("status", "approved");
      const ids = new Set<string>();
      for (const lot of (data ?? []) as any[]) {
        for (const id of lot.purchase_ids ?? []) ids.add(id);
      }
      return ids;
    },
  });

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return rows;
    return rows.filter((r) =>
      r.farmer?.name?.toLowerCase().includes(s) ||
      (r.farm_name_snapshot ?? r.farm?.name ?? "").toLowerCase().includes(s) ||
      (r.order_no ?? "").toLowerCase().includes(s) ||
      (r.dryer_no ?? "").toLowerCase().includes(s),
    );
  }, [rows, q]);

  const dryingRatio = useMemo(() => {
    const raw = Number(form.raw_qty_kg || 0);
    const dry = Number(form.dry_qty_kg || 0);
    if (!raw || !dry) return null;
    return raw / dry;
  }, [form.raw_qty_kg, form.dry_qty_kg]);

  const openEdit = (r: Row) => {
    if (r.dispatch_status === "dispatched" && !isAdmin) {
      toast.error("This record has already been dispatched and can no longer be modified.");
      return;
    }
    setEditing(r);

    const defaultDryingDate = r.drying_date ?? r.purchase_date ?? "";
    const defaultPolishingDate = r.polishing_date ?? addOneDayIso(defaultDryingDate);

    polishingDateAutoRef.current = !r.polishing_date;

    setForm({
      raw_qty_kg: r.raw_qty_kg?.toString() ?? "",
      sacks_count: r.sacks_count?.toString() ?? "",
      dryer_no: r.dryer_no ?? "",
      drying_date: defaultDryingDate,
      drying_time: r.drying_time ?? "",
      polishing_date: defaultPolishingDate,
      polishing_time: r.polishing_time ?? "",
      dry_qty_kg: r.dry_qty_kg?.toString() ?? "",
      dry_sacks_count: (r.total_sacks_used ?? r.dry_sacks_count)?.toString() ?? "",
      raw_bags: (r.bags ?? r.sacks_count)?.toString() ?? "",
    });
  };

  // Inline Dryer No. editor on the main Drying & Polishing table.
  // Saving happens when the field loses focus or Enter is pressed.
  const saveDryerNo = useMutation({
    mutationFn: async ({ id, dryerNo }: { id: string; dryerNo: string }) => {
      const { error } = await db
        .from("purchases")
        .update({ dryer_no: dryerNo.trim() || null })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      setDryerDrafts((current) => {
        const next = { ...current };
        delete next[variables.id];
        return next;
      });
      toast.success("Dryer No. updated");
      qc.invalidateQueries({ queryKey: ["purchases"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const handleDryingDateChange = (value: string) => {
    setForm((current) => ({
      ...current,
      drying_date: value,
      polishing_date: polishingDateAutoRef.current ? addOneDayIso(value) : current.polishing_date,
    }));
  };

  const handlePolishingDateChange = (value: string) => {
    polishingDateAutoRef.current = false;
    setForm((current) => ({ ...current, polishing_date: value }));
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!editing) return;
      if (!form.drying_date) throw new Error("Drying Date is required");
      if (!form.polishing_date) throw new Error("Polishing Date is required");
      if (form.polishing_date < form.drying_date) {
        throw new Error("Polishing Date cannot be before the Drying Date");
      }
      if (!form.dry_qty_kg || Number(form.dry_qty_kg) <= 0) throw new Error("Dry Quantity (kg) is required");
      if (form.dry_sacks_count === "" || Number(form.dry_sacks_count) < 0) throw new Error("Total Number of Sacks Used cannot be negative");
      const payload = {
        raw_qty_kg: form.raw_qty_kg ? Number(form.raw_qty_kg) : null,
        sacks_count: form.sacks_count ? Number(form.sacks_count) : null,
        dryer_no: form.dryer_no || null,
        drying_date: form.drying_date || null,
        drying_time: form.drying_time || null,
        polishing_date: form.polishing_date || null,
        polishing_time: form.polishing_time || null,
        dry_qty_kg: form.dry_qty_kg ? Number(form.dry_qty_kg) : null,
        dry_sacks_count: form.dry_sacks_count ? Number(form.dry_sacks_count) : null,
        total_sacks_used: form.dry_sacks_count ? Number(form.dry_sacks_count) : null,
        drying_ratio: dryingRatio,
        collection_status: "process_completed",
      };
      const { error } = await db.from("purchases").update(payload).eq("id", editing.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Drying record saved");
      qc.invalidateQueries({ queryKey: ["purchases"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["sacks"] });
      clearDryingDraft();
      polishingDateAutoRef.current = true;
      setEditing(null);
      setForm({ ...emptyForm });
      setDraftRestored(false);
    },
    onError: (e: any) => toast.error(e.message),
  });

  // Persist the active drying/polishing form continuously.
  // This survives refreshes, minimising the browser, switching tabs, and navigation away.
  useEffect(() => {
    if (!editing) return;
    writeDryingDraft(editing.id, form);
  }, [editing, form]);

  // Restore a saved draft after the purchase list has loaded.
  useEffect(() => {
    if (isLoading || editing) return;

    const draft = readDryingDraft();
    if (!draft) return;

    const row = rows.find((r) => r.id === draft.editingId);

    if (!row) {
      clearDryingDraft();
      return;
    }

    if (row.dispatch_status === "dispatched" && !isAdmin) {
      clearDryingDraft();
      return;
    }

    setEditing(row);
    setForm(draft.form);
    polishingDateAutoRef.current = false;
    setDraftRestored(true);
  }, [rows, isLoading, editing, isAdmin]);

  const setF = <K extends keyof FormState>(k: K, v: string) =>
    setForm((s) => ({ ...s, [k]: v }));


  const H = ({
    children,
    right,
    sticky = false,
    stickyLeft = "0px",
    stickyWidth,
  }: {
    children: ReactNode;
    right?: boolean;
    sticky?: boolean;
    stickyLeft?: string;
    stickyWidth?: string;
  }) => (
    <th
      className={`px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap ${
        right ? "text-right" : ""
      } ${sticky ? "sticky z-30 bg-muted/95 backdrop-blur-sm shadow-[2px_0_8px_rgba(0,0,0,0.08)]" : ""}`}
      style={{
        left: sticky ? stickyLeft : undefined,
        width: sticky ? stickyWidth : undefined,
        minWidth: sticky ? stickyWidth : undefined,
        maxWidth: sticky ? stickyWidth : undefined,
      }}
    >
      {children}
    </th>
  );

  return (
    <div className="max-w-[100rem] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Drying &amp; Polishing</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Complete the drying and polishing stage for each saved collection.
          </p>
        </div>
        <Input placeholder="Search farmer, order #, dryer…" value={q} onChange={(e) => setQ(e.target.value)}
          className="max-w-xs" />
      </div>

      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <div
            className="w-full overflow-x-auto overscroll-x-contain"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
            <table className="w-max min-w-[1500px] text-sm border-collapse">
            <thead className="bg-muted/40 text-left">
              <tr>
                <H>Order #</H><H>Date</H>
                <H sticky stickyLeft="0px" stickyWidth="220px">Farmer</H>
                <H right sticky stickyLeft="220px" stickyWidth="110px">Raw Qty</H>
                <H right>Bags (Raw)</H><H>Dryer No. (Editable)</H>
                <H>Drying</H><H>Polishing</H>
                <H right>Dry Qty</H><H right>Bags (Dry)</H><H right>Ratio</H>

                <H>Status</H><H>&nbsp;</H>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && <tr><td colSpan={13} className="p-8 text-center text-muted-foreground">Loading…</td></tr>}
              {!isLoading && filtered.length === 0 && (
                <tr><td colSpan={13} className="p-8 text-center text-muted-foreground">
                  No collections yet. Add one from Collection Entry.
                </td></tr>
              )}
              {filtered.map((r) => {
                const dispatched = dispatchStateOf(r) === "dispatched";
                const remaining = Math.max(0, Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0));
                const collectionStatus = computeCollectionStatus(r);
                const displayedStatus = collectionStatus === "partially_dispatched"
                  ? "partially_dispatched"
                  : godownPurchaseIds?.has(r.id) && remaining > 0
                    ? "in_godown"
                    : collectionStatus === "in_process" && r.dry_qty_kg != null
                      ? "process_completed"
                      : collectionStatus;
                return (
                  <tr key={r.id} className="hover:bg-muted/30">
                    <td className="px-3 py-3 tabular-nums font-mono text-xs">{r.order_no ?? r.receipt_no ?? "—"}</td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div>{fmtDate(r.purchase_date)}</div>
                      {dispatchDatesLabel(r) !== "—" && (
                        <div className="text-[10px] text-muted-foreground">collected {dispatchDatesLabel(r, " + ")}</div>
                      )}
                      {r.updated_at && <div className="text-[10px] text-muted-foreground">edited {timeAgo(r.updated_at)}</div>}
                    </td>
                    <td
                      className="sticky left-0 z-20 w-[200px] min-w-[200px] max-w-[200px] sm:w-[220px] sm:min-w-[220px] sm:max-w-[220px] px-3 py-3 font-medium bg-card backdrop-blur-sm shadow-[2px_0_8px_rgba(0,0,0,0.08)]"
                    >
                      <div className="truncate">{r.farmer?.name ?? "—"}</div>
                      {(r.farm_name_snapshot ?? r.farm?.name) && (
                        <div className="truncate text-[11px] font-normal text-muted-foreground">{r.farm_name_snapshot ?? r.farm?.name}</div>
                      )}
                    </td>
                    <td
                      className="sticky left-[200px] sm:left-[220px] z-20 w-[100px] min-w-[100px] max-w-[100px] sm:w-[110px] sm:min-w-[110px] sm:max-w-[110px] px-3 py-3 text-right tabular-nums bg-card backdrop-blur-sm shadow-[2px_0_8px_rgba(0,0,0,0.06)]"
                    >
                      {r.raw_qty_kg != null ? kg(r.raw_qty_kg) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.bags ?? r.sacks_count ?? "—"}</td>
                    <td className="px-3 py-2 min-w-[150px]">
                      <Input
                        value={dryerDrafts[r.id] ?? r.dryer_no ?? ""}
                        placeholder="Enter dryer no."
                        disabled={saveDryerNo.isPending}
                        className="h-9 rounded-lg bg-background/60 tabular-nums"
                        onChange={(e) =>
                          setDryerDrafts((current) => ({ ...current, [r.id]: e.target.value }))
                        }
                        onBlur={(e) => {
                          const value = e.target.value.trim();
                          const current = (r.dryer_no ?? "").trim();
                          if (value === current) {
                            setDryerDrafts((currentDrafts) => {
                              const next = { ...currentDrafts };
                              delete next[r.id];
                              return next;
                            });
                            return;
                          }
                          saveDryerNo.mutate({ id: r.id, dryerNo: value });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          }
                          if (e.key === "Escape") {
                            setDryerDrafts((current) => {
                              const next = { ...current };
                              delete next[r.id];
                              return next;
                            });
                            e.currentTarget.blur();
                          }
                        }}
                        aria-label={`Dryer No. for ${r.farmer?.name ?? "collection"}`}
                      />
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">{r.drying_date ? `${fmtDate(r.drying_date)}${r.drying_time ? ` · ${fmtTime(r.drying_time)}` : ""}` : "—"}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{r.polishing_date ? `${fmtDate(r.polishing_date)}${r.polishing_time ? ` · ${fmtTime(r.polishing_time)}` : ""}` : "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.total_sacks_used ?? r.dry_sacks_count ?? "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.drying_ratio != null ? Number(r.drying_ratio).toFixed(2) : "—"}</td>

                    <td className="px-3 py-3">
                      <StatusBadge status={displayedStatus} kind="collection" />
                      {displayedStatus === "partially_dispatched" && (
                        <div className="text-[10px] text-muted-foreground tabular-nums mt-1">Left {kg(remaining)}</div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {canWrite && (dispatched && !isAdmin ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Lock className="size-3" />Locked
                        </span>
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => openEdit(r)}>
                          {r.dry_qty_kg != null ? "Edit" : "Complete"}
                        </Button>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={!!editing}
        onOpenChange={(o) => {
          if (o) return;
          clearDryingDraft();
          setEditing(null);
          setForm({ ...emptyForm });
          setDraftRestored(false);
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">


          <DialogHeader>
            <DialogTitle>
              Drying &amp; Polishing — {editing?.farmer?.name}
              {(editing?.farm_name_snapshot ?? editing?.farm?.name) ? ` (${editing?.farm_name_snapshot ?? editing?.farm?.name})` : ""}
              {" "}· Order {editing?.order_no ?? editing?.receipt_no ?? "—"}
            </DialogTitle>
          </DialogHeader>

          {draftRestored && (
            <div className="mx-6 mt-2 rounded-xl border border-brand/20 bg-brand/5 px-3 py-2 text-xs text-muted-foreground">
              Draft restored automatically.
            </div>
          )}

          <div className="mx-6 mt-2 rounded-xl bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Dryer No. is editable directly in the main table.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5"><Label>Raw Qty (kg) <span className="text-xs text-muted-foreground">(from Collection Entry)</span></Label>
              <Input readOnly type="number" step="0.01" value={form.raw_qty_kg} className="tabular-nums bg-muted/40 cursor-not-allowed" /></div>
            <div className="space-y-1.5"><Label>Bags (Raw) <span className="text-xs text-muted-foreground">(from Collection Entry)</span></Label>
              <Input readOnly value={form.raw_bags} className="tabular-nums bg-muted/40 cursor-not-allowed" /></div>
            <div className="space-y-1.5"><Label>Date of Drying <span className="text-destructive">*</span></Label>
              <Input type="date" max={todayIso()} required value={form.drying_date} onChange={(e) => handleDryingDateChange(e.target.value)}
                aria-invalid={!form.drying_date}
                className={!form.drying_date ? "border-destructive" : ""} /></div>
            <div className="space-y-1.5"><Label>Time of Drying</Label>
              <Input type="time" value={form.drying_time} onChange={(e) => setF("drying_time", e.target.value)} /></div>
            <div className="hidden md:block" />
            <div className="space-y-1.5"><Label>Date of Polishing <span className="text-destructive">*</span></Label>
              <Input
                type="date"
                min={form.drying_date || undefined}
                max={todayIso()}
                required
                value={form.polishing_date}
                onChange={(e) => setF("polishing_date", e.target.value)}
                aria-invalid={
                  !form.polishing_date ||
                  (!!form.drying_date && form.polishing_date < form.drying_date)
                }
                className={
                  !form.polishing_date ||
                  (!!form.drying_date && form.polishing_date < form.drying_date)
                    ? "border-destructive"
                    : ""
                }
              />
              {form.drying_date && form.polishing_date && form.polishing_date < form.drying_date && (
                <p className="text-[11px] text-destructive">
                  Polishing date cannot be before the drying date.
                </p>
              )}
            </div>
            <div className="space-y-1.5"><Label>Time of Polishing</Label>
              <Input type="time" value={form.polishing_time} onChange={(e) => setF("polishing_time", e.target.value)} /></div>
            <div className="hidden md:block" />
            <div className="space-y-1.5"><Label>Dry Qty (kg) <span className="text-destructive">*</span></Label>
              <Input type="number" step="0.01" required value={form.dry_qty_kg} onChange={(e) => setF("dry_qty_kg", e.target.value)} aria-invalid={!form.dry_qty_kg || Number(form.dry_qty_kg) <= 0} className={`tabular-nums ${!form.dry_qty_kg || Number(form.dry_qty_kg) <= 0 ? "border-destructive" : ""}`} /></div>
            <div className="space-y-1.5"><Label>Bags (Dry) — Total Sacks Used <span className="text-destructive">*</span></Label>
              <Input type="number" min="0" required value={form.dry_sacks_count} onChange={(e) => setF("dry_sacks_count", e.target.value)}
                aria-invalid={form.dry_sacks_count === "" || Number(form.dry_sacks_count) < 0}
                className={form.dry_sacks_count === "" || Number(form.dry_sacks_count) < 0 ? "border-destructive" : ""} /></div>
            <div className="space-y-1.5"><Label>Drying Ratio</Label>
              <Input readOnly value={dryingRatio ? dryingRatio.toFixed(2) : ""} placeholder="auto" className="tabular-nums bg-muted/40" /></div>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            {draftRestored && (
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  clearDryingDraft();
                  setDraftRestored(false);

                  if (editing) {
                    setForm({
                      raw_qty_kg: editing.raw_qty_kg?.toString() ?? "",
                      sacks_count: editing.sacks_count?.toString() ?? "",
                      dryer_no: editing.dryer_no ?? "",
                      drying_date: editing.drying_date ?? "",
                      drying_time: editing.drying_time ?? "",
                      polishing_date: editing.polishing_date ?? "",
                      polishing_time: editing.polishing_time ?? "",
                      dry_qty_kg: editing.dry_qty_kg?.toString() ?? "",
                      dry_sacks_count: (editing.total_sacks_used ?? editing.dry_sacks_count)?.toString() ?? "",
                      raw_bags: (editing.bags ?? editing.sacks_count)?.toString() ?? "",
                    });
                  }
                }}
              >
                Discard Draft
              </Button>
            )}

            <Button variant="ghost" onClick={() => {
              const msg = dryingMessage({
                order_no: editing?.order_no ?? null,
                farmer_name: editing?.farmer?.name ?? "",
                product: "Cardamom",
                raw_qty_kg: Number(form.raw_qty_kg || 0).toFixed(2),
                dry_qty_kg: Number(form.dry_qty_kg || 0).toFixed(2),
                ratio: dryingRatio ? dryingRatio.toFixed(2) : "—",
                bags: form.dry_sacks_count || form.sacks_count || null,
                receiving_date: editing ? fmtDate(editing.purchase_date) : null,
              });
              window.alert(msg);
            }}><Eye className="size-4 mr-1.5" />Preview</Button>
            <ConfirmSave
              variant="outline"
              disabled={save.isPending}
              title="Save drying & send WhatsApp?"
              description="Please confirm the drying & polishing details before saving. This will mark the collection as Process Completed and open WhatsApp."
              trigger={<><MessageCircle className="size-4 mr-1.5" />Save & Send WhatsApp</>}
              onConfirm={async () => {
                try {
                  await save.mutateAsync();
                  const phone = editing?.farmer?.mobile ?? "";
                  const msg = dryingMessage({
                    order_no: editing?.order_no ?? null,
                    farmer_name: editing?.farmer?.name ?? "",
                    product: "Cardamom",
                    raw_qty_kg: Number(form.raw_qty_kg || 0).toFixed(2),
                    dry_qty_kg: Number(form.dry_qty_kg || 0).toFixed(2),
                    ratio: dryingRatio ? dryingRatio.toFixed(2) : "—",
                    bags: form.dry_sacks_count || form.sacks_count || null,
                    receiving_date: editing ? fmtDate(editing.purchase_date) : null,
                  });
                  openWhatsApp(phone, msg);
                } catch { /* handled */ }
              }}
            />
            <ConfirmSave
              disabled={save.isPending}
              onConfirm={() => save.mutate()}
              title="Save drying & polishing?"
              description="Please confirm the details before saving. This marks the collection as Process Completed, Waiting for Dispatch."
              trigger={<><Save className="size-4 mr-2" />{save.isPending ? "Saving…" : "Save"}</>}
            />
          </DialogFooter>

        </DialogContent>
      </Dialog>
    </div>
  );
}
