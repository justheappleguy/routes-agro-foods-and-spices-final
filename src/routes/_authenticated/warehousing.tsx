import { allRows } from "@/lib/balance-data";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Pencil, Trash2, Save, Warehouse, Package, IndianRupee, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { inr, kg, fmtDate, todayIso } from "@/lib/format";
import { openWhatsApp, warehouseMessage } from "@/lib/whatsapp";
import { PAYMENT_STATUS_OPTIONS, paymentStatusLabel, paymentStatusTone, type PaymentStatus } from "@/lib/payment-status";
import { ConfirmSave } from "@/components/ui/confirm-save";
import { AutoGodown } from "@/components/godown/AutoGodown";


export const Route = createFileRoute("/_authenticated/warehousing")({
  component: WarehousingPage,
});

type Row = {
  id: string;
  entry_no: string | null;
  entry_date: string;
  reference_no: string | null;
  farmer_id: string | null;
  farmer_name: string;
  commodity: string;
  net_weight: number;
  num_sacks: number | null;
  warehouse_in_date: string;
  warehouse_out_date: string | null;
  storage_days: number;
  rate_per_kg_per_day: number;
  warehouse_charge: number;
  total_amount: number | null;
  amount_received: number | null;
  pending_amount: number | null;
  payment_status: string | null;
  remarks: string | null;
  status: string;
  updated_at: string | null;
};

const RATE_DEFAULT = 0.10;
const WAREHOUSING_DRAFT_KEY = "routes-warehousing-form-draft-v1";
const today = () => todayIso();

const empty = {
  id: "",
  entry_date: "",
  reference_no: "",
  farmer_name: "",
  customer_phone: "",
  net_weight: "",
  num_sacks: "",
  warehouse_in_date: "",
  warehouse_out_date: "",
  rate_per_kg_per_day: String(RATE_DEFAULT),
  total_amount: "",
  amount_received: "",
  payment_status: "" as PaymentStatus | "",
  remarks: "",
};


function computeCharge(weight: string, inDate: string, outDate: string, rate: string) {
  const w = Number(weight) || 0;
  const r = Number(rate) || 0;
  if (!inDate || !outDate) return { days: 0, charge: 0 };
  const d1 = new Date(inDate);
  const d2 = new Date(outDate);
  const days = Math.max(0, Math.floor((d2.getTime() - d1.getTime()) / 86400000));
  return { days, charge: Math.round(w * days * r * 100) / 100 };
}

