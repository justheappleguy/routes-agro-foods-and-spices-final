import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  listCollectionFarmers, listCollectionFarms, getCurrentCollectionFarmer,
  getApprovedWarehousePurchaseIds, getRecentCollections,
} from "@/lib/purchase.functions";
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
import { Search, Save, MessageCircle, Check, Plus, Pencil, Trash2, Users, ArrowLeft, Sparkles, Eye } from "lucide-react";
import { StatusBadge, computeCollectionStatus, dispatchDatesLabel } from "@/lib/order-status";
import { toast } from "sonner";
import { inr, kg, fmtDate, todayIso } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { openWhatsApp, collectionMessage } from "@/lib/whatsapp";
import { paymentStatusLabel, paymentStatusTone, type PaymentStatus } from "@/lib/payment-status";
import { historicalOpeningBalance } from "@/lib/advance-accounting";
import { cn } from "@/lib/utils";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";

export const Route = createFileRoute("/_authenticated/purchase")({
  component: PurchaseEntryPage,
});

type Farmer = {
  id: string;
  name: string;
  mobile: string;
  whatsapp: string | null;
  district: string | null;
  default_rate_per_kg?: number | null;
};


async function fetchAllChunked<T = any>(buildQuery: (from: number, to: number) => any): Promise<T[]> {
  const chunkSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += chunkSize) {
    const to = from + chunkSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < chunkSize) break;
  }
  return rows;
}

const num = (v: string | number | undefined) => {
  const n = Number(v ?? 0);
  return isNaN(n) ? 0 : n;
};

const DEFAULT_TRANSPORT_RATE = 1;

const emptyForm = {
  purchase_date: todayIso(),
  farm_id: "",
  bags: "",
  raw_qty_kg: "",
  rate: "0",
  used_transportation: "no",
  transport_rate: String(DEFAULT_TRANSPORT_RATE),
  payment_status: "pending" as PaymentStatus,
  amount_paid: "",
  additional_charges: "",
  additional_comments: "",
  remarks: "",
};



type CollectionDisplayStatus =
  | "in_process"
  | "process_completed"
  | "waiting_for_dispatch"
  | "dispatched";

const getCollectionDisplayStatus = (
  row: any,
  isInGodown: boolean,
): CollectionDisplayStatus => {
  if (row?.dispatch_status === "dispatched") return "dispatched";

  const dryingCompleted = Boolean(
    row?.drying_date &&
    row?.polishing_date &&
    row?.dry_qty_kg != null &&
    Number(row.dry_qty_kg) > 0,
  );

  if (dryingCompleted && isInGodown) return "waiting_for_dispatch";
  if (dryingCompleted) return "process_completed";

  return "in_process";
};

const COLLECTION_DISPLAY_STATUS_LABEL: Record<CollectionDisplayStatus, string> = {
  in_process: "In Process, Waiting for Drying & Polishing",
  process_completed: "Process Completed",
  waiting_for_dispatch: "Waiting for Dispatch",
  dispatched: "Dispatched",
};

const COLLECTION_DISPLAY_STATUS_CLASS: Record<CollectionDisplayStatus, string> = {
  in_process:
    "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/20",
  process_completed:
    "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20",
  waiting_for_dispatch:
    "bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20",
  dispatched:
    "bg-brand/10 text-brand border border-brand/20",
};

const CollectionDisplayBadge = ({
  status,
}: {
  status: CollectionDisplayStatus;
}) => (
  <span
    className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[9px] leading-3 font-medium whitespace-nowrap ${COLLECTION_DISPLAY_STATUS_CLASS[status]}`}
  >
    {COLLECTION_DISPLAY_STATUS_LABEL[status]}
  </span>
);

function PurchaseEntryPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user, canWrite } = useAuth();

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"farmer" | "details">("farmer");
  const [farmer, setFarmer] = useState<Farmer | null>(null);
  const [farmerSearch, setFarmerSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...emptyForm, purchase_date: todayIso() });
  const [viewing, setViewing] = useState<any | null>(null);
  const [recentPage, setRecentPage] = useState(0);
  const [recentSearch, setRecentSearch] = useState("");
  useEffect(() => {
  setRecentPage(0);
}, [recentSearch]);

  const RECENT_PAGE_SIZE = 50;

  // Transportation confirmation before saving
  const [transportDialogOpen, setTransportDialogOpen] = useState(false);
  const [transportChoice, setTransportChoice] = useState<"yes" | "no">("no");
  const [transportRateDraft, setTransportRateDraft] = useState(
    String(DEFAULT_TRANSPORT_RATE),
  );
  const [pendingSaveAction, setPendingSaveAction] = useState<
    "save" | "send" | "preview" | null
  >(null);
  const [transportApplyToken, setTransportApplyToken] = useState(0);

  const { data: farmers = [], isLoading: farmersLoading } = useQuery({
    queryKey: ["farmers", "all"],
    queryFn: () => listCollectionFarmers() as Promise<Farmer[]>,
  });

  const { data: farms = [] } = useQuery({
    queryKey: ["farms", farmer?.id],
    enabled: !!farmer?.id,
    queryFn: () => listCollectionFarms({ data: { farmerId: farmer!.id } }),
  });

  // A farmer with zero or one farm is treated as a single default farm — no picker.
  const multiFarm = farms.length > 1;
  const selectedFarm = useMemo(
    () => farms.find((f) => f.id === form.farm_id) ?? (farms.length === 1 ? farms[0] : null),
    [farms, form.farm_id],
  );

  const filteredFarmers = useMemo(() => {
    const s = farmerSearch.trim().toLowerCase();
    if (!s) return farmers;
    return farmers.filter((f) =>
      f.name.toLowerCase().includes(s) ||
      f.mobile.includes(s) ||
      (f.whatsapp ?? "").toLowerCase().includes(s) ||
      (f.district ?? "").toLowerCase().includes(s),
    );
  }, [farmers, farmerSearch]);

  const calc = useMemo(() => {
    const qty = num(form.raw_qty_kg);
    const rate = num(form.rate);
    const subtotal = qty * rate;
    const extras = num(form.additional_charges);
    const transportRate = num(form.transport_rate);
    // Transportation Charge = Raw Quantity × Rate per kg
    const transport = form.used_transportation === "yes" ? qty * transportRate : 0;
    const total = subtotal + extras + transport;
    let paid = 0;
    if (form.payment_status === "paid") paid = total;
    else if (form.payment_status === "partial") paid = Math.min(num(form.amount_paid), total);
    const pending = Math.max(0, total - paid);
    return { subtotal, extras, transportRate, transport, total, paid, pending };
  }, [form.raw_qty_kg, form.rate, form.payment_status, form.amount_paid, form.additional_charges, form.used_transportation, form.transport_rate]);

  useEffect(() => {
    if (form.payment_status === "paid") {
      const t = num(form.raw_qty_kg) * num(form.rate);
      setForm((s) => ({ ...s, amount_paid: t ? t.toFixed(2) : "" }));
    } else if (form.payment_status === "pending") {
      setForm((s) => ({ ...s, amount_paid: "" }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.payment_status]);

  // Farm-specific transportation rate auto-loads (still editable).
  useEffect(() => {
    if (editingId) return;
    const fee = selectedFarm?.transportation_fee ?? DEFAULT_TRANSPORT_RATE;
    setForm((s) => ({ ...s, transport_rate: String(fee) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFarm?.id, farms.length]);


 const { data: recentResult = { rows: [], total: 0 }, isLoading: recentLoading } = useQuery({
  queryKey: ["purchases", "recent", recentPage, recentSearch],
  queryFn: async () => {
    const from = recentPage * RECENT_PAGE_SIZE;
    const to = from + RECENT_PAGE_SIZE - 1;
    const search = recentSearch.trim();

    let farmerIds: string[] = [];

    if (search) {
      const { data: farmerMatches, error: farmerError } = await supabase
        .from("farmers")
        .select("id")
        .ilike("name", `%${search}%`);

      if (farmerError) throw farmerError;

      farmerIds = (farmerMatches ?? []).map((f) => f.id);
    }

    let query = db.from("purchases")
      .select(
        "id,order_no,receipt_no,purchase_date,bags,sacks_count,total_sacks_used,dry_sacks_count,raw_qty_kg,rate,gross_amount,amount_paid,pending_amount,payment_status,used_transportation,dispatch_status,dispatch_type,dispatch_date,dry_qty_kg,dispatched_qty_kg,polishing_date,drying_date,collection_status,additional_charges,additional_comments,remarks,farmer_id,farm_id,farm_name_snapshot,transportation_rate_used,transportation_amount,collection_charge,transport_fee_per_kg,updated_at,farm:farms(name,location),farmer:farmers(id,name,mobile,whatsapp,district)",
        { count: "exact" },
      )
      .order("created_at", { ascending: false });

    if (search) {
      const conditions = [
        `order_no.ilike.%${search}%`,
        `receipt_no.ilike.%${search}%`,
        `farm_name_snapshot.ilike.%${search}%`,
      ];

      if (farmerIds.length > 0) {
        conditions.push(`farmer_id.in.(${farmerIds.join(",")})`);
      }

      query = query.or(conditions.join(","));
    }

    const { data, error, count } = await query.range(from, to);

    if (error) throw error;

    return {
      rows: (data ?? []) as any[],
      total: count ?? (data?.length ?? 0),
    };
  },
});

  const recentEntries = recentResult.rows;
  const recentTotal = recentResult.total;
  const recentPageCount = Math.max(1, Math.ceil(recentTotal / RECENT_PAGE_SIZE));
  const recentStart = recentTotal === 0 ? 0 : recentPage * RECENT_PAGE_SIZE + 1;
  const recentEnd = Math.min((recentPage + 1) * RECENT_PAGE_SIZE, recentTotal);

  useEffect(() => {
    if (recentPage > 0 && recentPage >= recentPageCount) {
      setRecentPage(recentPageCount - 1);
    }
  }, [recentPage, recentPageCount]);

  useRealtimeInvalidate(
    ["purchases", "warehouse_lots", "warehouse_lot_dispatches"],
    [["purchases"], ["warehouse_lots"]],
    { pollMs: 1_500 },
  );

  const { data: godownPurchaseIds } = useQuery({
    queryKey: ["warehouse_lots", "approved-ids"],
    queryFn: () => getRecentCollections({ data: { page: recentPage, pageSize: RECENT_PAGE_SIZE, search: recentSearch } }),rt { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  listCollectionFarmers, listCollectionFarms, getCurrentCollectionFarmer,
  getApprovedWarehousePurchaseIds, getRecentCollections,
} from "@/lib/purchase.functions";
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
import { Search, Save, MessageCircle, Check, Plus, Pencil, Trash2, Users, ArrowLeft, Sparkles, Eye } from "lucide-react";
import { StatusBadge, computeCollectionStatus, dispatchDatesLabel } from "@/lib/order-status";
import { toast } from "sonner";
import { inr, kg, fmtDate, todayIso } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { openWhatsApp, collectionMessage } from "@/lib/whatsapp";
import { paymentStatusLabel, paymentStatusTone, type PaymentStatus } from "@/lib/payment-status";
import { historicalOpeningBalance } from "@/lib/advance-accounting";
import { cn } from "@/lib/utils";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";

export const Route = createFileRoute("/_authenticated/purchase")({
  component: PurchaseEntryPage,
});

type Farmer = {
  id: string;
  name: string;
  mobile: string;
  whatsapp: string | null;
  district: string | null;
  default_rate_per_kg?: number | null;
};


async function fetchAllChunked<T = any>(buildQuery: (from: number, to: number) => any): Promise<T[]> {
  const chunkSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += chunkSize) {
    const to = from + chunkSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < chunkSize) break;
  }
  return rows;
}

const num = (v: string | number | undefined) => {
  const n = Number(v ?? 0);
  return isNaN(n) ? 0 : n;
};

const DEFAULT_TRANSPORT_RATE = 1;

const emptyForm = {
  purchase_date: todayIso(),
  farm_id: "",
  bags: "",
  raw_qty_kg: "",
  rate: "0",
  used_transportation: "no",
  transport_rate: String(DEFAULT_TRANSPORT_RATE),
  payment_status: "pending" as PaymentStatus,
  amount_paid: "",
  additional_charges: "",
  additional_comments: "",
  remarks: "",
};



type CollectionDisplayStatus =
  | "in_process"
  | "process_completed"
  | "waiting_for_dispatch"
  | "dispatched";

const getCollectionDisplayStatus = (
  row: any,
  isInGodown: boolean,
): CollectionDisplayStatus => {
  if (row?.dispatch_status === "dispatched") return "dispatched";

  const dryingCompleted = Boolean(
    row?.drying_date &&
    row?.polishing_date &&
    row?.dry_qty_kg != null &&
    Number(row.dry_qty_kg) > 0,
  );

  if (dryingCompleted && isInGodown) return "waiting_for_dispatch";
  if (dryingCompleted) return "process_completed";

  return "in_process";
};

const COLLECTION_DISPLAY_STATUS_LABEL: Record<CollectionDisplayStatus, string> = {
  in_process: "In Process, Waiting for Drying & Polishing",
  process_completed: "Process Completed",
  waiting_for_dispatch: "Waiting for Dispatch",
  dispatched: "Dispatched",
};

const COLLECTION_DISPLAY_STATUS_CLASS: Record<CollectionDisplayStatus, string> = {
  in_process:
    "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/20",
  process_completed:
    "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20",
  waiting_for_dispatch:
    "bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20",
  dispatched:
    "bg-brand/10 text-brand border border-brand/20",
};

const CollectionDisplayBadge = ({
  status,
}: {
  status: CollectionDisplayStatus;
}) => (
  <span
    className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[9px] leading-3 font-medium whitespace-nowrap ${COLLECTION_DISPLAY_STATUS_CLASS[status]}`}
  >
    {COLLECTION_DISPLAY_STATUS_LABEL[status]}
  </span>
);

function PurchaseEntryPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user, canWrite } = useAuth();

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"farmer" | "details">("farmer");
  const [farmer, setFarmer] = useState<Farmer | null>(null);
  const [farmerSearch, setFarmerSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...emptyForm, purchase_date: todayIso() });
  const [viewing, setViewing] = useState<any | null>(null);
  const [recentPage, setRecentPage] = useState(0);
  const [recentSearch, setRecentSearch] = useState("");
  useEffect(() => {
  setRecentPage(0);
}, [recentSearch]);

  const RECENT_PAGE_SIZE = 50;

  // Transportation confirmation before saving
  const [transportDialogOpen, setTransportDialogOpen] = useState(false);
  const [transportChoice, setTransportChoice] = useState<"yes" | "no">("no");
  const [transportRateDraft, setTransportRateDraft] = useState(
    String(DEFAULT_TRANSPORT_RATE),
  );
  const [pendingSaveAction, setPendingSaveAction] = useState<
    "save" | "send" | "preview" | null
  >(null);
  const [transportApplyToken, setTransportApplyToken] = useState(0);

  const { data: farmers = [], isLoading: farmersLoading } = useQuery({
    queryKey: ["farmers", "all"],
    queryFn: () => listCollectionFarmers() as Promise<Farmer[]>,
  });

  const { data: farms = [] } = useQuery({
    queryKey: ["farms", farmer?.id],
    enabled: !!farmer?.id,
    queryFn: () => listCollectionFarms({ data: { farmerId: farmer!.id } }),
  });

  // A farmer with zero or one farm is treated as a single default farm — no picker.
  const multiFarm = farms.length > 1;
  const selectedFarm = useMemo(
    () => farms.find((f) => f.id === form.farm_id) ?? (farms.length === 1 ? farms[0] : null),
    [farms, form.farm_id],
  );

  const filteredFarmers = useMemo(() => {
    const s = farmerSearch.trim().toLowerCase();
    if (!s) return farmers;
    return farmers.filter((f) =>
      f.name.toLowerCase().includes(s) ||
      f.mobile.includes(s) ||
      (f.whatsapp ?? "").toLowerCase().includes(s) ||
      (f.district ?? "").toLowerCase().includes(s),
    );
  }, [farmers, farmerSearch]);

  const calc = useMemo(() => {
    const qty = num(form.raw_qty_kg);
    const rate = num(form.rate);
    const subtotal = qty * rate;
    const extras = num(form.additional_charges);
    const transportRate = num(form.transport_rate);
    // Transportation Charge = Raw Quantity × Rate per kg
    const transport = form.used_transportation === "yes" ? qty * transportRate : 0;
    const total = subtotal + extras + transport;
    let paid = 0;
    if (form.payment_status === "paid") paid = total;
    else if (form.payment_status === "partial") paid = Math.min(num(form.amount_paid), total);
    const pending = Math.max(0, total - paid);
    return { subtotal, extras, transportRate, transport, total, paid, pending };
  }, [form.raw_qty_kg, form.rate, form.payment_status, form.amount_paid, form.additional_charges, form.used_transportation, form.transport_rate]);

  useEffect(() => {
    if (form.payment_status === "paid") {
      const t = num(form.raw_qty_kg) * num(form.rate);
      setForm((s) => ({ ...s, amount_paid: t ? t.toFixed(2) : "" }));
    } else if (form.payment_status === "pending") {
      setForm((s) => ({ ...s, amount_paid: "" }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.payment_status]);

  // Farm-specific transportation rate auto-loads (still editable).
  useEffect(() => {
    if (editingId) return;
    const fee = selectedFarm?.transportation_fee ?? DEFAULT_TRANSPORT_RATE;
    setForm((s) => ({ ...s, transport_rate: String(fee) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFarm?.id, farms.length]);


 const { data: recentResult = { rows: [], total: 0 }, isLoading: recentLoading } = useQuery({
  queryKey: ["purchases", "recent", recentPage, recentSearch],
  queryFn: async () => {
    const from = recentPage * RECENT_PAGE_SIZE;
    const to = from + RECENT_PAGE_SIZE - 1;
    const search = recentSearch.trim();

    let farmerIds: string[] = [];

    if (search) {
      const { data: farmerMatches, error: farmerError } = await supabase
        .from("farmers")
        .select("id")
        .ilike("name", `%${search}%`);

      if (farmerError) throw farmerError;

      farmerIds = (farmerMatches ?? []).map((f) => f.id);
    }

    let query = db.from("purchases")
      .select(
        "id,order_no,receipt_no,purchase_date,bags,sacks_count,total_sacks_used,dry_sacks_count,raw_qty_kg,rate,gross_amount,amount_paid,pending_amount,payment_status,used_transportation,dispatch_status,dispatch_type,dispatch_date,dry_qty_kg,dispatched_qty_kg,polishing_date,drying_date,collection_status,additional_charges,additional_comments,remarks,farmer_id,farm_id,farm_name_snapshot,transportation_rate_used,transportation_amount,collection_charge,transport_fee_per_kg,updated_at,farm:farms(name,location),farmer:farmers(id,name,mobile,whatsapp,district)",
        { count: "exact" },
      )
      .order("created_at", { ascending: false });

    if (search) {
      const conditions = [
        `order_no.ilike.%${search}%`,
        `receipt_no.ilike.%${search}%`,
        `farm_name_snapshot.ilike.%${search}%`,
      ];

      if (farmerIds.length > 0) {
        conditions.push(`farmer_id.in.(${farmerIds.join(",")})`);
      }

      query = query.or(conditions.join(","));
    }

    const { data, error, count } = await query.range(from, to);

    if (error) throw error;

    return {
      rows: (data ?? []) as any[],
      total: count ?? (data?.length ?? 0),
    };
  },
});

  const recentEntries = recentResult.rows;
  const recentTotal = recentResult.total;
  const recentPageCount = Math.max(1, Math.ceil(recentTotal / RECENT_PAGE_SIZE));
  const recentStart = recentTotal === 0 ? 0 : recentPage * RECENT_PAGE_SIZE + 1;
  const recentEnd = Math.min((recentPage + 1) * RECENT_PAGE_SIZE, recentTotal);

  useEffect(() => {
    if (recentPage > 0 && recentPage >= recentPageCount) {
      setRecentPage(recentPageCount - 1);
    }
  }, [recentPage, recentPageCount]);

  useRealtimeInvalidate(
    ["purchases", "warehouse_lots", "warehouse_lot_dispatches"],
    [["purchases"], ["warehouse_lots"]],
    { pollMs: 1_500 },
  );

  const { data: godownPurchaseIds } = useQuery({
    queryKey: ["warehouse_lots", "approved-ids"],
    queryFn: async () => new Set<string>(await getApprovedWarehousePurchaseIds()),
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!farmer) throw new Error("Select a farmer first");
      if (!form.purchase_date) throw new Error("Select the collection date");
      const qty = num(form.raw_qty_kg);
      if (!qty) throw new Error("Enter Raw Quantity");
      const bags = Number(form.bags);
      if (!Number.isFinite(bags) || bags < 0) throw new Error("Enter a valid No. of Bags");
      if (multiFarm && !form.farm_id) throw new Error("Select the farm for this collection");
      if (num(form.additional_charges) > 0 && !form.additional_comments.trim() && !form.remarks.trim()) {
        throw new Error("Please enter remarks for the additional charges.");
      }

      // Existing behaviour for editing is preserved. Advance is consumed only
      // when a NEW stock/purchase record is created.
      let paidForPurchase = calc.paid;
      let pendingForPurchase = calc.pending;
      let statusForPurchase: PaymentStatus = editingId ? form.payment_status : "pending";
      let advanceAdjusted = 0;

      if (editingId) {
        if (form.payment_status === "partial") {
          const paid = num(form.amount_paid);
          if (!paid || paid <= 0) throw new Error("Enter Amount Paid for partial payment");
          if (paid > calc.total) throw new Error("Amount Paid cannot exceed total amount");
        }
      } else {
        /*
         * IMPORTANT: A negative farmer balance means the farmer has already
         * received an advance. New stock must consume that advance first.
         *
         * We calculate the farmer's balance BEFORE this purchase is inserted,
         * using the same accounting convention as the Farmers page:
         * previous/opening balance + earlier purchases - earlier payments.
         */
        const [{ data: farmerRow, error: farmerError }, { data: farmRows, error: farmError }] = await Promise.all([
          supabase.from("farmers").select("previous_balance,previous_balance_original").eq("id", farmer.id).single(),
          (supabase.from("farms") as any)
            .select("opening_balance,opening_balance_original,opening_balance_paid")
            .eq("farmer_id", farmer.id),
        ]);

        if (farmerError) throw farmerError;
        if (farmError) throw farmError;

        const [priorPurchases, priorPayments] = await Promise.all([
          fetchAllChunked<any>((from, to) =>
            supabase.from("purchases")
              .select("gross_amount")
              .eq("farmer_id", farmer.id)
              .lte("purchase_date", form.purchase_date)
              .range(from, to),
          ),
          fetchAllChunked<any>((from, to) =>
            supabase.from("payments")
              .select("amount,direction,payment_date")
              .eq("farmer_id", farmer.id)
              .eq("direction", "out")
              .lte("payment_date", form.purchase_date)
              .range(from, to),
          ),
        ]);

        const originalPrevious = historicalOpeningBalance({
          farmerPreviousOriginal:
            (farmerRow as any)?.previous_balance_original != null
              ? Number((farmerRow as any).previous_balance_original)
              : Number((farmerRow as any)?.previous_balance ?? 0),
          farmerPreviousFallback: Number((farmerRow as any)?.previous_balance ?? 0),
          farms: farmRows ?? [],
        });

        const purchaseTotalBefore = priorPurchases.reduce(
          (sum: number, row: any) => sum + Math.max(0, Number(row.gross_amount ?? 0)),
          0,
        );

        const paymentsOutBefore = priorPayments.reduce(
          (sum: number, row: any) => sum + Math.max(0, Number(row.amount ?? 0)),
          0,
        );

        const balanceBeforePurchase =
          originalPrevious +
          purchaseTotalBefore -
          paymentsOutBefore;

        const availableAdvance = Math.max(0, -balanceBeforePurchase);
        advanceAdjusted = Math.min(availableAdvance, calc.total);

        // Cash entered by the user is applied AFTER the existing advance.
        let requestedCash = 0;
        if (form.payment_status === "paid") {
          requestedCash = calc.total;
        } else if (form.payment_status === "partial") {
          requestedCash = num(form.amount_paid);
          if (!requestedCash || requestedCash <= 0) {
            throw new Error("Enter Amount Paid for partial payment");
          }
        }

        const cashApplied = Math.min(
          requestedCash,
          Math.max(0, calc.total - advanceAdjusted),
        );

        paidForPurchase = Math.min(
          calc.total,
          advanceAdjusted + cashApplied,
        );
        pendingForPurchase = Math.max(
          0,
          calc.total - paidForPurchase,
        );

        statusForPurchase =
          pendingForPurchase <= 0.005
            ? "paid"
            : paidForPurchase > 0
              ? "partial"
              : "pending";

        if (advanceAdjusted > 0) {
          toast.info(
            `₹${advanceAdjusted.toFixed(2)} adjusted from previous balance / advance. Previous Balance remains unchanged.`,
          );
        }
      }

      const payload: any = {
        purchase_date: form.purchase_date,
        farmer_id: farmer.id,
        farm_id: form.farm_id || (farms.length === 1 ? farms[0].id : null),
        // Snapshot so history stays accurate if the farm is renamed later.
        farm_name_snapshot: multiFarm ? (selectedFarm?.name ?? null) : null,
        product_id: null,
        bags: Math.round(bags),
        gross_weight: qty,
        net_weight: qty,
        rate: num(form.rate),
        gross_amount: calc.total,
        final_amount: calc.total,
        used_transportation: form.used_transportation === "yes",
        collection_charge: calc.transport,
        transportation_amount: calc.transport,
        transportation_rate_used: calc.transportRate,
        transport_fee_per_kg: calc.transportRate,

        // For a NEW purchase, advance-adjusted value is included in amount_paid.
        // No separate payment ledger row is created, preventing double counting.
        payment_status: statusForPurchase,
        amount_paid: paidForPurchase,
        pending_amount: pendingForPurchase,
        advance_adjusted_amount: editingId ? undefined : advanceAdjusted,
        additional_charges: calc.extras,
        additional_comments: form.additional_comments || null,
        remarks: form.remarks || null,
        raw_qty_kg: qty,
      };

      if (editingId) {
        delete payload.advance_adjusted_amount;

        // Keep the saved drying ratio consistent when the collection's raw kg
        // changes after drying/polishing has already been completed. Dry kg is
        // the actual processed weight, so it is preserved rather than guessed.
        const { data: existingPurchase, error: existingPurchaseError } =
          await (db.from("purchases") as any)
            .select("dry_qty_kg")
            .eq("id", editingId)
            .single();
        if (existingPurchaseError) throw existingPurchaseError;
        const existingDryQty = Number(existingPurchase?.dry_qty_kg ?? 0);
        if (existingDryQty > 0) {
          payload.drying_ratio = qty / existingDryQty;
        }

        const { data, error } = await db.from("purchases").update(payload).eq("id", editingId).select("id").single();
        if (error) throw error;
        return data.id as string;
      }

      payload.staff_id = user?.id;
      payload.collection_status = "in_process";
      const { data, error } = await db.from("purchases").insert(payload).select("id").single();
      if (error) throw error;
      return data.id as string;
    },
    onSuccess: async (id: string) => {
      const wasEditing = Boolean(editingId);
      let warehouseSyncFailed = false;

      // Rebuild eligible, not-yet-finalized automatic warehouse lots from the
      // updated purchase rows. The database function intentionally preserves
      // approved/released lots and their finalized warehouse accounting.
      if (wasEditing) {
        try {
          const { error: syncError } = await (supabase as any).rpc("sync_warehouse_lots");
          if (syncError) {
            warehouseSyncFailed = true;
            console.error("[Collection Entry] Warehouse lot recalculation failed:", syncError);
          }
        } catch (syncError) {
          warehouseSyncFailed = true;
          console.error("[Collection Entry] Warehouse lot recalculation failed:", syncError);
        }
      }

      if (wasEditing && warehouseSyncFailed) {
        toast.info("Collection updated. Automatic warehouse lots could not be recalculated; please verify the warehouse totals.");
      } else {
        toast.success(wasEditing ? "Collection updated" : "Collection saved");
      }

      // Keep the record id so a follow-up action updates instead of inserting again.
      setEditingId(id);

      if (wasEditing) {
        // A purchase is the source record for History, Drying & Polishing,
        // Payments, Farmers, Sacks, Warehouse Stock and report views. Invalidate
        // the entire cache after edits so active pages refetch now and inactive
        // pages refetch the next time they are opened.
        await qc.invalidateQueries();
      } else {
        // Preserve the original refresh behaviour for new collection entries.
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["purchases"] }),
          qc.invalidateQueries({ queryKey: ["receivables"] }),
          qc.invalidateQueries({ queryKey: ["dashboard"] }),
        ]);
      }
    },
    onError: (e: any) => toast.error(e.message),
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("purchases").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Entry deleted");
      qc.invalidateQueries({ queryKey: ["purchases"] });
      qc.invalidateQueries({ queryKey: ["receivables"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const sendWhatsApp = (f: Farmer | null = farmer, data = form, computed = calc, extra?: { order_no?: string | null; drying_ratio?: string | number | null }) => {
    if (!f) { toast.error("Select a farmer"); return; }
    const phone = f.whatsapp || f.mobile;
    if (!phone) { toast.error("Farmer has no WhatsApp number"); return; }
    openWhatsApp(phone, collectionMessage({
      order_no: extra?.order_no ?? null,
      farmer_name: f.name,
      mobile: phone,
      product: "Cardamom",
      bags: data.bags || null,
      raw_qty_kg: num(data.raw_qty_kg).toFixed(2),
      rate: num(data.rate).toFixed(2),
      net_amount: computed.total.toFixed(2),
      date: fmtDate(data.purchase_date),
      used_transportation: data.used_transportation === "yes",
      drying_ratio: extra?.drying_ratio ?? null,
      additional_charges: num(data.additional_charges) > 0 ? num(data.additional_charges).toFixed(2) : null,
      remarks: data.additional_comments || data.remarks || null,
    }));
  };

  /**
   * Always persists first (insert once, then update), reads the stored row back
   * so the message carries the real order number, and only then opens WhatsApp.
   */
  const persistAndSend = async (closeAfter: boolean) => {
    if (save.isPending) return;
    try {
      const f = farmer, d = form, c = calc;
      const id = await save.mutateAsync();
      const { data: saved } = await db.from("purchases")
        .select("order_no,receipt_no,drying_ratio").eq("id", id).single();
      sendWhatsApp(f, d, c, {
        order_no: saved?.order_no ?? saved?.receipt_no ?? null,
        drying_ratio: saved?.drying_ratio ?? null,
      });
      if (closeAfter) closeAndReset();
    } catch { /* toast handled */ }
  };

  const saveAndSend = () => persistAndSend(true);


  const closeAndReset = () => {
    setOpen(false);
    setStep("farmer");
    setFarmer(null);
    setFarmerSearch("");
    setEditingId(null);
    setForm({ ...emptyForm, purchase_date: todayIso() });
    setTransportDialogOpen(false);
    setTransportChoice("no");
    setTransportRateDraft(String(DEFAULT_TRANSPORT_RATE));
    setPendingSaveAction(null);
    setTransportApplyToken(0);
  };

  const openNew = () => {
    setEditingId(null);
    setFarmer(null);
    setFarmerSearch("");
    setForm({ ...emptyForm, purchase_date: todayIso() });
    setStep("farmer");
    setOpen(true);
  };

  const loadEntry = (r: any) => {
    setEditingId(r.id);
    setFarmer(r.farmer ? {
      id: r.farmer.id, name: r.farmer.name, mobile: r.farmer.mobile,
      whatsapp: r.farmer.whatsapp, district: r.farmer.district,
    } : null);
    setForm({
      purchase_date: r.purchase_date,
      farm_id: r.farm_id ?? "",
      bags: r.bags?.toString() ?? "",
      raw_qty_kg: r.raw_qty_kg?.toString() ?? "",
      rate: r.rate?.toString() ?? "0",
      used_transportation: r.used_transportation ? "yes" : "no",
      transport_rate: (r.transportation_rate_used ?? r.transport_fee_per_kg ?? DEFAULT_TRANSPORT_RATE).toString(),

      payment_status: (r.payment_status ?? "pending") as PaymentStatus,
      amount_paid: r.amount_paid?.toString() ?? "",
      additional_charges: r.additional_charges?.toString() ?? "",
      additional_comments: r.additional_comments ?? "",
      remarks: r.remarks ?? "",
    });
    setStep(r.farmer ? "details" : "farmer");
    setOpen(true);
  };

  const sendRowWa = (r: any) => {
    const phone = r.farmer?.whatsapp || r.farmer?.mobile;
    if (!phone) { toast.error("Farmer has no WhatsApp number"); return; }
    const extras = Number(r.additional_charges ?? 0);
    openWhatsApp(phone, collectionMessage({
      order_no: r.order_no ?? r.receipt_no ?? null,
      farmer_name: r.farmer?.name ?? "Farmer",
      mobile: phone,
      product: "Cardamom",
      bags: r.bags ?? null,
      raw_qty_kg: Number(r.raw_qty_kg ?? 0).toFixed(2),
      rate: Number(r.rate ?? 0).toFixed(2),
      net_amount: Number(r.gross_amount ?? 0).toFixed(2),
      date: fmtDate(r.purchase_date),
      used_transportation: !!r.used_transportation,
      drying_ratio: r.drying_ratio ?? null,
      additional_charges: extras > 0 ? extras.toFixed(2) : null,
      remarks: r.additional_comments || r.remarks || null,
    }));
  };

  const setF = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((s) => ({ ...s, [k]: v }));

  const requestSaveWithTransport = (
    action: "save" | "send" | "preview",
  ) => {
    if (save.isPending) return;

    setPendingSaveAction(action);
    setTransportChoice(form.used_transportation === "yes" ? "yes" : "no");
    setTransportRateDraft(
      form.transport_rate ||
        selectedFarm?.transportation_fee?.toString() ||
        String(DEFAULT_TRANSPORT_RATE),
    );
    setTransportDialogOpen(true);
  };

  const confirmTransportation = () => {
    const chosenRate =
      transportChoice === "yes"
        ? transportRateDraft || String(DEFAULT_TRANSPORT_RATE)
        : String(DEFAULT_TRANSPORT_RATE);

    setForm((s) => ({
      ...s,
      used_transportation: transportChoice,
      transport_rate: chosenRate,
    }));

    setTransportDialogOpen(false);
    setTransportApplyToken((value) => value + 1);
  };

  useEffect(() => {
    if (!transportApplyToken || !pendingSaveAction) return;

    const action = pendingSaveAction;

    setPendingSaveAction(null);
    setTransportApplyToken(0);

    const runSave = async () => {
      try {
        if (action === "save") {
          await save.mutateAsync();
          closeAndReset();
          navigate({ to: "/purchase", replace: true });
        } else if (action === "send") {
          await persistAndSend(true);
          navigate({ to: "/purchase", replace: true });
        } else {
          await persistAndSend(true);
          navigate({ to: "/purchase", replace: true });
        }
      } catch {
        // Errors are already handled by the existing mutation/toast logic.
      }
    };

    void runSave();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transportApplyToken]);

  const selectFarmerAndOpenDetails = async (selectedFarmer: Farmer) => {
    setFarmer(selectedFarmer);

    // For a NEW collection, always use the farmer's CURRENT saved default rate.
    // The farmer list can be stale after the rate is changed on the Farmers page,
    // so refresh the selected farmer directly from Supabase.
    if (!editingId) {
      const cachedDefaultRate = selectedFarmer.default_rate_per_kg ?? 0;

      // Apply the cached value immediately so the form updates without delay.
      setForm((s) => ({
        ...s,
        rate: String(cachedDefaultRate),
        transport_rate: s.transport_rate || String(DEFAULT_TRANSPORT_RATE),
      }));

      try {
        const latestFarmer = await getCurrentCollectionFarmer({ data: { farmerId: selectedFarmer.id } });
        if (!latestFarmer) throw new Error("Farmer not found");

        const latestDefaultRate = latestFarmer?.default_rate_per_kg ?? 0;

        setFarmer((current) =>
          current
            ? {
                ...current,
                ...latestFarmer,
                default_rate_per_kg: latestDefaultRate,
              }
            : current,
        );

        setForm((s) => ({
          ...s,
          rate: String(latestDefaultRate),
        }));
      } catch (error) {
        // Keep the cached farmer rate if the refresh fails.
        console.error(
          "[Collection Entry] Failed to refresh farmer default rate:",
          error,
        );
      }
    }

    setStep("details");
  };

  return (
    <div className="w-full max-w-[90rem] mx-auto space-y-8">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-3xl border border-border/60 hero-gradient p-8 shadow-sm">
        <div className="absolute -top-24 -right-24 size-64 rounded-full bg-brand/10 blur-3xl" aria-hidden />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-brand/10 text-brand px-3 py-1 text-xs font-medium">
              <Sparkles className="size-3.5" /> Collections
            </div>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight">Collection Entry</h1>
            <p className="mt-1.5 text-sm text-muted-foreground max-w-lg">
              Record a new cardamom collection, choose the farmer, and share the receipt on WhatsApp — all in one place.
            </p>
          </div>
          {canWrite && (
            <Button
              size="lg"
              onClick={openNew}
              className="h-12 rounded-2xl px-6 shadow-lg shadow-brand/20"
            >
              <Plus className="size-4 mr-2" /> Add New Collection Entry
            </Button>
          )}
        </div>
      </div>

      {/* Recent Entries */}
      <Card className="rounded-3xl border-border/60 shadow-sm overflow-hidden">
       <CardHeader className="border-b border-border/60 bg-muted/20">
  <div className="flex flex-wrap items-center justify-between gap-4">
    <div>
      <CardTitle className="text-base">Recent Collections</CardTitle>
      <p className="text-xs text-muted-foreground mt-0.5">
        Showing the latest collections, 50 entries per page
      </p>
    </div>

    <span className="text-xs text-muted-foreground tabular-nums">
      {recentTotal > 0 ? `${recentStart}–${recentEnd} of ${recentTotal}` : "0 entries"}
    </span>
  </div>

  <div className="relative mt-4 max-w-md">
    <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />

    <Input
      value={recentSearch}
      onChange={(e) => setRecentSearch(e.target.value)}
      placeholder="Search farmer, farm, order or receipt..."
      className="h-10 rounded-xl pl-9"
    />
  </div>
</CardHeader>
        <CardContent className="p-0">
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
            <thead className="sticky top-0 z-30 bg-background/95 backdrop-blur-md text-left shadow-sm">
              <tr>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">Order #</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">Date</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">Farmer</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground text-right">Raw Qty</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground text-right">Bags (Raw)</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground text-right">Total</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">Status</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">&nbsp;</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {recentLoading && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Loading…</td></tr>}
              {!recentLoading && recentEntries.length === 0 && (
                <tr><td colSpan={8} className="p-10 text-center text-muted-foreground">
                  No collections yet. Tap <span className="font-medium">Add New Collection Entry</span> to begin.
                </td></tr>
              )}
              {recentEntries.map((r: any) => {
                const dispatched = r.dispatch_status === "dispatched";
                const processDone = Boolean(
                  r.drying_date &&
                  r.polishing_date &&
                  r.dry_qty_kg != null &&
                  Number(r.dry_qty_kg) > 0,
                );
                const remaining = Math.max(
                  0,
                  Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0),
                );
                const isInGodown = Boolean(godownPurchaseIds?.has(r.id) && remaining > 0);
                const locked = dispatched || processDone;
                // Completed drying/polishing and dispatched records remain
                // editable for authorized users; keep the existing View action
                // as an additional option for records that were previously locked.
                const editable = canWrite;
                const displayStatus = getCollectionDisplayStatus(r, isInGodown);
                return (
                <tr key={r.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3 tabular-nums font-mono text-xs">
                    <div className="flex flex-col items-start gap-1.5">
                      <span>{r.order_no ?? r.receipt_no ?? "—"}</span>
                      <CollectionDisplayBadge status={displayStatus} />
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div>{fmtDate(r.purchase_date)}</div>
                    {dispatchDatesLabel(r) !== "—" && (
                      <div className="text-[10px] text-muted-foreground">collected {dispatchDatesLabel(r, " + ")}</div>
                    )}
                    {r.updated_at && <div className="text-[10px] text-muted-foreground">edited {timeAgo(r.updated_at)}</div>}
                  </td>
                  <td className="px-4 py-3 font-medium">
                    <div>{r.farmer?.name ?? "—"}</div>
                    {r.farm_name_snapshot && (
                      <div className="text-[11px] text-accent-teal">
                        {r.farm_name_snapshot}{r.farm?.location ? ` · ${r.farm.location}` : ""}
                      </div>
                    )}

                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.raw_qty_kg != null ? kg(r.raw_qty_kg) : "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.bags ?? r.sacks_count ?? "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-semibold">{inr(r.gross_amount)}</td>
                  <td className="px-4 py-3">
                    <span className={cn("text-xs font-medium", paymentStatusTone(r.payment_status))}>
                      {paymentStatusLabel(r.payment_status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-1">
                      {editable && (
                        <Button size="icon" variant="ghost" className="rounded-xl" title="Edit" onClick={() => loadEntry(r)}>
                          <Pencil className="size-4" />
                        </Button>
                      )}
                      {canWrite && locked && (
                        <Button size="icon" variant="ghost" className="rounded-xl" title="View" onClick={() => setViewing(r)}>
                          <Eye className="size-4" />
                        </Button>
                      )}
                      <Button size="icon" variant="ghost" className="rounded-xl" title="Send WhatsApp" onClick={() => sendRowWa(r)}>
                        <MessageCircle className="size-4" />
                      </Button>
                      {editable && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="icon" variant="ghost" className="rounded-xl text-destructive" title="Delete">
                            <Trash2 className="size-4" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent className="rounded-2xl">
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete this collection?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This removes the entry permanently. Any recorded payments for it remain in the ledger.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => del.mutate(r.id)}>Delete</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border/60 bg-muted/10 px-4 py-3">
            <div className="text-xs text-muted-foreground tabular-nums">
              {recentTotal > 0 ? `Showing ${recentStart}–${recentEnd} of ${recentTotal}` : "No entries"}
            </div>
            {recentPageCount > 1 && (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-lg px-3"
                  disabled={recentPage === 0 || recentLoading}
                  onClick={() => setRecentPage((p) => Math.max(0, p - 1))}
                >
                  Previous
                </Button>
                <div className="hidden sm:flex items-center gap-1">
                  {Array.from({ length: recentPageCount }, (_, index) => (
                    <Button
                      key={index}
                      size="sm"
                      variant={index === recentPage ? "default" : "outline"}
                      className="h-8 min-w-8 rounded-lg px-2"
                      disabled={recentLoading}
                      onClick={() => setRecentPage(index)}
                    >
                      {index + 1}
                    </Button>
                  ))}
                </div>
                <span className="sm:hidden text-xs tabular-nums px-1.5">
                  {recentPage + 1} / {recentPageCount}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-lg px-3"
                  disabled={recentPage >= recentPageCount - 1 || recentLoading}
                  onClick={() => setRecentPage((p) => Math.min(recentPageCount - 1, p + 1))}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Add / Edit Dialog */}
      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : closeAndReset())}>
        <DialogContent className="sm:max-w-3xl p-0 gap-0 rounded-3xl overflow-hidden border-border/60"
          onPointerDownOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}>

          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border/60 bg-muted/20">
            <DialogTitle className="text-xl tracking-tight">
              {editingId ? "Edit Collection Entry" : "New Collection Entry"}
            </DialogTitle>
            <DialogDescription>
              {step === "farmer"
                ? "Step 1 of 2 — Choose the farmer this collection is from."
                : "Step 2 of 2 — Enter the collection details."}
            </DialogDescription>
            <div className="flex items-center gap-2 pt-2">
              <StepPill active={step === "farmer"} done={step === "details"} label="Farmer" />
              <div className="flex-1 h-px bg-border" />
              <StepPill active={step === "details"} done={false} label="Details" />
            </div>
          </DialogHeader>

          {step === "farmer" ? (
            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              <div className="relative">
                <Search className="size-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  autoFocus
                  placeholder="Search farmer by name, phone or district…"
                  className="pl-10 h-12 rounded-2xl"
                  value={farmerSearch}
                  onChange={(e) => setFarmerSearch(e.target.value)}
                />
              </div>

              {farmer && (
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-brand/10 border border-brand/20 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="size-9 rounded-full bg-brand/20 grid place-items-center text-brand">
                      <Check className="size-4" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{farmer.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {farmer.mobile}{farmer.district ? ` · ${farmer.district}` : ""}
                      </div>
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setFarmer(null)}>Change</Button>
                </div>
              )}

              <div className="border border-border/60 rounded-2xl overflow-hidden bg-card">
                <button
                  type="button"
                  onClick={() => { setOpen(false); navigate({ to: "/farmers", search: { new: true, from: "collection",} as any }); }}
                  className="w-full text-left px-4 py-3 flex items-center gap-3 border-b border-border/60 hover:bg-brand/10 transition-colors"
                >
                  <span className="size-8 rounded-full bg-brand/15 text-brand grid place-items-center shrink-0">
                    <Plus className="size-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold">Create new farmer</span>
                    <span className="block text-xs text-muted-foreground">Opens the Farmers page to add a new farmer</span>
                  </span>
                </button>
                <div className="max-h-80 overflow-y-auto divide-y divide-border/60">
                  {farmersLoading && <div className="p-8 text-center text-muted-foreground text-sm">Loading…</div>}
                  {!farmersLoading && filteredFarmers.length === 0 && (
                    <div className="p-8 text-center text-muted-foreground text-sm flex flex-col items-center gap-2">
                      <Users className="size-6 opacity-40" />
                      No farmers match. Use “Create new farmer” above.
                    </div>
                  )}
                  {filteredFarmers.slice(0, 200).map((f) => {
                    const selected = farmer?.id === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => selectFarmerAndOpenDetails(f)}
                        className={cn(
                          "w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-muted/50 transition-colors",
                          selected && "bg-brand/10 hover:bg-brand/15",
                        )}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{f.name}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">
                            {f.mobile}{f.district ? ` · ${f.district}` : ""}
                          </div>
                        </div>
                        {selected && <Check className="size-4 text-brand shrink-0" />}
                      </button>
                    );
                  })}
                  {filteredFarmers.length > 200 && (
                    <div className="p-3 text-center text-xs text-muted-foreground">
                      Showing first 200. Refine search to see more.
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter className="pt-2">
                <Button variant="outline" className="rounded-2xl" onClick={closeAndReset}>Cancel</Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="grid md:grid-cols-[1fr_260px] max-h-[75vh]">
              <div className="p-6 space-y-4 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => setStep("farmer")}
                  className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  <ArrowLeft className="size-3.5" /> Change farmer
                </button>

                {farmer && (
                  <div className="rounded-2xl bg-muted/40 border border-border/60 px-4 py-3">
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Farmer</div>
                    <div className="text-sm font-semibold mt-0.5">{farmer.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {farmer.mobile}{farmer.district ? ` · ${farmer.district}` : ""}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>Order Number</Label>
                    <Input className="h-11 rounded-xl bg-muted/40 font-mono text-xs" readOnly
                      value={editingId ? "existing entry" : "Auto-generated on save (R + DDMMYY + seq)"} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Date Received</Label>
                    <Input className="h-11 rounded-xl" type="date" max={todayIso()} value={form.purchase_date} onChange={(e) => setF("purchase_date", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Raw Quantity (kg)</Label>
                    <Input className="h-11 rounded-xl tabular-nums text-base" type="number" step="0.01" inputMode="decimal"
                      value={form.raw_qty_kg} onChange={(e) => setF("raw_qty_kg", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>No. of Bags<span className="text-destructive"> *</span></Label>
                    <Input className="h-11 rounded-xl" type="number" min="0" value={form.bags} onChange={(e) => setF("bags", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Rate per Kg (₹)</Label>
                    <Input className="h-11 rounded-xl tabular-nums text-base" type="number" step="0.01" inputMode="decimal"
                      value={form.rate} onChange={(e) => setF("rate", e.target.value)} />
                  </div>
                  {multiFarm ? (
                    <div className="space-y-1.5">
                      <Label>Farm<span className="text-destructive"> *</span></Label>
                      <Select value={form.farm_id} onValueChange={(v) => setF("farm_id", v)}>
                        <SelectTrigger className="h-11 rounded-xl"><SelectValue placeholder="Select farm" /></SelectTrigger>
                        <SelectContent>
                          {farms.map((f) => (
                            <SelectItem key={f.id} value={f.id}>{f.name}{f.location ? ` — ${f.location}` : ""}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {selectedFarm && (
                        <p className="text-xs text-accent-teal">
                          {selectedFarm.name}{selectedFarm.location ? ` · ${selectedFarm.location}` : ""}
                        </p>
                      )}
                      {!form.farm_id && (
                        <p className="text-xs text-destructive">This farmer has multiple farms — select one before saving.</p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <Label>Farm</Label>
                      <Input className="h-11 rounded-xl bg-muted/40" readOnly value="Default farm" />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label>Additional Charges (₹)</Label>
                    <Input className="h-11 rounded-xl tabular-nums" type="number" step="0.01" min="0"
                      value={form.additional_charges}
                      onChange={(e) => setF("additional_charges", e.target.value)}
                      placeholder="Optional — e.g. loading, misc." />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Additional Charges Comments</Label>
                    <Input className="h-11 rounded-xl" value={form.additional_comments}
                      onChange={(e) => setF("additional_comments", e.target.value)}
                      placeholder="Optional — reason / note for the extra amount" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Remarks</Label>
                  <Textarea className="rounded-xl" rows={2} value={form.remarks} onChange={(e) => setF("remarks", e.target.value)} />
                </div>
              </div>

              {/* Live calc sidebar */}
              <aside className="hidden md:flex flex-col relative overflow-hidden border-l border-border/60 bg-brand/8 p-6 gap-5">
                <div className="absolute -top-20 -right-16 size-56 rounded-full bg-brand/20 blur-3xl" aria-hidden />
                <div className="absolute -bottom-24 -left-16 size-52 rounded-full bg-accent-teal/15 blur-3xl" aria-hidden />

                <div className="relative flex items-center gap-2">
                  <span className="size-6 rounded-lg bg-brand/15 text-brand grid place-items-center">
                    <Sparkles className="size-3.5" />
                  </span>
                  <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">Live Calculation</span>
                </div>

                <div className="relative rounded-2xl border border-brand/20 bg-card/70 backdrop-blur-xl p-4 shadow-sm">
                  <div className="text-xs text-muted-foreground">Total Amount</div>
                  <div className="text-3xl font-semibold tabular-nums text-brand mt-1 leading-tight">
                    {inr(calc.total)}
                  </div>
                </div>

                <div className="relative rounded-2xl border border-border/60 bg-card/60 backdrop-blur-xl divide-y divide-border/50">
                  <Row label="Raw Quantity" value={kg(num(form.raw_qty_kg))} />
                  <Row label="Rate" value={`${inr(num(form.rate))}/kg`} muted />
                  <Row label="Transport" value={form.used_transportation === "yes" ? "Yes" : "No"} muted />
                  {calc.transport > 0 && <Row label="Collection Charge" value={inr(calc.transport)} muted />}
                </div>

                <div className="relative rounded-2xl border border-border/60 bg-card/60 backdrop-blur-xl divide-y divide-border/50">
                  <Row label="Amount Paid" value={inr(calc.paid)} />
                  <Row label="Pending" value={inr(calc.pending)} highlight />
                </div>

                <div className="relative mt-auto text-[11px] text-muted-foreground leading-relaxed">
                  Auto-calculated from quantity, rate, charges. Payment is managed on the Payments page.
                </div>
              </aside>


              <DialogFooter className="md:col-span-2 px-6 py-4 border-t border-border/60 bg-muted/20 gap-2">
                {(() => {
                  const farmMissing = farms.length > 1 && !form.farm_id;
                  const disabled = save.isPending || farmMissing;

                  return (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={disabled}
                        onClick={() => requestSaveWithTransport("preview")}
                      >
                        <Eye className="size-4 mr-2" />
                        Save & Preview WhatsApp
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => requestSaveWithTransport("send")}
                      >
                        <MessageCircle className="size-4 mr-2" />
                        {editingId ? "Update & Send" : "Save & Send"}
                      </Button>

                      <Button
                        type="button"
                        disabled={disabled}
                        onClick={() => requestSaveWithTransport("save")}
                      >
                        <Save className="size-4 mr-2" />
                        {save.isPending
                          ? "Saving..."
                          : editingId
                            ? "Update Collection"
                            : "Save Collection"}
                      </Button>
                    </>
                  );
                })()}
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Transportation confirmation before saving */}
      <Dialog
        open={transportDialogOpen}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setTransportDialogOpen(true);
            return;
          }
          setTransportDialogOpen(false);
          setPendingSaveAction(null);
        }}
      >
        <DialogContent className="sm:max-w-md rounded-3xl border-border/60 bg-card/95 backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle className="text-xl tracking-tight">
              Transportation
            </DialogTitle>
            <DialogDescription>
              Was transportation used for this collection?
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setTransportChoice("no")}
                className={cn(
                  "rounded-2xl border p-4 text-left transition-all",
                  transportChoice === "no"
                    ? "border-border bg-muted shadow-sm"
                    : "border-border/60 bg-background hover:bg-muted/50",
                )}
              >
                <div className="text-base font-semibold">No</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  No transportation charge
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTransportChoice("yes")}
                className={cn(
                  "rounded-2xl border p-4 text-left transition-all",
                  transportChoice === "yes"
                    ? "border-brand bg-brand/10 text-brand shadow-sm"
                    : "border-border/60 bg-background hover:bg-brand/5",
                )}
              >
                <div className="text-base font-semibold">Yes</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Apply transportation charge
                </div>
              </button>
            </div>

            {transportChoice === "yes" ? (
              <div className="space-y-4 rounded-2xl border border-brand/20 bg-brand/5 p-4">
                <div className="space-y-1.5">
                  <Label>Transportation Rate (₹ / kg)</Label>
                  <Input
                    className="h-11 rounded-xl tabular-nums text-base"
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={transportRateDraft}
                    onChange={(e) => setTransportRateDraft(e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Default rate is loaded from the selected farm when available.
                  </p>
                </div>

                <div className="rounded-xl border border-brand/20 bg-card/80 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-muted-foreground">
                      Raw Quantity
                    </span>
                    <span className="font-medium tabular-nums">
                      {kg(num(form.raw_qty_kg))}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-3">
                    <span className="text-sm text-muted-foreground">
                      Transportation Charge
                    </span>
                    <span className="font-semibold text-brand tabular-nums">
                      {inr(num(form.raw_qty_kg) * num(transportRateDraft))}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-border/60 bg-muted/30 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-muted-foreground">
                    Transportation Charge
                  </span>
                  <span className="font-semibold tabular-nums">
                    ₹0.00
                  </span>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setTransportDialogOpen(false);
                setPendingSaveAction(null);
              }}
            >
              Cancel
            </Button>

            <Button type="button" onClick={confirmTransportation} className="rounded-xl">
              <Save className="size-4 mr-1.5" />
              Confirm & Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View-only Dialog for locked entries */}
      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="sm:max-w-lg rounded-3xl">
          <DialogHeader>
            <DialogTitle>Collection Details</DialogTitle>
            <DialogDescription>Read-only — this entry is locked.</DialogDescription>
          </DialogHeader>
          {viewing && (
            <div className="space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Order #</span><span className="font-mono">{viewing.order_no ?? viewing.receipt_no ?? "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Date</span><span>{fmtDate(viewing.purchase_date)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Farmer</span><span className="font-medium">{viewing.farmer?.name ?? "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Raw Qty</span><span className="tabular-nums">{viewing.raw_qty_kg != null ? kg(viewing.raw_qty_kg) : "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Dry Qty</span><span className="tabular-nums">{viewing.dry_qty_kg != null ? kg(viewing.dry_qty_kg) : "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Rate</span><span className="tabular-nums">{inr(viewing.rate ?? 0)}/kg</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Total</span><span className="tabular-nums font-semibold">{inr(viewing.gross_amount ?? 0)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Paid</span><span className="tabular-nums">{inr(viewing.amount_paid ?? 0)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Pending</span><span className="tabular-nums">{inr(viewing.pending_amount ?? 0)}</span></div>
              <div className="flex justify-between items-center"><span className="text-muted-foreground">Payment</span><span className={paymentStatusTone(viewing.payment_status)}>{paymentStatusLabel(viewing.payment_status)}</span></div>
              <div className="flex justify-between items-center"><span className="text-muted-foreground">Status</span><StatusBadge status={computeCollectionStatus(viewing)} /></div>
              {viewing.remarks && <div><div className="text-muted-foreground">Remarks</div><div>{viewing.remarks}</div></div>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewing(null)}>Close</Button>
            <Button onClick={() => viewing && sendRowWa(viewing)}><MessageCircle className="size-4 mr-1.5" />Send WhatsApp</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StepPill({ active, done, label }: { active: boolean; done: boolean; label: string }) {
  return (
    <div className={cn(
      "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
      active && "bg-brand text-brand-foreground",
      done && "bg-brand/15 text-brand",
      !active && !done && "bg-muted text-muted-foreground",
    )}>
      {done ? <Check className="size-3" /> : <span className="size-1.5 rounded-full bg-current opacity-70" />}
      {label}
    </div>
  );
}

function Row({ label, value, muted, highlight }: { label: string; value: string; muted?: boolean; highlight?: boolean }) {
  return (
    <div className="flex justify-between items-center gap-3 px-4 py-2.5">
      <span className={cn("text-sm", muted ? "text-muted-foreground/70" : "text-muted-foreground")}>{label}</span>
      <span className={cn("tabular-nums font-medium text-sm", highlight && "text-brand font-semibold")}>{value}</span>
    </div>
  );
}  const { data: recentResult = { rows: [], total: 0 }, isLoading: recentLoading } = useQuery({
    queryKey: ["purchases", "recent", recentPage, recentSearch],
    queryFn: () => getRecentCollections({ data: { page: recentPage, pageSize: RECENT_PAGE_SIZE, search: recentSearch } }),
  });

  const recentEntries = recentResult.rows;
  const recentTotal = recentResult.total;
  const recentPageCount = Math.max(1, Math.ceil(recentTotal / RECENT_PAGE_SIZE));
  const recentStart = recentTotal === 0 ? 0 : recentPage * RECENT_PAGE_SIZE + 1;
  const recentEnd = Math.min((recentPage + 1) * RECENT_PAGE_SIZE, recentTotal);

  useEffect(() => {
    if (recentPage > 0 && recentPage >= recentPageCount) {
      setRecentPage(recentPageCount - 1);
    }
  }, [recentPage, recentPageCount]);

  useRealtimeInvalidate(
    ["purchases", "warehouse_lots", "warehouse_lot_dispatches"],
    [["purchases"], ["warehouse_lots"]],
    { pollMs: 1_500 },
  );

  const { data: godownPurchaseIds } = useQuery({
    queryKey: ["warehouse_lots", "approved-ids"],
    queryFn: () => getRecentCollections({ data: { page: recentPage, pageSize: RECENT_PAGE_SIZE, search: recentSearch } }),rt { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  listCollectionFarmers, listCollectionFarms, getCurrentCollectionFarmer,
  getApprovedWarehousePurchaseIds, getRecentCollections,
} from "@/lib/purchase.functions";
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
import { Search, Save, MessageCircle, Check, Plus, Pencil, Trash2, Users, ArrowLeft, Sparkles, Eye } from "lucide-react";
import { StatusBadge, computeCollectionStatus, dispatchDatesLabel } from "@/lib/order-status";
import { toast } from "sonner";
import { inr, kg, fmtDate, todayIso } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { openWhatsApp, collectionMessage } from "@/lib/whatsapp";
import { paymentStatusLabel, paymentStatusTone, type PaymentStatus } from "@/lib/payment-status";
import { historicalOpeningBalance } from "@/lib/advance-accounting";
import { cn } from "@/lib/utils";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";

export const Route = createFileRoute("/_authenticated/purchase")({
  component: PurchaseEntryPage,
});

type Farmer = {
  id: string;
  name: string;
  mobile: string;
  whatsapp: string | null;
  district: string | null;
  default_rate_per_kg?: number | null;
};


async function fetchAllChunked<T = any>(buildQuery: (from: number, to: number) => any): Promise<T[]> {
  const chunkSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += chunkSize) {
    const to = from + chunkSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < chunkSize) break;
  }
  return rows;
}

const num = (v: string | number | undefined) => {
  const n = Number(v ?? 0);
  return isNaN(n) ? 0 : n;
};

const DEFAULT_TRANSPORT_RATE = 1;

const emptyForm = {
  purchase_date: todayIso(),
  farm_id: "",
  bags: "",
  raw_qty_kg: "",
  rate: "0",
  used_transportation: "no",
  transport_rate: String(DEFAULT_TRANSPORT_RATE),
  payment_status: "pending" as PaymentStatus,
  amount_paid: "",
  additional_charges: "",
  additional_comments: "",
  remarks: "",
};



type CollectionDisplayStatus =
  | "in_process"
  | "process_completed"
  | "waiting_for_dispatch"
  | "dispatched";

const getCollectionDisplayStatus = (
  row: any,
  isInGodown: boolean,
): CollectionDisplayStatus => {
  if (row?.dispatch_status === "dispatched") return "dispatched";

  const dryingCompleted = Boolean(
    row?.drying_date &&
    row?.polishing_date &&
    row?.dry_qty_kg != null &&
    Number(row.dry_qty_kg) > 0,
  );

  if (dryingCompleted && isInGodown) return "waiting_for_dispatch";
  if (dryingCompleted) return "process_completed";

  return "in_process";
};

const COLLECTION_DISPLAY_STATUS_LABEL: Record<CollectionDisplayStatus, string> = {
  in_process: "In Process, Waiting for Drying & Polishing",
  process_completed: "Process Completed",
  waiting_for_dispatch: "Waiting for Dispatch",
  dispatched: "Dispatched",
};

const COLLECTION_DISPLAY_STATUS_CLASS: Record<CollectionDisplayStatus, string> = {
  in_process:
    "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/20",
  process_completed:
    "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20",
  waiting_for_dispatch:
    "bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20",
  dispatched:
    "bg-brand/10 text-brand border border-brand/20",
};

const CollectionDisplayBadge = ({
  status,
}: {
  status: CollectionDisplayStatus;
}) => (
  <span
    className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[9px] leading-3 font-medium whitespace-nowrap ${COLLECTION_DISPLAY_STATUS_CLASS[status]}`}
  >
    {COLLECTION_DISPLAY_STATUS_LABEL[status]}
  </span>
);

function PurchaseEntryPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user, canWrite } = useAuth();

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"farmer" | "details">("farmer");
  const [farmer, setFarmer] = useState<Farmer | null>(null);
  const [farmerSearch, setFarmerSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...emptyForm, purchase_date: todayIso() });
  const [viewing, setViewing] = useState<any | null>(null);
  const [recentPage, setRecentPage] = useState(0);
  const [recentSearch, setRecentSearch] = useState("");
  useEffect(() => {
  setRecentPage(0);
}, [recentSearch]);

  const RECENT_PAGE_SIZE = 50;

  // Transportation confirmation before saving
  const [transportDialogOpen, setTransportDialogOpen] = useState(false);
  const [transportChoice, setTransportChoice] = useState<"yes" | "no">("no");
  const [transportRateDraft, setTransportRateDraft] = useState(
    String(DEFAULT_TRANSPORT_RATE),
  );
  const [pendingSaveAction, setPendingSaveAction] = useState<
    "save" | "send" | "preview" | null
  >(null);
  const [transportApplyToken, setTransportApplyToken] = useState(0);

  const { data: farmers = [], isLoading: farmersLoading } = useQuery({
    queryKey: ["farmers", "all"],
    queryFn: () => listCollectionFarmers() as Promise<Farmer[]>,
  });

  const { data: farms = [] } = useQuery({
    queryKey: ["farms", farmer?.id],
    enabled: !!farmer?.id,
    queryFn: () => listCollectionFarms({ data: { farmerId: farmer!.id } }),
  });

  // A farmer with zero or one farm is treated as a single default farm — no picker.
  const multiFarm = farms.length > 1;
  const selectedFarm = useMemo(
    () => farms.find((f) => f.id === form.farm_id) ?? (farms.length === 1 ? farms[0] : null),
    [farms, form.farm_id],
  );

  const filteredFarmers = useMemo(() => {
    const s = farmerSearch.trim().toLowerCase();
    if (!s) return farmers;
    return farmers.filter((f) =>
      f.name.toLowerCase().includes(s) ||
      f.mobile.includes(s) ||
      (f.whatsapp ?? "").toLowerCase().includes(s) ||
      (f.district ?? "").toLowerCase().includes(s),
    );
  }, [farmers, farmerSearch]);

  const calc = useMemo(() => {
    const qty = num(form.raw_qty_kg);
    const rate = num(form.rate);
    const subtotal = qty * rate;
    const extras = num(form.additional_charges);
    const transportRate = num(form.transport_rate);
    // Transportation Charge = Raw Quantity × Rate per kg
    const transport = form.used_transportation === "yes" ? qty * transportRate : 0;
    const total = subtotal + extras + transport;
    let paid = 0;
    if (form.payment_status === "paid") paid = total;
    else if (form.payment_status === "partial") paid = Math.min(num(form.amount_paid), total);
    const pending = Math.max(0, total - paid);
    return { subtotal, extras, transportRate, transport, total, paid, pending };
  }, [form.raw_qty_kg, form.rate, form.payment_status, form.amount_paid, form.additional_charges, form.used_transportation, form.transport_rate]);

  useEffect(() => {
    if (form.payment_status === "paid") {
      const t = num(form.raw_qty_kg) * num(form.rate);
      setForm((s) => ({ ...s, amount_paid: t ? t.toFixed(2) : "" }));
    } else if (form.payment_status === "pending") {
      setForm((s) => ({ ...s, amount_paid: "" }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.payment_status]);

  // Farm-specific transportation rate auto-loads (still editable).
  useEffect(() => {
    if (editingId) return;
    const fee = selectedFarm?.transportation_fee ?? DEFAULT_TRANSPORT_RATE;
    setForm((s) => ({ ...s, transport_rate: String(fee) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFarm?.id, farms.length]);


 const { data: recentResult = { rows: [], total: 0 }, isLoading: recentLoading } = useQuery({
  queryKey: ["purchases", "recent", recentPage, recentSearch],
  queryFn: async () => {
    const from = recentPage * RECENT_PAGE_SIZE;
    const to = from + RECENT_PAGE_SIZE - 1;
    const search = recentSearch.trim();

    let farmerIds: string[] = [];

    if (search) {
      const { data: farmerMatches, error: farmerError } = await supabase
        .from("farmers")
        .select("id")
        .ilike("name", `%${search}%`);

      if (farmerError) throw farmerError;

      farmerIds = (farmerMatches ?? []).map((f) => f.id);
    }

    let query = db.from("purchases")
      .select(
        "id,order_no,receipt_no,purchase_date,bags,sacks_count,total_sacks_used,dry_sacks_count,raw_qty_kg,rate,gross_amount,amount_paid,pending_amount,payment_status,used_transportation,dispatch_status,dispatch_type,dispatch_date,dry_qty_kg,dispatched_qty_kg,polishing_date,drying_date,collection_status,additional_charges,additional_comments,remarks,farmer_id,farm_id,farm_name_snapshot,transportation_rate_used,transportation_amount,collection_charge,transport_fee_per_kg,updated_at,farm:farms(name,location),farmer:farmers(id,name,mobile,whatsapp,district)",
        { count: "exact" },
      )
      .order("created_at", { ascending: false });

    if (search) {
      const conditions = [
        `order_no.ilike.%${search}%`,
        `receipt_no.ilike.%${search}%`,
        `farm_name_snapshot.ilike.%${search}%`,
      ];

      if (farmerIds.length > 0) {
        conditions.push(`farmer_id.in.(${farmerIds.join(",")})`);
      }

      query = query.or(conditions.join(","));
    }

    const { data, error, count } = await query.range(from, to);

    if (error) throw error;

    return {
      rows: (data ?? []) as any[],
      total: count ?? (data?.length ?? 0),
    };
  },
});

  const recentEntries = recentResult.rows;
  const recentTotal = recentResult.total;
  const recentPageCount = Math.max(1, Math.ceil(recentTotal / RECENT_PAGE_SIZE));
  const recentStart = recentTotal === 0 ? 0 : recentPage * RECENT_PAGE_SIZE + 1;
  const recentEnd = Math.min((recentPage + 1) * RECENT_PAGE_SIZE, recentTotal);

  useEffect(() => {
    if (recentPage > 0 && recentPage >= recentPageCount) {
      setRecentPage(recentPageCount - 1);
    }
  }, [recentPage, recentPageCount]);

  useRealtimeInvalidate(
    ["purchases", "warehouse_lots", "warehouse_lot_dispatches"],
    [["purchases"], ["warehouse_lots"]],
    { pollMs: 1_500 },
  );

  const { data: godownPurchaseIds } = useQuery({
    queryKey: ["warehouse_lots", "approved-ids"],
    queryFn: async () => new Set<string>(await getApprovedWarehousePurchaseIds()),
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!farmer) throw new Error("Select a farmer first");
      if (!form.purchase_date) throw new Error("Select the collection date");
      const qty = num(form.raw_qty_kg);
      if (!qty) throw new Error("Enter Raw Quantity");
      const bags = Number(form.bags);
      if (!Number.isFinite(bags) || bags < 0) throw new Error("Enter a valid No. of Bags");
      if (multiFarm && !form.farm_id) throw new Error("Select the farm for this collection");
      if (num(form.additional_charges) > 0 && !form.additional_comments.trim() && !form.remarks.trim()) {
        throw new Error("Please enter remarks for the additional charges.");
      }

      // Existing behaviour for editing is preserved. Advance is consumed only
      // when a NEW stock/purchase record is created.
      let paidForPurchase = calc.paid;
      let pendingForPurchase = calc.pending;
      let statusForPurchase: PaymentStatus = editingId ? form.payment_status : "pending";
      let advanceAdjusted = 0;

      if (editingId) {
        if (form.payment_status === "partial") {
          const paid = num(form.amount_paid);
          if (!paid || paid <= 0) throw new Error("Enter Amount Paid for partial payment");
          if (paid > calc.total) throw new Error("Amount Paid cannot exceed total amount");
        }
      } else {
        /*
         * IMPORTANT: A negative farmer balance means the farmer has already
         * received an advance. New stock must consume that advance first.
         *
         * We calculate the farmer's balance BEFORE this purchase is inserted,
         * using the same accounting convention as the Farmers page:
         * previous/opening balance + earlier purchases - earlier payments.
         */
        const [{ data: farmerRow, error: farmerError }, { data: farmRows, error: farmError }] = await Promise.all([
          supabase.from("farmers").select("previous_balance,previous_balance_original").eq("id", farmer.id).single(),
          (supabase.from("farms") as any)
            .select("opening_balance,opening_balance_original,opening_balance_paid")
            .eq("farmer_id", farmer.id),
        ]);

        if (farmerError) throw farmerError;
        if (farmError) throw farmError;

        const [priorPurchases, priorPayments] = await Promise.all([
          fetchAllChunked<any>((from, to) =>
            supabase.from("purchases")
              .select("gross_amount")
              .eq("farmer_id", farmer.id)
              .lte("purchase_date", form.purchase_date)
              .range(from, to),
          ),
          fetchAllChunked<any>((from, to) =>
            supabase.from("payments")
              .select("amount,direction,payment_date")
              .eq("farmer_id", farmer.id)
              .eq("direction", "out")
              .lte("payment_date", form.purchase_date)
              .range(from, to),
          ),
        ]);

        const originalPrevious = historicalOpeningBalance({
          farmerPreviousOriginal:
            (farmerRow as any)?.previous_balance_original != null
              ? Number((farmerRow as any).previous_balance_original)
              : Number((farmerRow as any)?.previous_balance ?? 0),
          farmerPreviousFallback: Number((farmerRow as any)?.previous_balance ?? 0),
          farms: farmRows ?? [],
        });

        const purchaseTotalBefore = priorPurchases.reduce(
          (sum: number, row: any) => sum + Math.max(0, Number(row.gross_amount ?? 0)),
          0,
        );

        const paymentsOutBefore = priorPayments.reduce(
          (sum: number, row: any) => sum + Math.max(0, Number(row.amount ?? 0)),
          0,
        );

        const balanceBeforePurchase =
          originalPrevious +
          purchaseTotalBefore -
          paymentsOutBefore;

        const availableAdvance = Math.max(0, -balanceBeforePurchase);
        advanceAdjusted = Math.min(availableAdvance, calc.total);

        // Cash entered by the user is applied AFTER the existing advance.
        let requestedCash = 0;
        if (form.payment_status === "paid") {
          requestedCash = calc.total;
        } else if (form.payment_status === "partial") {
          requestedCash = num(form.amount_paid);
          if (!requestedCash || requestedCash <= 0) {
            throw new Error("Enter Amount Paid for partial payment");
          }
        }

        const cashApplied = Math.min(
          requestedCash,
          Math.max(0, calc.total - advanceAdjusted),
        );

        paidForPurchase = Math.min(
          calc.total,
          advanceAdjusted + cashApplied,
        );
        pendingForPurchase = Math.max(
          0,
          calc.total - paidForPurchase,
        );

        statusForPurchase =
          pendingForPurchase <= 0.005
            ? "paid"
            : paidForPurchase > 0
              ? "partial"
              : "pending";

        if (advanceAdjusted > 0) {
          toast.info(
            `₹${advanceAdjusted.toFixed(2)} adjusted from previous balance / advance. Previous Balance remains unchanged.`,
          );
        }
      }

      const payload: any = {
        purchase_date: form.purchase_date,
        farmer_id: farmer.id,
        farm_id: form.farm_id || (farms.length === 1 ? farms[0].id : null),
        // Snapshot so history stays accurate if the farm is renamed later.
        farm_name_snapshot: multiFarm ? (selectedFarm?.name ?? null) : null,
        product_id: null,
        bags: Math.round(bags),
        gross_weight: qty,
        net_weight: qty,
        rate: num(form.rate),
        gross_amount: calc.total,
        final_amount: calc.total,
        used_transportation: form.used_transportation === "yes",
        collection_charge: calc.transport,
        transportation_amount: calc.transport,
        transportation_rate_used: calc.transportRate,
        transport_fee_per_kg: calc.transportRate,

        // For a NEW purchase, advance-adjusted value is included in amount_paid.
        // No separate payment ledger row is created, preventing double counting.
        payment_status: statusForPurchase,
        amount_paid: paidForPurchase,
        pending_amount: pendingForPurchase,
        advance_adjusted_amount: editingId ? undefined : advanceAdjusted,
        additional_charges: calc.extras,
        additional_comments: form.additional_comments || null,
        remarks: form.remarks || null,
        raw_qty_kg: qty,
      };

      if (editingId) {
        delete payload.advance_adjusted_amount;

        // Keep the saved drying ratio consistent when the collection's raw kg
        // changes after drying/polishing has already been completed. Dry kg is
        // the actual processed weight, so it is preserved rather than guessed.
        const { data: existingPurchase, error: existingPurchaseError } =
          await (db.from("purchases") as any)
            .select("dry_qty_kg")
            .eq("id", editingId)
            .single();
        if (existingPurchaseError) throw existingPurchaseError;
        const existingDryQty = Number(existingPurchase?.dry_qty_kg ?? 0);
        if (existingDryQty > 0) {
          payload.drying_ratio = qty / existingDryQty;
        }

        const { data, error } = await db.from("purchases").update(payload).eq("id", editingId).select("id").single();
        if (error) throw error;
        return data.id as string;
      }

      payload.staff_id = user?.id;
      payload.collection_status = "in_process";
      const { data, error } = await db.from("purchases").insert(payload).select("id").single();
      if (error) throw error;
      return data.id as string;
    },
    onSuccess: async (id: string) => {
      const wasEditing = Boolean(editingId);
      let warehouseSyncFailed = false;

      // Rebuild eligible, not-yet-finalized automatic warehouse lots from the
      // updated purchase rows. The database function intentionally preserves
      // approved/released lots and their finalized warehouse accounting.
      if (wasEditing) {
        try {
          const { error: syncError } = await (supabase as any).rpc("sync_warehouse_lots");
          if (syncError) {
            warehouseSyncFailed = true;
            console.error("[Collection Entry] Warehouse lot recalculation failed:", syncError);
          }
        } catch (syncError) {
          warehouseSyncFailed = true;
          console.error("[Collection Entry] Warehouse lot recalculation failed:", syncError);
        }
      }

      if (wasEditing && warehouseSyncFailed) {
        toast.info("Collection updated. Automatic warehouse lots could not be recalculated; please verify the warehouse totals.");
      } else {
        toast.success(wasEditing ? "Collection updated" : "Collection saved");
      }

      // Keep the record id so a follow-up action updates instead of inserting again.
      setEditingId(id);

      if (wasEditing) {
        // A purchase is the source record for History, Drying & Polishing,
        // Payments, Farmers, Sacks, Warehouse Stock and report views. Invalidate
        // the entire cache after edits so active pages refetch now and inactive
        // pages refetch the next time they are opened.
        await qc.invalidateQueries();
      } else {
        // Preserve the original refresh behaviour for new collection entries.
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["purchases"] }),
          qc.invalidateQueries({ queryKey: ["receivables"] }),
          qc.invalidateQueries({ queryKey: ["dashboard"] }),
        ]);
      }
    },
    onError: (e: any) => toast.error(e.message),
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("purchases").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Entry deleted");
      qc.invalidateQueries({ queryKey: ["purchases"] });
      qc.invalidateQueries({ queryKey: ["receivables"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const sendWhatsApp = (f: Farmer | null = farmer, data = form, computed = calc, extra?: { order_no?: string | null; drying_ratio?: string | number | null }) => {
    if (!f) { toast.error("Select a farmer"); return; }
    const phone = f.whatsapp || f.mobile;
    if (!phone) { toast.error("Farmer has no WhatsApp number"); return; }
    openWhatsApp(phone, collectionMessage({
      order_no: extra?.order_no ?? null,
      farmer_name: f.name,
      mobile: phone,
      product: "Cardamom",
      bags: data.bags || null,
      raw_qty_kg: num(data.raw_qty_kg).toFixed(2),
      rate: num(data.rate).toFixed(2),
      net_amount: computed.total.toFixed(2),
      date: fmtDate(data.purchase_date),
      used_transportation: data.used_transportation === "yes",
      drying_ratio: extra?.drying_ratio ?? null,
      additional_charges: num(data.additional_charges) > 0 ? num(data.additional_charges).toFixed(2) : null,
      remarks: data.additional_comments || data.remarks || null,
    }));
  };

  /**
   * Always persists first (insert once, then update), reads the stored row back
   * so the message carries the real order number, and only then opens WhatsApp.
   */
  const persistAndSend = async (closeAfter: boolean) => {
    if (save.isPending) return;
    try {
      const f = farmer, d = form, c = calc;
      const id = await save.mutateAsync();
      const { data: saved } = await db.from("purchases")
        .select("order_no,receipt_no,drying_ratio").eq("id", id).single();
      sendWhatsApp(f, d, c, {
        order_no: saved?.order_no ?? saved?.receipt_no ?? null,
        drying_ratio: saved?.drying_ratio ?? null,
      });
      if (closeAfter) closeAndReset();
    } catch { /* toast handled */ }
  };

  const saveAndSend = () => persistAndSend(true);


  const closeAndReset = () => {
    setOpen(false);
    setStep("farmer");
    setFarmer(null);
    setFarmerSearch("");
    setEditingId(null);
    setForm({ ...emptyForm, purchase_date: todayIso() });
    setTransportDialogOpen(false);
    setTransportChoice("no");
    setTransportRateDraft(String(DEFAULT_TRANSPORT_RATE));
    setPendingSaveAction(null);
    setTransportApplyToken(0);
  };

  const openNew = () => {
    setEditingId(null);
    setFarmer(null);
    setFarmerSearch("");
    setForm({ ...emptyForm, purchase_date: todayIso() });
    setStep("farmer");
    setOpen(true);
  };

  const loadEntry = (r: any) => {
    setEditingId(r.id);
    setFarmer(r.farmer ? {
      id: r.farmer.id, name: r.farmer.name, mobile: r.farmer.mobile,
      whatsapp: r.farmer.whatsapp, district: r.farmer.district,
    } : null);
    setForm({
      purchase_date: r.purchase_date,
      farm_id: r.farm_id ?? "",
      bags: r.bags?.toString() ?? "",
      raw_qty_kg: r.raw_qty_kg?.toString() ?? "",
      rate: r.rate?.toString() ?? "0",
      used_transportation: r.used_transportation ? "yes" : "no",
      transport_rate: (r.transportation_rate_used ?? r.transport_fee_per_kg ?? DEFAULT_TRANSPORT_RATE).toString(),

      payment_status: (r.payment_status ?? "pending") as PaymentStatus,
      amount_paid: r.amount_paid?.toString() ?? "",
      additional_charges: r.additional_charges?.toString() ?? "",
      additional_comments: r.additional_comments ?? "",
      remarks: r.remarks ?? "",
    });
    setStep(r.farmer ? "details" : "farmer");
    setOpen(true);
  };

  const sendRowWa = (r: any) => {
    const phone = r.farmer?.whatsapp || r.farmer?.mobile;
    if (!phone) { toast.error("Farmer has no WhatsApp number"); return; }
    const extras = Number(r.additional_charges ?? 0);
    openWhatsApp(phone, collectionMessage({
      order_no: r.order_no ?? r.receipt_no ?? null,
      farmer_name: r.farmer?.name ?? "Farmer",
      mobile: phone,
      product: "Cardamom",
      bags: r.bags ?? null,
      raw_qty_kg: Number(r.raw_qty_kg ?? 0).toFixed(2),
      rate: Number(r.rate ?? 0).toFixed(2),
      net_amount: Number(r.gross_amount ?? 0).toFixed(2),
      date: fmtDate(r.purchase_date),
      used_transportation: !!r.used_transportation,
      drying_ratio: r.drying_ratio ?? null,
      additional_charges: extras > 0 ? extras.toFixed(2) : null,
      remarks: r.additional_comments || r.remarks || null,
    }));
  };

  const setF = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((s) => ({ ...s, [k]: v }));

  const requestSaveWithTransport = (
    action: "save" | "send" | "preview",
  ) => {
    if (save.isPending) return;

    setPendingSaveAction(action);
    setTransportChoice(form.used_transportation === "yes" ? "yes" : "no");
    setTransportRateDraft(
      form.transport_rate ||
        selectedFarm?.transportation_fee?.toString() ||
        String(DEFAULT_TRANSPORT_RATE),
    );
    setTransportDialogOpen(true);
  };

  const confirmTransportation = () => {
    const chosenRate =
      transportChoice === "yes"
        ? transportRateDraft || String(DEFAULT_TRANSPORT_RATE)
        : String(DEFAULT_TRANSPORT_RATE);

    setForm((s) => ({
      ...s,
      used_transportation: transportChoice,
      transport_rate: chosenRate,
    }));

    setTransportDialogOpen(false);
    setTransportApplyToken((value) => value + 1);
  };

  useEffect(() => {
    if (!transportApplyToken || !pendingSaveAction) return;

    const action = pendingSaveAction;

    setPendingSaveAction(null);
    setTransportApplyToken(0);

    const runSave = async () => {
      try {
        if (action === "save") {
          await save.mutateAsync();
          closeAndReset();
          navigate({ to: "/purchase", replace: true });
        } else if (action === "send") {
          await persistAndSend(true);
          navigate({ to: "/purchase", replace: true });
        } else {
          await persistAndSend(true);
          navigate({ to: "/purchase", replace: true });
        }
      } catch {
        // Errors are already handled by the existing mutation/toast logic.
      }
    };

    void runSave();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transportApplyToken]);

  const selectFarmerAndOpenDetails = async (selectedFarmer: Farmer) => {
    setFarmer(selectedFarmer);

    // For a NEW collection, always use the farmer's CURRENT saved default rate.
    // The farmer list can be stale after the rate is changed on the Farmers page,
    // so refresh the selected farmer directly from Supabase.
    if (!editingId) {
      const cachedDefaultRate = selectedFarmer.default_rate_per_kg ?? 0;

      // Apply the cached value immediately so the form updates without delay.
      setForm((s) => ({
        ...s,
        rate: String(cachedDefaultRate),
        transport_rate: s.transport_rate || String(DEFAULT_TRANSPORT_RATE),
      }));

      try {
        const latestFarmer = await getCurrentCollectionFarmer({ data: { farmerId: selectedFarmer.id } });
        if (!latestFarmer) throw new Error("Farmer not found");

        const latestDefaultRate = latestFarmer?.default_rate_per_kg ?? 0;

        setFarmer((current) =>
          current
            ? {
                ...current,
                ...latestFarmer,
                default_rate_per_kg: latestDefaultRate,
              }
            : current,
        );

        setForm((s) => ({
          ...s,
          rate: String(latestDefaultRate),
        }));
      } catch (error) {
        // Keep the cached farmer rate if the refresh fails.
        console.error(
          "[Collection Entry] Failed to refresh farmer default rate:",
          error,
        );
      }
    }

    setStep("details");
  };

  return (
    <div className="w-full max-w-[90rem] mx-auto space-y-8">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-3xl border border-border/60 hero-gradient p-8 shadow-sm">
        <div className="absolute -top-24 -right-24 size-64 rounded-full bg-brand/10 blur-3xl" aria-hidden />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-brand/10 text-brand px-3 py-1 text-xs font-medium">
              <Sparkles className="size-3.5" /> Collections
            </div>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight">Collection Entry</h1>
            <p className="mt-1.5 text-sm text-muted-foreground max-w-lg">
              Record a new cardamom collection, choose the farmer, and share the receipt on WhatsApp — all in one place.
            </p>
          </div>
          {canWrite && (
            <Button
              size="lg"
              onClick={openNew}
              className="h-12 rounded-2xl px-6 shadow-lg shadow-brand/20"
            >
              <Plus className="size-4 mr-2" /> Add New Collection Entry
            </Button>
          )}
        </div>
      </div>

      {/* Recent Entries */}
      <Card className="rounded-3xl border-border/60 shadow-sm overflow-hidden">
       <CardHeader className="border-b border-border/60 bg-muted/20">
  <div className="flex flex-wrap items-center justify-between gap-4">
    <div>
      <CardTitle className="text-base">Recent Collections</CardTitle>
      <p className="text-xs text-muted-foreground mt-0.5">
        Showing the latest collections, 50 entries per page
      </p>
    </div>

    <span className="text-xs text-muted-foreground tabular-nums">
      {recentTotal > 0 ? `${recentStart}–${recentEnd} of ${recentTotal}` : "0 entries"}
    </span>
  </div>

  <div className="relative mt-4 max-w-md">
    <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />

    <Input
      value={recentSearch}
      onChange={(e) => setRecentSearch(e.target.value)}
      placeholder="Search farmer, farm, order or receipt..."
      className="h-10 rounded-xl pl-9"
    />
  </div>
</CardHeader>
        <CardContent className="p-0">
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
            <thead className="sticky top-0 z-30 bg-background/95 backdrop-blur-md text-left shadow-sm">
              <tr>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">Order #</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">Date</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">Farmer</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground text-right">Raw Qty</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground text-right">Bags (Raw)</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground text-right">Total</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">Status</th>
                <th className="px-4 py-3 text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">&nbsp;</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {recentLoading && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Loading…</td></tr>}
              {!recentLoading && recentEntries.length === 0 && (
                <tr><td colSpan={8} className="p-10 text-center text-muted-foreground">
                  No collections yet. Tap <span className="font-medium">Add New Collection Entry</span> to begin.
                </td></tr>
              )}
              {recentEntries.map((r: any) => {
                const dispatched = r.dispatch_status === "dispatched";
                const processDone = Boolean(
                  r.drying_date &&
                  r.polishing_date &&
                  r.dry_qty_kg != null &&
                  Number(r.dry_qty_kg) > 0,
                );
                const remaining = Math.max(
                  0,
                  Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0),
                );
                const isInGodown = Boolean(godownPurchaseIds?.has(r.id) && remaining > 0);
                const locked = dispatched || processDone;
                // Completed drying/polishing and dispatched records remain
                // editable for authorized users; keep the existing View action
                // as an additional option for records that were previously locked.
                const editable = canWrite;
                const displayStatus = getCollectionDisplayStatus(r, isInGodown);
                return (
                <tr key={r.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3 tabular-nums font-mono text-xs">
                    <div className="flex flex-col items-start gap-1.5">
                      <span>{r.order_no ?? r.receipt_no ?? "—"}</span>
                      <CollectionDisplayBadge status={displayStatus} />
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div>{fmtDate(r.purchase_date)}</div>
                    {dispatchDatesLabel(r) !== "—" && (
                      <div className="text-[10px] text-muted-foreground">collected {dispatchDatesLabel(r, " + ")}</div>
                    )}
                    {r.updated_at && <div className="text-[10px] text-muted-foreground">edited {timeAgo(r.updated_at)}</div>}
                  </td>
                  <td className="px-4 py-3 font-medium">
                    <div>{r.farmer?.name ?? "—"}</div>
                    {r.farm_name_snapshot && (
                      <div className="text-[11px] text-accent-teal">
                        {r.farm_name_snapshot}{r.farm?.location ? ` · ${r.farm.location}` : ""}
                      </div>
                    )}

                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.raw_qty_kg != null ? kg(r.raw_qty_kg) : "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.bags ?? r.sacks_count ?? "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-semibold">{inr(r.gross_amount)}</td>
                  <td className="px-4 py-3">
                    <span className={cn("text-xs font-medium", paymentStatusTone(r.payment_status))}>
                      {paymentStatusLabel(r.payment_status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-1">
                      {editable && (
                        <Button size="icon" variant="ghost" className="rounded-xl" title="Edit" onClick={() => loadEntry(r)}>
                          <Pencil className="size-4" />
                        </Button>
                      )}
                      {canWrite && locked && (
                        <Button size="icon" variant="ghost" className="rounded-xl" title="View" onClick={() => setViewing(r)}>
                          <Eye className="size-4" />
                        </Button>
                      )}
                      <Button size="icon" variant="ghost" className="rounded-xl" title="Send WhatsApp" onClick={() => sendRowWa(r)}>
                        <MessageCircle className="size-4" />
                      </Button>
                      {editable && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="icon" variant="ghost" className="rounded-xl text-destructive" title="Delete">
                            <Trash2 className="size-4" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent className="rounded-2xl">
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete this collection?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This removes the entry permanently. Any recorded payments for it remain in the ledger.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => del.mutate(r.id)}>Delete</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border/60 bg-muted/10 px-4 py-3">
            <div className="text-xs text-muted-foreground tabular-nums">
              {recentTotal > 0 ? `Showing ${recentStart}–${recentEnd} of ${recentTotal}` : "No entries"}
            </div>
            {recentPageCount > 1 && (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-lg px-3"
                  disabled={recentPage === 0 || recentLoading}
                  onClick={() => setRecentPage((p) => Math.max(0, p - 1))}
                >
                  Previous
                </Button>
                <div className="hidden sm:flex items-center gap-1">
                  {Array.from({ length: recentPageCount }, (_, index) => (
                    <Button
                      key={index}
                      size="sm"
                      variant={index === recentPage ? "default" : "outline"}
                      className="h-8 min-w-8 rounded-lg px-2"
                      disabled={recentLoading}
                      onClick={() => setRecentPage(index)}
                    >
                      {index + 1}
                    </Button>
                  ))}
                </div>
                <span className="sm:hidden text-xs tabular-nums px-1.5">
                  {recentPage + 1} / {recentPageCount}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-lg px-3"
                  disabled={recentPage >= recentPageCount - 1 || recentLoading}
                  onClick={() => setRecentPage((p) => Math.min(recentPageCount - 1, p + 1))}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Add / Edit Dialog */}
      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : closeAndReset())}>
        <DialogContent className="sm:max-w-3xl p-0 gap-0 rounded-3xl overflow-hidden border-border/60"
          onPointerDownOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}>

          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border/60 bg-muted/20">
            <DialogTitle className="text-xl tracking-tight">
              {editingId ? "Edit Collection Entry" : "New Collection Entry"}
            </DialogTitle>
            <DialogDescription>
              {step === "farmer"
                ? "Step 1 of 2 — Choose the farmer this collection is from."
                : "Step 2 of 2 — Enter the collection details."}
            </DialogDescription>
            <div className="flex items-center gap-2 pt-2">
              <StepPill active={step === "farmer"} done={step === "details"} label="Farmer" />
              <div className="flex-1 h-px bg-border" />
              <StepPill active={step === "details"} done={false} label="Details" />
            </div>
          </DialogHeader>

          {step === "farmer" ? (
            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              <div className="relative">
                <Search className="size-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  autoFocus
                  placeholder="Search farmer by name, phone or district…"
                  className="pl-10 h-12 rounded-2xl"
                  value={farmerSearch}
                  onChange={(e) => setFarmerSearch(e.target.value)}
                />
              </div>

              {farmer && (
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-brand/10 border border-brand/20 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="size-9 rounded-full bg-brand/20 grid place-items-center text-brand">
                      <Check className="size-4" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{farmer.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {farmer.mobile}{farmer.district ? ` · ${farmer.district}` : ""}
                      </div>
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setFarmer(null)}>Change</Button>
                </div>
              )}

              <div className="border border-border/60 rounded-2xl overflow-hidden bg-card">
                <button
                  type="button"
                  onClick={() => { setOpen(false); navigate({ to: "/farmers", search: { new: true, from: "collection",} as any }); }}
                  className="w-full text-left px-4 py-3 flex items-center gap-3 border-b border-border/60 hover:bg-brand/10 transition-colors"
                >
                  <span className="size-8 rounded-full bg-brand/15 text-brand grid place-items-center shrink-0">
                    <Plus className="size-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold">Create new farmer</span>
                    <span className="block text-xs text-muted-foreground">Opens the Farmers page to add a new farmer</span>
                  </span>
                </button>
                <div className="max-h-80 overflow-y-auto divide-y divide-border/60">
                  {farmersLoading && <div className="p-8 text-center text-muted-foreground text-sm">Loading…</div>}
                  {!farmersLoading && filteredFarmers.length === 0 && (
                    <div className="p-8 text-center text-muted-foreground text-sm flex flex-col items-center gap-2">
                      <Users className="size-6 opacity-40" />
                      No farmers match. Use “Create new farmer” above.
                    </div>
                  )}
                  {filteredFarmers.slice(0, 200).map((f) => {
                    const selected = farmer?.id === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => selectFarmerAndOpenDetails(f)}
                        className={cn(
                          "w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-muted/50 transition-colors",
                          selected && "bg-brand/10 hover:bg-brand/15",
                        )}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{f.name}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">
                            {f.mobile}{f.district ? ` · ${f.district}` : ""}
                          </div>
                        </div>
                        {selected && <Check className="size-4 text-brand shrink-0" />}
                      </button>
                    );
                  })}
                  {filteredFarmers.length > 200 && (
                    <div className="p-3 text-center text-xs text-muted-foreground">
                      Showing first 200. Refine search to see more.
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter className="pt-2">
                <Button variant="outline" className="rounded-2xl" onClick={closeAndReset}>Cancel</Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="grid md:grid-cols-[1fr_260px] max-h-[75vh]">
              <div className="p-6 space-y-4 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => setStep("farmer")}
                  className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  <ArrowLeft className="size-3.5" /> Change farmer
                </button>

                {farmer && (
                  <div className="rounded-2xl bg-muted/40 border border-border/60 px-4 py-3">
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Farmer</div>
                    <div className="text-sm font-semibold mt-0.5">{farmer.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {farmer.mobile}{farmer.district ? ` · ${farmer.district}` : ""}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>Order Number</Label>
                    <Input className="h-11 rounded-xl bg-muted/40 font-mono text-xs" readOnly
                      value={editingId ? "existing entry" : "Auto-generated on save (R + DDMMYY + seq)"} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Date Received</Label>
                    <Input className="h-11 rounded-xl" type="date" max={todayIso()} value={form.purchase_date} onChange={(e) => setF("purchase_date", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Raw Quantity (kg)</Label>
                    <Input className="h-11 rounded-xl tabular-nums text-base" type="number" step="0.01" inputMode="decimal"
                      value={form.raw_qty_kg} onChange={(e) => setF("raw_qty_kg", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>No. of Bags<span className="text-destructive"> *</span></Label>
                    <Input className="h-11 rounded-xl" type="number" min="0" value={form.bags} onChange={(e) => setF("bags", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Rate per Kg (₹)</Label>
                    <Input className="h-11 rounded-xl tabular-nums text-base" type="number" step="0.01" inputMode="decimal"
                      value={form.rate} onChange={(e) => setF("rate", e.target.value)} />
                  </div>
                  {multiFarm ? (
                    <div className="space-y-1.5">
                      <Label>Farm<span className="text-destructive"> *</span></Label>
                      <Select value={form.farm_id} onValueChange={(v) => setF("farm_id", v)}>
                        <SelectTrigger className="h-11 rounded-xl"><SelectValue placeholder="Select farm" /></SelectTrigger>
                        <SelectContent>
                          {farms.map((f) => (
                            <SelectItem key={f.id} value={f.id}>{f.name}{f.location ? ` — ${f.location}` : ""}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {selectedFarm && (
                        <p className="text-xs text-accent-teal">
                          {selectedFarm.name}{selectedFarm.location ? ` · ${selectedFarm.location}` : ""}
                        </p>
                      )}
                      {!form.farm_id && (
                        <p className="text-xs text-destructive">This farmer has multiple farms — select one before saving.</p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <Label>Farm</Label>
                      <Input className="h-11 rounded-xl bg-muted/40" readOnly value="Default farm" />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label>Additional Charges (₹)</Label>
                    <Input className="h-11 rounded-xl tabular-nums" type="number" step="0.01" min="0"
                      value={form.additional_charges}
                      onChange={(e) => setF("additional_charges", e.target.value)}
                      placeholder="Optional — e.g. loading, misc." />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Additional Charges Comments</Label>
                    <Input className="h-11 rounded-xl" value={form.additional_comments}
                      onChange={(e) => setF("additional_comments", e.target.value)}
                      placeholder="Optional — reason / note for the extra amount" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Remarks</Label>
                  <Textarea className="rounded-xl" rows={2} value={form.remarks} onChange={(e) => setF("remarks", e.target.value)} />
                </div>
              </div>

              {/* Live calc sidebar */}
              <aside className="hidden md:flex flex-col relative overflow-hidden border-l border-border/60 bg-brand/8 p-6 gap-5">
                <div className="absolute -top-20 -right-16 size-56 rounded-full bg-brand/20 blur-3xl" aria-hidden />
                <div className="absolute -bottom-24 -left-16 size-52 rounded-full bg-accent-teal/15 blur-3xl" aria-hidden />

                <div className="relative flex items-center gap-2">
                  <span className="size-6 rounded-lg bg-brand/15 text-brand grid place-items-center">
                    <Sparkles className="size-3.5" />
                  </span>
                  <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">Live Calculation</span>
                </div>

                <div className="relative rounded-2xl border border-brand/20 bg-card/70 backdrop-blur-xl p-4 shadow-sm">
                  <div className="text-xs text-muted-foreground">Total Amount</div>
                  <div className="text-3xl font-semibold tabular-nums text-brand mt-1 leading-tight">
                    {inr(calc.total)}
                  </div>
                </div>

                <div className="relative rounded-2xl border border-border/60 bg-card/60 backdrop-blur-xl divide-y divide-border/50">
                  <Row label="Raw Quantity" value={kg(num(form.raw_qty_kg))} />
                  <Row label="Rate" value={`${inr(num(form.rate))}/kg`} muted />
                  <Row label="Transport" value={form.used_transportation === "yes" ? "Yes" : "No"} muted />
                  {calc.transport > 0 && <Row label="Collection Charge" value={inr(calc.transport)} muted />}
                </div>

                <div className="relative rounded-2xl border border-border/60 bg-card/60 backdrop-blur-xl divide-y divide-border/50">
                  <Row label="Amount Paid" value={inr(calc.paid)} />
                  <Row label="Pending" value={inr(calc.pending)} highlight />
                </div>

                <div className="relative mt-auto text-[11px] text-muted-foreground leading-relaxed">
                  Auto-calculated from quantity, rate, charges. Payment is managed on the Payments page.
                </div>
              </aside>


              <DialogFooter className="md:col-span-2 px-6 py-4 border-t border-border/60 bg-muted/20 gap-2">
                {(() => {
                  const farmMissing = farms.length > 1 && !form.farm_id;
                  const disabled = save.isPending || farmMissing;

                  return (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={disabled}
                        onClick={() => requestSaveWithTransport("preview")}
                      >
                        <Eye className="size-4 mr-2" />
                        Save & Preview WhatsApp
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => requestSaveWithTransport("send")}
                      >
                        <MessageCircle className="size-4 mr-2" />
                        {editingId ? "Update & Send" : "Save & Send"}
                      </Button>

                      <Button
                        type="button"
                        disabled={disabled}
                        onClick={() => requestSaveWithTransport("save")}
                      >
                        <Save className="size-4 mr-2" />
                        {save.isPending
                          ? "Saving..."
                          : editingId
                            ? "Update Collection"
                            : "Save Collection"}
                      </Button>
                    </>
                  );
                })()}
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Transportation confirmation before saving */}
      <Dialog
        open={transportDialogOpen}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setTransportDialogOpen(true);
            return;
          }
          setTransportDialogOpen(false);
          setPendingSaveAction(null);
        }}
      >
        <DialogContent className="sm:max-w-md rounded-3xl border-border/60 bg-card/95 backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle className="text-xl tracking-tight">
              Transportation
            </DialogTitle>
            <DialogDescription>
              Was transportation used for this collection?
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setTransportChoice("no")}
                className={cn(
                  "rounded-2xl border p-4 text-left transition-all",
                  transportChoice === "no"
                    ? "border-border bg-muted shadow-sm"
                    : "border-border/60 bg-background hover:bg-muted/50",
                )}
              >
                <div className="text-base font-semibold">No</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  No transportation charge
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTransportChoice("yes")}
                className={cn(
                  "rounded-2xl border p-4 text-left transition-all",
                  transportChoice === "yes"
                    ? "border-brand bg-brand/10 text-brand shadow-sm"
                    : "border-border/60 bg-background hover:bg-brand/5",
                )}
              >
                <div className="text-base font-semibold">Yes</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Apply transportation charge
                </div>
              </button>
            </div>

            {transportChoice === "yes" ? (
              <div className="space-y-4 rounded-2xl border border-brand/20 bg-brand/5 p-4">
                <div className="space-y-1.5">
                  <Label>Transportation Rate (₹ / kg)</Label>
                  <Input
                    className="h-11 rounded-xl tabular-nums text-base"
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={transportRateDraft}
                    onChange={(e) => setTransportRateDraft(e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Default rate is loaded from the selected farm when available.
                  </p>
                </div>

                <div className="rounded-xl border border-brand/20 bg-card/80 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-muted-foreground">
                      Raw Quantity
                    </span>
                    <span className="font-medium tabular-nums">
                      {kg(num(form.raw_qty_kg))}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-3">
                    <span className="text-sm text-muted-foreground">
                      Transportation Charge
                    </span>
                    <span className="font-semibold text-brand tabular-nums">
                      {inr(num(form.raw_qty_kg) * num(transportRateDraft))}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-border/60 bg-muted/30 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-muted-foreground">
                    Transportation Charge
                  </span>
                  <span className="font-semibold tabular-nums">
                    ₹0.00
                  </span>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setTransportDialogOpen(false);
                setPendingSaveAction(null);
              }}
            >
              Cancel
            </Button>

            <Button type="button" onClick={confirmTransportation} className="rounded-xl">
              <Save className="size-4 mr-1.5" />
              Confirm & Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View-only Dialog for locked entries */}
      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="sm:max-w-lg rounded-3xl">
          <DialogHeader>
            <DialogTitle>Collection Details</DialogTitle>
            <DialogDescription>Read-only — this entry is locked.</DialogDescription>
          </DialogHeader>
          {viewing && (
            <div className="space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Order #</span><span className="font-mono">{viewing.order_no ?? viewing.receipt_no ?? "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Date</span><span>{fmtDate(viewing.purchase_date)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Farmer</span><span className="font-medium">{viewing.farmer?.name ?? "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Raw Qty</span><span className="tabular-nums">{viewing.raw_qty_kg != null ? kg(viewing.raw_qty_kg) : "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Dry Qty</span><span className="tabular-nums">{viewing.dry_qty_kg != null ? kg(viewing.dry_qty_kg) : "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Rate</span><span className="tabular-nums">{inr(viewing.rate ?? 0)}/kg</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Total</span><span className="tabular-nums font-semibold">{inr(viewing.gross_amount ?? 0)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Paid</span><span className="tabular-nums">{inr(viewing.amount_paid ?? 0)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Pending</span><span className="tabular-nums">{inr(viewing.pending_amount ?? 0)}</span></div>
              <div className="flex justify-between items-center"><span className="text-muted-foreground">Payment</span><span className={paymentStatusTone(viewing.payment_status)}>{paymentStatusLabel(viewing.payment_status)}</span></div>
              <div className="flex justify-between items-center"><span className="text-muted-foreground">Status</span><StatusBadge status={computeCollectionStatus(viewing)} /></div>
              {viewing.remarks && <div><div className="text-muted-foreground">Remarks</div><div>{viewing.remarks}</div></div>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewing(null)}>Close</Button>
            <Button onClick={() => viewing && sendRowWa(viewing)}><MessageCircle className="size-4 mr-1.5" />Send WhatsApp</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StepPill({ active, done, label }: { active: boolean; done: boolean; label: string }) {
  return (
    <div className={cn(
      "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
      active && "bg-brand text-brand-foreground",
      done && "bg-brand/15 text-brand",
      !active && !done && "bg-muted text-muted-foreground",
    )}>
      {done ? <Check className="size-3" /> : <span className="size-1.5 rounded-full bg-current opacity-70" />}
      {label}
    </div>
  );
}

function Row({ label, value, muted, highlight }: { label: string; value: string; muted?: boolean; highlight?: boolean }) {
  return (
    <div className="flex justify-between items-center gap-3 px-4 py-2.5">
      <span className={cn("text-sm", muted ? "text-muted-foreground/70" : "text-muted-foreground")}>{label}</span>
      <span className={cn("tabular-nums font-medium text-sm", highlight && "text-brand font-semibold")}>{value}</span>
    </div>
  );
}
