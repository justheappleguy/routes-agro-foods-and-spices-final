import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Plus,
  Save,
  Pencil,
  MessageCircle,
  Eye,
  Search,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import { inr, kg, fmtDate, fmtTime, todayIso } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { openWhatsApp, sortingMessage } from "@/lib/whatsapp";
import {
  PAYMENT_STATUS_OPTIONS,
  paymentStatusLabel,
  paymentStatusTone,
  type PaymentStatus,
} from "@/lib/payment-status";
import { ConfirmSave } from "@/components/ui/confirm-save";
import { cn } from "@/lib/utils";
const GRADING_TAG = "[GRADING]";
const SORTING_DRAFT_KEY = "routes-sorting-form-draft-v1";
const defaultRateForKind = (kind: "sorting" | "grading") =>
  kind === "grading" ? "4" : "6";
/**
 * Sorting/grading receipts follow the Collection Entry format:
 * S/G + DDMMYY + a three-digit sequence (for example, S041126001).
 * The sequence is independent for Sorting and Grading on each date.
 */
const generateNextSortingReceiptNo = async (
  kind: "sorting" | "grading",
  sortDate: string,
): Promise<string> => {
  const match = String(sortDate ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error("Select a valid date before generating the receipt number.");
  const [, year, month, day] = match;
  const dateToken = `${day}${month}${year.slice(-2)}`;
  const prefix = `${kind === "grading" ? "G" : "S"}${dateToken}`;
  const { data, error } = await supabase
    .from("sorting")
    .select("receipt_no")
    .like("receipt_no", `${prefix}%`)
    .range(0, 999);
  if (error) throw error;
  let highestSequence = 0;
  for (const row of data ?? []) {
    const receiptNo = String((row as { receipt_no?: string | null }).receipt_no ?? "");
    if (!receiptNo.startsWith(prefix)) continue;
    const suffix = receiptNo.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      highestSequence = Math.max(highestSequence, Number(suffix));
    }
  }
  return `${prefix}${String(highestSequence + 1).padStart(3, "0")}`;
};
const isGrading = (notes: string | null | undefined) =>
  (notes ?? "").trim().startsWith(GRADING_TAG);
const stripTag = (notes: string | null | undefined) =>
  (notes ?? "").replace(/^\[GRADING\]\s*/i, "");