function WarehousingPage() {
  const qc = useQueryClient();
  const { user, canWrite } = useAuth();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...empty });
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const todayStr = today();

  const readWarehousingDraft = () => {
    if (typeof window === "undefined") return null;

    try {
      const raw = window.localStorage.getItem(WAREHOUSING_DRAFT_KEY);
      if (!raw) return null;

      const parsed = JSON.parse(raw);
      if (!parsed?.form) return null;

      return {
        form: {
          ...empty,
          ...parsed.form,
        },
      };
    } catch {
      window.localStorage.removeItem(WAREHOUSING_DRAFT_KEY);
      return null;
    }
  };

  const writeWarehousingDraft = (formData: typeof empty) => {
    if (typeof window === "undefined") return;

    try {
      window.localStorage.setItem(
        WAREHOUSING_DRAFT_KEY,
        JSON.stringify({
          form: formData,
          savedAt: Date.now(),
        }),
      );
    } catch {
      // Ignore localStorage failures; keep the form usable.
    }
  };

  const clearWarehousingDraft = () => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(WAREHOUSING_DRAFT_KEY);
  };

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["warehousing"],
    queryFn: async () => {
      return allRows<Row>((from,to) => supabase.from("warehousing").select("*").order("entry_date",{ascending:false}).order("id").range(from,to));
    },
  });

  const { data: farmerList = [] } = useQuery({
    queryKey: ["farmers", "names"],
    queryFn: async () => {
      const { data } = await supabase.from("farmers").select("id,name,mobile,whatsapp").order("name");
      return data ?? [];
    },
  });

  // Auto-fill farmer name when phone matches a saved farmer
  useEffect(() => {
    const p = (form.customer_phone ?? "").replace(/\D/g, "");
    if (p.length < 10) return;
    const matches = (farmerList as any[]).filter((f) =>
      (f.mobile ?? "").replace(/\D/g, "").endsWith(p.slice(-10)) ||
      (f.whatsapp ?? "").replace(/\D/g, "").endsWith(p.slice(-10)),
    );
    if (matches.length === 1 && matches[0].name && form.farmer_name !== matches[0].name) {
      setForm((s) => ({ ...s, farmer_name: matches[0].name }));
    } else if (matches.length > 1 && !form.farmer_name) {
      toast.message(`${matches.length} farmers share this phone — please pick the name manually.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.customer_phone, farmerList]);

  const preview = useMemo(
    () => computeCharge(form.net_weight, form.warehouse_in_date, form.warehouse_out_date, form.rate_per_kg_per_day),
    [form.net_weight, form.warehouse_in_date, form.warehouse_out_date, form.rate_per_kg_per_day],
  );


  const totalAmt = useMemo(() => {
    const manual = Number(form.total_amount);
    return manual > 0 ? manual : preview.charge;
  }, [form.total_amount, preview.charge]);

  const received = form.payment_status === "paid"
    ? totalAmt
    : form.payment_status === "partial"
      ? Math.min(Number(form.amount_received) || 0, totalAmt)
      : 0;
  const pending = form.payment_status === "paid" ? 0 : Math.max(0, totalAmt - received);
  const derivedStatus: PaymentStatus =
    received <= 0 ? "pending" : received >= totalAmt ? "paid" : "partial";

  const summary = useMemo(() => {
    const active = rows.filter((r) => r.status === "in_storage");
    const totalStock = active.reduce((s, r) => s + Number(r.net_weight || 0), 0);
    const totalCharges = rows.reduce((s, r) => s + Number(r.warehouse_charge || 0), 0);
    const totalAmount = rows.reduce((s, r) => s + Number(r.total_amount ?? r.warehouse_charge ?? 0), 0);
    const totalReceived = rows.reduce((s, r) => s + Number(r.amount_received || 0), 0);
    const totalPending = rows.reduce((s, r) => s + Number(r.pending_amount || 0), 0);
    return { totalStock, totalCharges, totalAmount, totalReceived, totalPending };
  }, [rows]);

  const save = useMutation({
    mutationFn: async () => {
      if (!form.farmer_name.trim()) throw new Error("Farmer / Customer name required");
      if (!form.entry_date) throw new Error("Entry date is required");
      if (!form.reference_no.trim()) throw new Error("Receipt Number is required (enter manually)");
      if (!form.net_weight || Number(form.net_weight) <= 0) throw new Error("Net weight required");
      if (!form.warehouse_in_date) throw new Error("Warehouse In Date is required");
      if (!form.warehouse_out_date) throw new Error("Warehouse Out Date is required");
      if (form.warehouse_out_date < form.warehouse_in_date) throw new Error("Warehouse Out cannot be before Warehouse In");
      if (!form.payment_status) throw new Error("Please select a Payment Status before saving");
      if (form.payment_status === "partial") {
        const r = Number(form.amount_received) || 0;
        if (r <= 0) throw new Error("Enter Amount Received for partial payment");
        if (r >= totalAmt) throw new Error("Partial amount cannot equal/exceed total");
      }

      const payload = {
        entry_date: form.entry_date,
        reference_no: form.reference_no.trim(),
        farmer_id: (() => {
          const matches = farmerList.filter(f => f.name.trim().toLowerCase() === form.farmer_name.trim().toLowerCase());
          const existing = rows.find(r => r.id===form.id);
          if (existing?.farmer_id && existing.farmer_name===form.farmer_name.trim()) return existing.farmer_id;
          if (matches.length>1) throw new Error("Select a uniquely identified warehouse customer");
          return matches[0]?.id ?? null;
        })(),
        farmer_name: form.farmer_name.trim(),
        customer_phone: form.customer_phone.trim() || null,
        commodity: "Cardamom",
        grade: null,
        net_weight: Number(form.net_weight),
        num_sacks: form.num_sacks ? Number(form.num_sacks) : null,
        warehouse_in_date: form.warehouse_in_date,
        warehouse_out_date: form.warehouse_out_date,
        rate_per_kg_per_day: Number(form.rate_per_kg_per_day) || RATE_DEFAULT,
        total_amount: totalAmt,
        amount_received: received,
        payment_status: derivedStatus,
        pending_amount: pending,
        remarks: form.remarks || null,
        ...(form.id ? {} : { status: "in_storage" }),
      };

      if (form.id) {
        const { error } = await supabase.from("warehousing").update(payload).eq("id", form.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("warehousing").insert({ ...payload, created_by: user?.id });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success(form.id ? "Entry updated" : "Warehouse entry saved");
      setOpen(false);
      setForm({ ...empty });
      clearWarehousingDraft();
      setDraftRestored(false);
      qc.invalidateQueries({ queryKey: ["warehousing"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Persist the active warehouse form continuously so minimizing,
  // switching tabs, refreshing, or navigating away does not lose entered data.
  useEffect(() => {
    if (!open) return;
    writeWarehousingDraft(form);
  }, [open, form]);

  // Restore an unfinished warehouse draft when returning to this page.
  useEffect(() => {
    if (open) return;

    const draft = readWarehousingDraft();
    if (!draft) return;

    setForm(draft.form);
    setOpen(true);
    setDraftRestored(true);
  }, []);

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("warehousing").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Entry deleted");
      setDeleteId(null);
      qc.invalidateQueries({ queryKey: ["warehousing"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const startEdit = (r: Row) => {
    const draft = readWarehousingDraft();

    if (draft?.form?.id === r.id) {
      setForm(draft.form);
      setDraftRestored(true);
      setOpen(true);
      return;
    }

    setDraftRestored(false);
    setForm({
      id: r.id,
      entry_date: r.entry_date,
      reference_no: r.reference_no ?? "",
      farmer_name: r.farmer_name,
      customer_phone: (r as any).customer_phone ?? "",
      net_weight: String(r.net_weight),
      num_sacks: r.num_sacks != null ? String(r.num_sacks) : "",
      warehouse_in_date: r.warehouse_in_date,
      warehouse_out_date: r.warehouse_out_date ?? "",
      rate_per_kg_per_day: String(r.rate_per_kg_per_day ?? RATE_DEFAULT),
      total_amount: r.total_amount != null ? String(r.total_amount) : "",
      amount_received: r.amount_received != null ? String(r.amount_received) : "",
      payment_status: (r.payment_status ?? "pending") as PaymentStatus,
      remarks: r.remarks ?? "",
    });
    setOpen(true);
  };


  const sendRowWa = (r: Row) => {
    const stored = ((r as any).customer_phone ?? "").trim();
    const f = farmerList.find((x: any) => x.name === r.farmer_name) as any;
    const phone = stored || f?.whatsapp || f?.mobile || "";
    if (!phone) { toast.error("No WhatsApp number for this farmer"); return; }
    openWhatsApp(phone, warehouseMessage({
      entry_no: r.entry_no,
      receipt_no: r.reference_no,
      customer_name: r.farmer_name,
      commodity: r.commodity ?? "Cardamom",
      net_weight: Number(r.net_weight).toFixed(2),
      num_sacks: r.num_sacks ?? null,
      warehouse_in_date: r.warehouse_in_date ? fmtDate(r.warehouse_in_date) : null,
      warehouse_out_date: r.warehouse_out_date ? fmtDate(r.warehouse_out_date) : null,
      storage_days: r.storage_days,
      warehouse_charge: Number(r.warehouse_charge ?? 0).toFixed(2),
      total_amount: Number(r.total_amount ?? r.warehouse_charge ?? 0).toFixed(2),
      amount_received: Number(r.amount_received ?? 0).toFixed(2),
      pending_amount: Number(r.pending_amount ?? 0).toFixed(2),
      payment_status: r.payment_status,
      remarks: r.remarks,
    }));
  };

  // Prevent accidental close on outside click / escape
  

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <Warehouse className="size-6 text-primary" /> Warehouse Stocks
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Warehouse records are generated automatically from processed collections. Manual entries stay available below.
          </p>
        </div>
        {canWrite && (
          <Button
            onClick={() => {
              clearWarehousingDraft();
              setDraftRestored(false);
              setForm({ ...empty });
              setOpen(true);
            }}
          >
            <Plus className="size-4 mr-1" /> New Manual Entry
          </Button>
        )}
      </div>

      <AutoGodown />

      <div className="pt-2 border-t">
        <h2 className="text-lg font-semibold tracking-tight mt-4">Manual Warehouse Entries</h2>
      </div>



      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <SummaryCard icon={Package} label="Active Stock" value={kg(summary.totalStock)} />
        <SummaryCard icon={IndianRupee} label="Total Amount" value={inr(summary.totalAmount)} />
        <SummaryCard icon={IndianRupee} label="Amount Received" value={inr(summary.totalReceived)} />
        <SummaryCard icon={IndianRupee} label="Pending Amount" value={inr(summary.totalPending)} />
        <SummaryCard icon={IndianRupee} label="Storage Charges" value={inr(summary.totalCharges)} />
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Recent Entries</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="text-left p-3">Receipt #</th>
                  <th className="text-left p-3">Date</th>
                  <th className="text-left p-3">Farmer</th>
                  <th className="text-right p-3">Weight</th>
                  <th className="text-right p-3">Days</th>
                  <th className="text-right p-3">Total</th>
                  <th className="text-right p-3">Received</th>
                  <th className="text-right p-3">Pending</th>
                  <th className="text-left p-3">Payment</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {isLoading && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
                {!isLoading && rows.length === 0 && (
                  <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">No entries yet.</td></tr>
                )}
                {rows.map((r) => (
                  <tr key={r.id} className="border-t hover:bg-muted/30 transition-colors even:bg-muted/10">
                    <td className="p-3 font-mono text-xs">{r.reference_no ?? "—"}</td>
                    <td className="p-3 whitespace-nowrap">
                      <div>{fmtDate(r.entry_date)}</div>
                      {r.updated_at && <div className="text-[10px] text-muted-foreground">edited {new Date(r.updated_at).toLocaleDateString()}</div>}
                    </td>
                    <td className="p-3">{r.farmer_name}</td>
                    <td className="p-3 text-right tabular-nums">{kg(r.net_weight)}</td>
                    <td className="p-3 text-right tabular-nums">{r.storage_days}</td>
                    <td className="p-3 text-right tabular-nums font-medium">{inr(r.total_amount ?? r.warehouse_charge)}</td>
                    <td className="p-3 text-right tabular-nums">{inr(r.amount_received ?? 0)}</td>
                    <td className="p-3 text-right tabular-nums">{inr(r.pending_amount ?? 0)}</td>
                    <td className="p-3">
                      <span className={`text-xs font-medium ${paymentStatusTone(r.payment_status)}`}>
                        {paymentStatusLabel(r.payment_status)}
                      </span>
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <Button size="icon" variant="ghost" onClick={() => sendRowWa(r)} title="WhatsApp"><MessageCircle className="size-4" /></Button>
                      {canWrite && (
                        <>
                          <Button size="icon" variant="ghost" onClick={() => startEdit(r)}><Pencil className="size-4" /></Button>
                          <Button size="icon" variant="ghost" onClick={() => setDeleteId(r.id)}><Trash2 className="size-4 text-destructive" /></Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setOpen(true);
            return;
          }

          clearWarehousingDraft();
          setDraftRestored(false);
          setForm({ ...empty });
          setOpen(false);
        }}
      >
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{form.id ? "Edit Warehouse Entry" : "New Warehouse Entry"}</DialogTitle>
            {draftRestored && (
              <p className="text-xs text-muted-foreground">
                Draft restored automatically.
              </p>
            )}
          </DialogHeader>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Entry Date">
              <Input type="date" max={todayStr} value={form.entry_date} onChange={(e) => setForm({ ...form, entry_date: e.target.value })} />
            </Field>
            <Field label="Receipt Number *">
              <Input value={form.reference_no}
                onChange={(e) => setForm({ ...form, reference_no: e.target.value })}
                placeholder="Enter receipt no. manually" />
            </Field>
            <Field label="Farmer / Customer *">
              <Input list="wh-farmers" value={form.farmer_name} onChange={(e) => setForm({ ...form, farmer_name: e.target.value })} />
              <datalist id="wh-farmers">
                {farmerList.map((f: any) => <option key={f.id} value={f.name} />)}
              </datalist>
            </Field>
            <Field label="Phone (WhatsApp)">
              <Input type="tel" inputMode="tel" placeholder="10-digit number"
                value={form.customer_phone}
                onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} />
            </Field>
            <Field label="Commodity">
              <Input value="Cardamom" readOnly disabled className="bg-muted/40" />
            </Field>
            <Field label="Net Weight (kg) *">
              <Input type="number" step="0.01" value={form.net_weight} onChange={(e) => setForm({ ...form, net_weight: e.target.value })} />
            </Field>
            <Field label="No. of Sacks">
              <Input type="number" value={form.num_sacks} onChange={(e) => setForm({ ...form, num_sacks: e.target.value })} />
            </Field>
            <Field label="Warehouse In Date *">
              <Input type="date" max={todayStr} value={form.warehouse_in_date}
                onChange={(e) => setForm({ ...form, warehouse_in_date: e.target.value })} />
            </Field>
            <Field label="Warehouse Out Date *">
              <Input type="date" max={todayStr} min={form.warehouse_in_date}
                value={form.warehouse_out_date}
                onChange={(e) => setForm({ ...form, warehouse_out_date: e.target.value })} />
            </Field>
            <Field label="Rate (₹ / kg / day)">
              <Input type="number" step="0.01" value={form.rate_per_kg_per_day} onChange={(e) => setForm({ ...form, rate_per_kg_per_day: e.target.value })} />
            </Field>
            <Field label="Total Amount (₹)">
              <Input type="number" step="0.01" value={form.total_amount}
                readOnly={!form.payment_status}
                placeholder={!form.payment_status ? "Select payment status first" : (preview.charge ? preview.charge.toFixed(2) : "auto = weight × days × rate")}
                className={!form.payment_status ? "bg-muted/40 cursor-not-allowed" : ""}
                onChange={(e) => setForm({ ...form, total_amount: e.target.value })} />
            </Field>
            <Field label="Amount Received (₹)">
              <Input type="number" step="0.01" value={form.amount_received}
                readOnly={!form.payment_status || form.payment_status === "pending"}
                placeholder={!form.payment_status ? "Select payment status first" : (form.payment_status === "pending" ? "—" : "Enter amount received")}
                className={(!form.payment_status || form.payment_status === "pending") ? "bg-muted/40 cursor-not-allowed" : ""}
                onChange={(e) => setForm({ ...form, amount_received: e.target.value })} />
            </Field>
            <Field label="Payment Status">
              <Select value={form.payment_status} onValueChange={(v) => setForm({ ...form, payment_status: v as PaymentStatus })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_STATUS_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>

            <div className="md:col-span-2">
              <Field label="Remarks">
                <Textarea value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} rows={2} />
              </Field>
            </div>
            <div className="md:col-span-2 rounded-lg bg-muted/40 border border-border p-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <Stat label="Storage Days" value={preview.days} />
              <Stat label="Total Amount" value={inr(totalAmt)} accent="text-primary" />
              <Stat label="Received" value={inr(received)} />
              <Stat label="Pending" value={inr(pending)} accent={paymentStatusTone(derivedStatus)} />
            </div>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            {draftRestored && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  clearWarehousingDraft();
                  setDraftRestored(false);

                  if (form.id) {
                    const original = rows.find((r) => r.id === form.id);

                    if (original) {
                      setForm({
                        id: original.id,
                        entry_date: original.entry_date,
                        reference_no: original.reference_no ?? "",
                        farmer_name: original.farmer_name,
                        customer_phone: (original as any).customer_phone ?? "",
                        net_weight: String(original.net_weight),
                        num_sacks: original.num_sacks != null ? String(original.num_sacks) : "",
                        warehouse_in_date: original.warehouse_in_date,
                        warehouse_out_date: original.warehouse_out_date ?? "",
                        rate_per_kg_per_day: String(original.rate_per_kg_per_day ?? RATE_DEFAULT),
                        total_amount: original.total_amount != null ? String(original.total_amount) : "",
                        amount_received: original.amount_received != null ? String(original.amount_received) : "",
                        payment_status: (original.payment_status ?? "pending") as PaymentStatus,
                        remarks: original.remarks ?? "",
                      });
                    } else {
                      setForm({ ...empty });
                    }
                  } else {
                    setForm({ ...empty });
                  }
                }}
              >
                Discard Draft
              </Button>
            )}

            <Button
              variant="outline"
              onClick={() => {
                clearWarehousingDraft();
                setDraftRestored(false);
                setForm({ ...empty });
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <ConfirmSave
              variant="outline"
              disabled={save.isPending || !form.payment_status}
              title="Save & send WhatsApp?"
              description="Please confirm the details before saving. This will write the entry and open WhatsApp."
              trigger={<><MessageCircle className="size-4 mr-1.5" />Save & Send WhatsApp</>}
              onConfirm={async () => {
                try {
                  await save.mutateAsync();
                  const phone = form.customer_phone.trim();
                  if (!phone) { toast.error("No WhatsApp number entered"); return; }
                  openWhatsApp(phone, warehouseMessage({
                    entry_no: null,
                    receipt_no: form.reference_no,
                    customer_name: form.farmer_name,
                    commodity: "Cardamom",
                    net_weight: Number(form.net_weight || 0).toFixed(2),
                    num_sacks: form.num_sacks ? Number(form.num_sacks) : null,
                    warehouse_in_date: form.warehouse_in_date ? fmtDate(form.warehouse_in_date) : null,
                    warehouse_out_date: form.warehouse_out_date ? fmtDate(form.warehouse_out_date) : null,
                    storage_days: preview.days,
                    warehouse_charge: preview.charge.toFixed(2),
                    total_amount: totalAmt.toFixed(2),
                    amount_received: received.toFixed(2),
                    pending_amount: pending.toFixed(2),
                    payment_status: form.payment_status,
                    remarks: form.remarks || null,
                  }));
                } catch { /* handled */ }
              }}
            />
            <ConfirmSave
              disabled={save.isPending}
              onConfirm={() => save.mutate()}
              title={form.id ? "Update this warehouse entry?" : "Save this warehouse entry?"}
              description="Please review the details before saving. This will write the entry to the database."
              trigger={<><Save className="size-4 mr-1" /> {form.id ? "Update" : "Save"}</>}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteId} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this warehouse entry?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleteId && del.mutate(deleteId)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`text-sm font-semibold tabular-nums mt-0.5 ${accent ?? ""}`}>{value}</div>
    </div>
  );
}

function SummaryCard({ icon: Icon, label, value }: { icon: any; label: string; value: ReactNode }) {
  return (
    <Card>
      <CardContent className="p-5 flex items-start justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
          <div className="text-xl font-semibold tabular-nums mt-2">{value}</div>
        </div>
        <div className="size-9 rounded-lg bg-muted grid place-items-center text-muted-foreground"><Icon className="size-4" /></div>
      </CardContent>
    </Card>
  );
}