export const Route = createFileRoute("/_authenticated/sorting")({
  component: SortingPage,
});
type Farmer = {
  id: string;
  name: string;
  mobile: string | null;
  whatsapp: string | null;
};
type Row = {
  id: string;
  receipt_no: string | null;
  sort_date: string;
  farmer_id?: string | null;
  customer_name: string;
  customer_phone: string | null;
  quantity_kg: number | null;
  start_time: string | null;
  end_time: string | null;
  rate_per_kg: number | null;
  amount: number | null;
  sacks_used_and_paid: number | null;
  notes: string | null;
  payment_status: string;
  amount_paid: number;
  pending_amount: number;
  additional_charges: number | null;
  additional_comments: string | null;
  updated_at: string | null;
};
const empty = {
  id: "" as string,
  receipt_no: "",
  sort_date: "",
  kind: "sorting" as "sorting" | "grading",
  farmer_id: "",
  customer_name: "",
  customer_phone: "",
  quantity_kg: "",
  start_time: "",
  end_time: "",
  rate_per_kg: "6",
  sacks_used_and_paid: "",
  notes: "",
  payment_status: "pending" as PaymentStatus,
  amount_paid: "",
  additional_charges: "",
  additional_comments: "",
};
function SortingPage() {
  const qc = useQueryClient();
  const { user, canWrite } = useAuth();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...empty });
  const [draftRestored, setDraftRestored] = useState(false);
  // Farmer dropdown
  const [farmerDropdownOpen, setFarmerDropdownOpen] = useState(false);
  const [farmerSearch, setFarmerSearch] = useState("");
  const readSortingDraft = (): { form: typeof empty } | null => {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(SORTING_DRAFT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.form) return null;
      return {
        form: {
          ...empty,
          ...parsed.form,
          receipt_no: parsed.form?.id ? String(parsed.form.receipt_no ?? "") : "",
        },
      };
    } catch {
      window.localStorage.removeItem(SORTING_DRAFT_KEY);
      return null;
    }
  };
  const writeSortingDraft = (draft: typeof empty) => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        SORTING_DRAFT_KEY,
        JSON.stringify({
          form: draft,
          savedAt: Date.now(),
        }),
      );
    } catch {
      // Ignore storage failures; the form remains usable in memory.
    }
  };
  const clearSortingDraft = () => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(SORTING_DRAFT_KEY);
  };
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["sorting", "recent"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("sorting")
        .select("*")
        .order("sort_date", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as unknown as Row[];
    },
  });
  // Existing farmers list
  const { data: farmerList = [] } = useQuery({
    queryKey: ["farmers", "min-phone"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("farmers")
        .select("id,name,mobile,whatsapp")
        .order("name");
      if (error) throw error;
      return (data ?? []) as Farmer[];
    },
  });
  // Filtered farmers for searchable dropdown
  const filteredFarmers = useMemo(() => {
    const search = farmerSearch.trim().toLowerCase();
    if (!search) return farmerList;
    return farmerList.filter((farmer) => {
      const name = (farmer.name ?? "").toLowerCase();
      const mobile = (farmer.mobile ?? "").replace(/\D/g, "");
      const whatsapp = (farmer.whatsapp ?? "").replace(/\D/g, "");
      const searchDigits = search.replace(/\D/g, "");
      return (
        name.includes(search) ||
        (searchDigits.length > 0 && mobile.includes(searchDigits)) ||
        (searchDigits.length > 0 && whatsapp.includes(searchDigits))
      );
    });
  }, [farmerList, farmerSearch]);
  const selectedFarmer = useMemo(() => {
    if (!form.customer_name) return null;
    return (
      farmerList.find(
        (farmer) =>
          farmer.name.trim().toLowerCase() ===
          form.customer_name.trim().toLowerCase(),
      ) ?? null
    );
  }, [farmerList, form.customer_name]);
  // Auto-fill customer name when phone matches a saved farmer
  useEffect(() => {
    const p = (form.customer_phone ?? "").replace(/\D/g, "");
    if (p.length < 10) return;
    const matches = farmerList.filter(
      (f) =>
        (f.mobile ?? "")
          .replace(/\D/g, "")
          .endsWith(p.slice(-10)) ||
        (f.whatsapp ?? "")
          .replace(/\D/g, "")
          .endsWith(p.slice(-10)),
    );
    if (
      matches.length === 1 &&
      matches[0].name &&
      form.customer_name !== matches[0].name
    ) {
      setForm((s) => ({
        ...s,
        farmer_id: matches[0].id,
        customer_name: matches[0].name,
      }));
    } else if (matches.length > 1 && !form.customer_name) {
      toast.message(
        `${matches.length} farmers share this phone — please pick the name manually.`,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.customer_phone, farmerList]);
  const baseAmount = useMemo(() => {
    const q = Number(form.quantity_kg || 0);
    const r = Number(form.rate_per_kg || 0);
    return q * r;
  }, [form.quantity_kg, form.rate_per_kg]);
  const extras = Number(form.additional_charges || 0);
  const amount = Math.round((baseAmount + extras) * 100) / 100;
  const paid = useMemo(() => {
    if (form.payment_status === "paid") return amount;
    if (form.payment_status === "partial") {
      return Math.min(Number(form.amount_paid || 0), amount);
    }
    return 0;
  }, [form.payment_status, form.amount_paid, amount]);
  const pending = Math.max(0, amount - paid);
  const selectFarmer = (farmer: Farmer) => {
    setForm((current) => ({
      ...current,
      farmer_id: farmer.id,
      customer_name: farmer.name,
      customer_phone: farmer.whatsapp || farmer.mobile || "",
    }));
    setFarmerDropdownOpen(false);
    setFarmerSearch("");
  };
  // Automatically generate a receipt whenever a new entry's date or type changes.
  // The effect cleanup prevents an older, slower request from overwriting a newer selection.
  useEffect(() => {
    if (!open || form.id || !form.sort_date || form.receipt_no.trim()) return;
    let active = true;
    const requestedKind = form.kind;
    const requestedDate = form.sort_date;
    generateNextSortingReceiptNo(requestedKind, requestedDate)
      .then((receiptNo) => {
        if (!active) return;
        setForm((current) => {
          if (
            current.id ||
            current.kind !== requestedKind ||
            current.sort_date !== requestedDate ||
            current.receipt_no.trim()
          ) {
            return current;
          }
          return { ...current, receipt_no: receiptNo };
        });
      })
      .catch((error: any) => {
        if (active) toast.error(error?.message ?? "Could not generate receipt number");
      });
    return () => {
      active = false;
    };
  }, [open, form.id, form.kind, form.sort_date, form.receipt_no]);
  const save = useMutation({
    mutationFn: async () => {
      if (!form.customer_name.trim()) {
        throw new Error("Please select a farmer.");
      }
      /*
       * Important:
       * Customer must come from the registered farmer list.
       * This prevents arbitrary customer names from being saved.
       */
      const candidates = farmerList.filter(f => f.name.trim().toLowerCase() === form.customer_name.trim().toLowerCase());
      const matchingFarmer = candidates.find(f => f.id === form.farmer_id) ?? (candidates.length === 1 ? candidates[0] : null);
      if (!matchingFarmer || candidates.length !== 1) {
        throw new Error(
          "Please select a farmer from the registered farmer list.",
        );
      }
      if (!form.sort_date) {
        throw new Error("Select the date");
      }
      // New records always receive a fresh server-checked sequence at save time.
      // Existing records retain their original receipt number when edited.
      let receiptNo = form.id
        ? form.receipt_no.trim()
        : await generateNextSortingReceiptNo(form.kind, form.sort_date);
      if (!receiptNo) throw new Error("Receipt number could not be generated.");
      if (extras > 0 && !form.additional_comments.trim()) {
        throw new Error(
          "Please enter remarks for the additional charges.",
        );
      }
      if (form.payment_status === "partial") {
        const p = Number(form.amount_paid || 0);
        if (!p || p <= 0) {
          throw new Error(
            "Enter Amount Paid for partial payment",
          );
        }
        if (!Number.isFinite(p) || p >= amount) {
          throw new Error(
            "Amount Paid cannot exceed total amount",
          );
        }
      }
      // Verify uniqueness. If another user created the same number moments ago,
      // generate the next sequence and verify it once more before inserting.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const { data: existing, error: existingError } = await supabase
          .from("sorting")
          .select("id")
          .eq("receipt_no", receiptNo)
          .limit(1);
        if (existingError) throw existingError;
        const conflict = Boolean(
          existing?.length && existing[0].id !== form.id,
        );
        if (!conflict) break;
        if (form.id || attempt === 1) {
          throw new Error("This Receipt No already exists. Please try saving again.");
        }
        receiptNo = await generateNextSortingReceiptNo(form.kind, form.sort_date);
      }
      const payload = {
        receipt_no: receiptNo,
        sort_date: form.sort_date,
        // Legacy sorting records identify their customer by name.

        customer_name: matchingFarmer.name.trim(),
        customer_phone:
          form.customer_phone.trim() ||
          matchingFarmer.whatsapp ||
          matchingFarmer.mobile ||
          null,
        quantity_kg: form.quantity_kg
          ? Number(form.quantity_kg)
          : null,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        rate_per_kg: form.rate_per_kg
          ? Number(form.rate_per_kg)
          : null,
        amount,
        sacks_used_and_paid: form.sacks_used_and_paid
          ? Number(form.sacks_used_and_paid)
          : null,
        notes:
          form.kind === "grading"
            ? `${GRADING_TAG} ${form.notes ?? ""}`.trim()
            : form.notes || null,
        payment_status: form.payment_status,
        amount_paid: paid,
        pending_amount: pending,
        additional_charges: extras,
        additional_comments:
          form.additional_comments || null,
        created_by: user?.id ?? null,
      };
      if (form.id) {
        const { error } = await supabase
          .from("sorting")
          .update(payload as any)
          .eq("id", form.id);
        if (error) throw error;
        return { id: form.id, receiptNo };
      }
      const { data, error } = await supabase
        .from("sorting")
        .insert(payload as any)
        .select("id")
        .single();
      if (error) throw error;
      return { id: data.id as string, receiptNo };
    },
    onSuccess: () => {
      toast.success(
        form.kind === "grading"
          ? "Grading Entry Added Successfully"
          : "Sorting Entry Added Successfully",
      );
      qc.invalidateQueries({
        queryKey: ["sorting"],
      });
      qc.invalidateQueries({
        queryKey: ["receivables"],
      });
      qc.invalidateQueries({
        queryKey: ["dashboard"],
      });
      clearSortingDraft();
      setDraftRestored(false);
      setOpen(false);
      setForm({
        ...empty,
        kind: "sorting",
      });
      setFarmerDropdownOpen(false);
      setFarmerSearch("");
    },
    onError: (e: any) => {
      toast.error(e.message);
    },
  });
  const openNew = (
    kind: "sorting" | "grading" = "sorting",
  ) => {
    clearSortingDraft();
    setDraftRestored(false);
    setForm({
      ...empty,
      sort_date: todayIso(),
      kind,
      rate_per_kg: defaultRateForKind(kind),
      receipt_no: "",
    });
    setFarmerDropdownOpen(false);
    setFarmerSearch("");
    setOpen(true);
  };
  const openEdit = (r: Row) => {
    const savedDraft = readSortingDraft();
    if (savedDraft?.form?.id === r.id) {
      setForm(savedDraft.form);
      setDraftRestored(true);
      setOpen(true);
      return;
    }
    setDraftRestored(false);
    const existingKind = isGrading(r.notes) ? "grading" : "sorting";
    setForm({
      id: r.id,
      receipt_no: r.receipt_no ?? "",
      sort_date: r.sort_date,
      kind: existingKind,
      farmer_id: r.farmer_id ?? "",
      customer_name: r.customer_name,
      customer_phone: r.customer_phone ?? "",
      quantity_kg:
        r.quantity_kg?.toString() ?? "",
      start_time: r.start_time ?? "",
      end_time: r.end_time ?? "",
      rate_per_kg:
        r.rate_per_kg?.toString() ?? defaultRateForKind(existingKind),
      sacks_used_and_paid:
        r.sacks_used_and_paid?.toString() ?? "",
      notes: stripTag(r.notes),
      payment_status:
        (r.payment_status ?? "pending") as PaymentStatus,
      amount_paid:
        r.amount_paid
          ? String(r.amount_paid)
          : "",
      additional_charges:
        r.additional_charges
          ? String(r.additional_charges)
          : "",
      additional_comments:
        r.additional_comments ?? "",
    });
    setFarmerDropdownOpen(false);
    setFarmerSearch("");
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const hasData = Boolean(
      form.id ||
        form.receipt_no ||
        form.sort_date ||
        form.customer_name ||
        form.customer_phone ||
        form.quantity_kg ||
        form.start_time ||
        form.end_time ||
        form.sacks_used_and_paid ||
        form.notes ||
        form.amount_paid ||
        form.additional_charges ||
        form.additional_comments,
    );
    if (hasData) {
      writeSortingDraft(form);
    }
  }, [open, form]);
  useEffect(() => {
    if (open) return;
    const draft = readSortingDraft();
    if (!draft) return;
    setForm(draft.form);
    setDraftRestored(true);
    setOpen(true);
  }, []);
  const buildMsg = (receiptNo = form.receipt_no) =>
    sortingMessage({
      receipt_no: receiptNo || null,
      customer_name:
        form.customer_name || "Customer",
      quantity_kg: Number(
        form.quantity_kg || 0,
      ).toFixed(2),
      sacks:
        form.sacks_used_and_paid || null,
      rate: Number(
        form.rate_per_kg || 0,
      ).toFixed(2),
      amount: amount.toFixed(2),
      base_amount: baseAmount.toFixed(2),
      additional_charges:
        extras > 0
          ? extras.toFixed(2)
          : null,
      remarks:
        form.additional_comments ||
        form.notes ||
        null,
      date: fmtDate(form.sort_date),
      amount_paid: paid.toFixed(2),
      pending_amount:
        pending.toFixed(2),
      payment_status:
        form.payment_status,
      kind: form.kind,
    });
  const previewWa = () =>
    window.alert(buildMsg());
  const sendWa = (receiptNo = form.receipt_no) =>
    openWhatsApp(
      form.customer_phone.trim(),
      buildMsg(receiptNo),
    );
  const saveAndSend = async () => {
    try {
      const saved = await save.mutateAsync();
      sendWa(saved.receiptNo);
    } catch {
      // handled by mutation
    }
  };
  const setF = <
    K extends keyof typeof form
  >(
    k: K,
    v: (typeof form)[K],
  ) =>
    setForm((s) => ({
      ...s,
      [k]: v,
    }));
  const remarksRequired = extras > 0;
  return (
    <div className="max-w-[100rem] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Sorting & Grading
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Recent sorting & grading records — click Add New to create.
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => openNew("sorting")}
              className="h-11 rounded-2xl"
            >
              <Plus className="size-4 mr-1.5" />
              Add New Sorting Entry
            </Button>
            <Button
              onClick={() => openNew("grading")}
              variant="outline"
              className="h-11 rounded-2xl"
            >
              <Plus className="size-4 mr-1.5" />
              New Grading Entry
            </Button>
          </div>
        )}
      </div>
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <TH>Receipt #</TH>
                <TH>Date</TH>
                <TH>Customer</TH>
                <TH right>Quantity</TH>
                <TH>Start</TH>
                <TH>End</TH>
                <TH right>Rate</TH>
                <TH right>Amount</TH>
                <TH right>Paid</TH>
                <TH right>Pending</TH>
                <TH>Status</TH>
                <TH right>Sacks Used</TH>
                <TH> </TH>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && (
                <tr>
                  <td
                    colSpan={13}
                    className="p-8 text-center text-muted-foreground"
                  >
                    Loading…
                  </td>
                </tr>
              )}
              {!isLoading &&
                rows.length === 0 && (
                  <tr>
                    <td
                      colSpan={13}
                      className="p-10 text-center text-muted-foreground"
                    >
                      No sorting records yet. Click{" "}
                      <span className="font-semibold">
                        Add New Sorting Entry
                      </span>{" "}
                      to create one.
                    </td>
                  </tr>
                )}
              {rows.map((r) => (
                <tr
                  key={r.id}
                  className="hover:bg-muted/30"
                >
                  <td className="px-3 py-3 tabular-nums font-mono text-xs">
                    <div className="flex items-center gap-2">
                      <span>
                        {r.receipt_no ?? "—"}
                      </span>
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ring-1",
                          isGrading(r.notes)
                            ? "bg-blue-500/15 text-blue-700 dark:text-blue-300 ring-blue-500/30"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/30",
                        )}
                      >
                        {isGrading(r.notes)
                          ? "Grading"
                          : "Sorting"}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <div>
                      {fmtDate(r.sort_date)}
                    </div>
                    {r.updated_at && (
                      <div className="text-[10px] text-muted-foreground">
                        edited{" "}
                        {timeAgo(
                          r.updated_at,
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 font-medium">
                    <div>
                      {r.customer_name}
                    </div>
                    {r.customer_phone && (
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {r.customer_phone}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {r.quantity_kg != null
                      ? kg(r.quantity_kg)
                      : "—"}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {r.start_time
                      ? fmtTime(r.start_time)
                      : "—"}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {r.end_time
                      ? fmtTime(r.end_time)
                      : "—"}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {r.rate_per_kg != null
                      ? inr(r.rate_per_kg)
                      : "—"}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold">
                    {inr(r.amount ?? 0)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {inr(r.amount_paid ?? 0)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {inr(
                      r.pending_amount ?? 0,
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={cn(
                        "text-xs font-medium",
                        paymentStatusTone(
                          r.payment_status,
                        ),
                      )}
                    >
                      {paymentStatusLabel(
                        r.payment_status,
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {r.sacks_used_and_paid ??
                      "—"}
                  </td>
                  <td className="px-3 py-3 text-right">
                    {canWrite && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-xl"
                        onClick={() =>
                          openEdit(r)
                        }
                      >
                        <Pencil className="size-3.5 mr-1" />
                        Edit
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {/* =========================
          SORTING / GRADING DIALOG
          ========================= */}
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setOpen(true);
            return;
          }
          clearSortingDraft();
          setDraftRestored(false);
          setOpen(false);
          setFarmerDropdownOpen(false);
          setFarmerSearch("");
          setForm({
            ...empty,
            kind: "sorting",
          });
        }}
      >
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {form.id
                ? `Edit ${
                    form.kind === "grading"
                      ? "Grading"
                      : "Sorting"
                  } Entry`
                : `New ${
                    form.kind === "grading"
                      ? "Grading"
                      : "Sorting"
                  } Entry`}
            </DialogTitle>
          </DialogHeader>
          {draftRestored && (
            <div className="rounded-xl border border-brand/20 bg-brand/5 px-3 py-2 text-xs text-muted-foreground">
              Draft restored automatically.
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <F label="Receipt No (auto)" required>
              <Input
                value={form.receipt_no}
                readOnly
                placeholder={form.sort_date ? "Generating receipt number…" : "Select a date"}
                className="bg-muted/40 font-mono text-xs"
              />
              <p className="text-[10px] text-muted-foreground">
                {form.kind === "grading" ? "G" : "S"} + DDMMYY + daily sequence
              </p>
            </F>
            <F label="Date">
              <Input
                type="date"
                max={todayIso()}
                value={form.sort_date}
                onChange={(e) =>
                  setForm((current) => ({
                    ...current,
                    sort_date: e.target.value,
                    receipt_no: current.id ? current.receipt_no : "",
                  }))
                }
              />
            </F>
            <F label="Entry Type" required>
              <Select
                value={form.kind}
                onValueChange={(v) => {
                  const nextKind = v as "sorting" | "grading";
                  setForm((current) => ({
                    ...current,
                    kind: nextKind,
                    rate_per_kg: current.id
                      ? current.rate_per_kg
                      : defaultRateForKind(nextKind),
                    receipt_no: current.id ? current.receipt_no : "",
                  }));
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sorting">
                    Sorting
                  </SelectItem>
                  <SelectItem value="grading">
                    Grading
                  </SelectItem>
                </SelectContent>
              </Select>
            </F>
            {/* =========================
                FARMER SEARCH DROPDOWN
                ========================= */}
            <div className="md:col-span-2 space-y-1.5 relative">
              <Label>
                Customer Name
                <span className="text-destructive">
                  {" "}
                  *
                </span>
              </Label>
              <button
                type="button"
                className={cn(
                  "w-full min-h-10 rounded-md border bg-background px-3 py-2 text-left text-sm",
                  "flex items-center justify-between gap-2",
                  "hover:bg-muted/30 transition-colors",
                  farmerDropdownOpen &&
                    "ring-2 ring-ring",
                )}
                onClick={() => {
                  setFarmerDropdownOpen(
                    (current) => !current,
                  );
                  setFarmerSearch("");
                }}
              >
                <div className="min-w-0">
                  {selectedFarmer ? (
                    <>
                      <div className="font-medium truncate">
                        {selectedFarmer.name}
                      </div>
                      {(selectedFarmer.mobile ||
                        selectedFarmer.whatsapp) && (
                        <div className="text-[11px] text-muted-foreground truncate">
                          {selectedFarmer.whatsapp ||
                            selectedFarmer.mobile}
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="text-muted-foreground">
                      Select farmer...
                    </span>
                  )}
                </div>
                <Search className="size-4 shrink-0 text-muted-foreground" />
              </button>
              {farmerDropdownOpen && (
                <div className="absolute z-50 left-0 right-0 mt-1 rounded-xl border bg-background shadow-xl overflow-hidden">
                  <div className="p-2 border-b">
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                      <Input
                        autoFocus
                        value={farmerSearch}
                        onChange={(e) =>
                          setFarmerSearch(
                            e.target.value,
                          )
                        }
                        placeholder="Search farmer name or phone..."
                        className="pl-9"
                      />
                    </div>
                  </div>
                  <div className="max-h-64 overflow-y-auto">
                    {filteredFarmers.length ===
                      0 && (
                      <div className="p-4 text-sm text-center text-muted-foreground">
                        No registered farmer found.
                      </div>
                    )}
                    {filteredFarmers.map(
                      (farmer) => {
                        const isSelected =
                          selectedFarmer?.id ===
                          farmer.id;
                        return (
                          <button
                            key={farmer.id}
                            type="button"
                            className={cn(
                              "w-full px-3 py-2.5 text-left hover:bg-muted/60 flex items-center gap-3",
                              isSelected &&
                                "bg-muted",
                            )}
                            onClick={() =>
                              selectFarmer(
                                farmer,
                              )
                            }
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-medium truncate">
                                {farmer.name}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {farmer.whatsapp ||
                                  farmer.mobile ||
                                  "No phone number"}
                              </div>
                            </div>
                            {isSelected && (
                              <Check className="size-4 text-primary shrink-0" />
                            )}
                          </button>
                        );
                      },
                    )}
                  </div>
                  <div className="border-t p-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full rounded-xl"
                      onClick={() => {
                        // Preserve the current Sorting form before leaving this page.
                        // The Farmers page will return here after the new farmer is saved.
                        writeSortingDraft(form);
                        setFarmerDropdownOpen(false);
                        setFarmerSearch("");
                        setOpen(false);
                        // Open the Farmers page in the existing app flow.
                        // The sorting draft has already been saved above, so the
                        // Farmers page can return to Sorting after the farmer is saved.
                        window.location.assign("/farmers?new=true&from=sorting");
                      }}
                    >
                      <Plus className="size-4 mr-2" />
                      Add New Farmer
                    </Button>
                  </div>
                </div>
              )}
              {!selectedFarmer &&
                form.customer_name && (
                  <p className="text-xs text-destructive">
                    Please select a registered
                    farmer from the list.
                  </p>
                )}
            </div>
            <F label="Customer Phone (WhatsApp)">
              <Input
                type="tel"
                inputMode="tel"
                placeholder="10-digit number"
                value={form.customer_phone}
                readOnly={Boolean(
                  selectedFarmer,
                )}
                onChange={(e) =>
                  setF(
                    "customer_phone",
                    e.target.value,
                  )
                }
                className={cn(
                  selectedFarmer &&
                    "bg-muted/40 cursor-not-allowed",
                )}
              />
            </F>
            <F label="Quantity (kg)">
              <Input
                type="number"
                step="0.01"
                className="tabular-nums"
                value={form.quantity_kg}
                onChange={(e) =>
                  setF(
                    "quantity_kg",
                    e.target.value,
                  )
                }
              />
            </F>
            <F label="Start Time">
              <Input
                type="time"
                value={form.start_time}
                onChange={(e) =>
                  setF(
                    "start_time",
                    e.target.value,
                  )
                }
              />
            </F>
            <F label="End Time">
              <Input
                type="time"
                value={form.end_time}
                onChange={(e) =>
                  setF(
                    "end_time",
                    e.target.value,
                  )
                }
              />
            </F>
            <F label="Rate per Kg (₹)">
              <Input
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                className="tabular-nums"
                value={form.rate_per_kg}
                onChange={(e) =>
                  setF(
                    "rate_per_kg",
                    e.target.value,
                  )
                }
              />
              {form.kind === "grading" && (
                <p className="text-[10px] text-muted-foreground">
                  Default grading charge: ₹4/kg. Amount updates automatically from quantity × rate.
                </p>
              )}
            </F>
            <F label="Amount (auto)">
              <Input
                readOnly
                value={
                  amount
                    ? inr(amount)
                    : ""
                }
                className="bg-muted/40 tabular-nums"
              />
            </F>
            <F label="Sacks Used">
              <Input
                type="number"
                min="0"
                value={
                  form.sacks_used_and_paid
                }
                onChange={(e) =>
                  setF(
                    "sacks_used_and_paid",
                    e.target.value,
                  )
                }
              />
            </F>
            <F label="Payment Status">
              <Select
                value={form.payment_status}
                onValueChange={(v) =>
                  setF(
                    "payment_status",
                    v as PaymentStatus,
                  )
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_STATUS_OPTIONS.map(
                    (o) => (
                      <SelectItem
                        key={o.value}
                        value={o.value}
                      >
                        {o.label}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            </F>
            {form.payment_status ===
              "partial" && (
              <F
                label="Amount Paid (₹)"
                required
              >
                <Input
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  className="tabular-nums"
                  value={form.amount_paid}
                  onChange={(e) =>
                    setF(
                      "amount_paid",
                      e.target.value,
                    )
                  }
                  placeholder="e.g. 500"
                />
              </F>
            )}
            <F label="Additional Charges (₹)">
              <Input
                type="number"
                step="0.01"
                min="0"
                className="tabular-nums"
                value={
                  form.additional_charges
                }
                onChange={(e) =>
                  setF(
                    "additional_charges",
                    e.target.value,
                  )
                }
                placeholder="Optional"
              />
            </F>
            <div className="md:col-span-2">
              <F
                label={`Remarks${
                  remarksRequired
                    ? " (required for additional charges)"
                    : ""
                }`}
                required={
                  remarksRequired
                }
              >
                <Input
                  value={
                    form.additional_comments
                  }
                  onChange={(e) =>
                    setF(
                      "additional_comments",
                      e.target.value,
                    )
                  }
                  placeholder={
                    remarksRequired
                      ? "Reason for the additional charges"
                      : "Optional"
                  }
                />
              </F>
            </div>
            <div className="md:col-span-3 rounded-xl border border-border/60 bg-muted/30 px-4 py-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span className="text-muted-foreground">
                Base:{" "}
                <span className="font-semibold text-foreground tabular-nums">
                  {inr(baseAmount)}
                </span>
              </span>
              <span className="text-muted-foreground">
                Extras:{" "}
                <span className="font-semibold text-foreground tabular-nums">
                  {inr(extras)}
                </span>
              </span>
              <span className="text-muted-foreground">
                Total:{" "}
                <span className="font-semibold text-foreground tabular-nums">
                  {inr(amount)}
                </span>
              </span>
              <span className="text-muted-foreground">
                Paid:{" "}
                <span className="font-semibold text-foreground tabular-nums">
                  {inr(paid)}
                </span>
              </span>
              <span className="text-muted-foreground">
                Pending:{" "}
                <span className="font-semibold text-foreground tabular-nums">
                  {inr(pending)}
                </span>
              </span>
            </div>
            <div className="md:col-span-3">
              <F label="Notes">
                <Textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) =>
                    setF(
                      "notes",
                      e.target.value,
                    )
                  }
                />
              </F>
            </div>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            {draftRestored && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  clearSortingDraft();
                  setDraftRestored(false);
                  setForm({
                    ...empty,
                    kind: form.kind,
                  });
                }}
              >
                Discard Draft
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={previewWa}
            >
              <Eye className="size-4 mr-1.5" />
              Preview
            </Button>
            <ConfirmSave
              variant="outline"
              disabled={
                save.isPending ||
                !selectedFarmer
              }
              onConfirm={saveAndSend}
              title="Save & send WhatsApp?"
              description="Please confirm the details before saving. This will write the record and open WhatsApp."
              trigger={
                <>
                  <MessageCircle className="size-4 mr-1.5" />
                  Save & Send WhatsApp
                </>
              }
            />
            <ConfirmSave
              disabled={
                save.isPending ||
                !selectedFarmer
              }
              onConfirm={() =>
                save.mutate()
              }
              title={
                form.id
                  ? "Update this entry?"
                  : "Save this entry?"
              }
              description="Please review the details before saving. This will write the entry to the database."
              trigger={
                <>
                  <Save className="size-4 mr-1.5" />
                  {save.isPending
                    ? "Saving…"
                    : form.id
                      ? "Update"
                      : "Save"}
                </>
              }
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function TH({
  children,
  right,
}: {
  children: React.ReactNode;
  right?: boolean;
}) {
  return (
    <th
      className={`px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap ${
        right ? "text-right" : ""
      }`}
    >
      {children}
    </th>
  );
}
function F({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label>
        {label}
        {required && (
          <span className="text-destructive">
            {" "}
            *
          </span>
        )}
      </Label>
      {children}
    </div>
  );
}
