import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db";
import { lotCharge, lotStorageDays, type WarehouseLot } from "@/lib/godown";
import { useAuth } from "@/lib/auth-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { inr, fmtDate, fmtDateTime, todayIso } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { Download, Truck, MessageCircle, FileSpreadsheet, FileText, Image as ImageIcon, Plus, Pencil, Trash2, Save, Wallet, ArrowDownCircle, ArrowUpCircle, IndianRupee } from "lucide-react";
import { exportFarmerExcel, exportFarmerPdf, exportFarmerJpeg, farmerExportTotals, type FarmerExportRow } from "@/lib/farmer-export";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import {
  StatusBadge, computeCollectionStatus, DISPATCH_TYPE_LABELS, DISPATCH_STATUS_LABELS,
  COLLECTION_STATUS_LABELS, dispatchStateOf, dispatchDatesLabel,
  type DispatchType, type CollectionStatus,
} from "@/lib/order-status";
import { openWhatsApp, paymentReminderMessage, bulkPaymentReminderMessage, buildWaLink } from "@/lib/whatsapp";
import { PAYMENT_STATUS_OPTIONS, paymentStatusLabel, paymentStatusTone, previousBalanceParts, type PaymentStatus } from "@/lib/payment-status";
import { releaseLotsForPurchases, dispatchPurchaseQty } from "@/lib/godown";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { useDailyRollover } from "@/hooks/use-daily-rollover";
import { useActionAnimation } from "@/components/ui/action-animation";
import { SACK_RATE } from "@/lib/sack-export";
import {
  exportStatementExcel, exportStatementPdf, exportStatementJpeg, type StatementRow,
} from "@/lib/farmer-statement";


/* -------------------------------------------------------------------------- */
/* Farmer filter dropdown                                                      */
/* -------------------------------------------------------------------------- */

function FarmerFilterSelect({
  value,
  farmers,
  onValueChange,
}: {
  value: string;
  farmers: Farmer[];
  onValueChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuRect, setMenuRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const [viewStart, setViewStart] = useState(0);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowHeight = 36;
  const visibleCount = 6;
  const options = useMemo(() => [{ id: "all", name: "All farmers" }, ...farmers], [farmers]);

  const selectedIndex = Math.max(0, options.findIndex((o) => o.id === value));
  const maxStart = Math.max(0, options.length - visibleCount);

  useEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;

      const menuHeight = 8 + visibleCount * rowHeight + 8;
      const roomBelow = window.innerHeight - rect.bottom - 8;
      const roomAbove = rect.top - 8;
      const top = roomBelow >= menuHeight || roomBelow >= roomAbove
        ? rect.bottom + 4
        : Math.max(8, rect.top - menuHeight - 4);

      setMenuRect({
        top,
        left: rect.left,
        width: rect.width,
      });
    };

    const initialStart = Math.max(0, Math.min(selectedIndex, maxStart));
    setViewStart(initialStart);
    updatePosition();

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, selectedIndex, maxStart]);

  const selected = value === "all"
    ? null
    : farmers.find((f) => f.id === value) ?? null;

  const canMoveUp = viewStart > 0;
  const canMoveDown = viewStart < maxStart;

  const setStartAndScroll = (nextStart: number) => {
    const clamped = Math.max(0, Math.min(maxStart, nextStart));
    setViewStart(clamped);
    requestAnimationFrame(() => {
      if (listRef.current) {
        listRef.current.scrollTop = clamped * rowHeight;
      }
    });
  };

  const move = (direction: -1 | 1) => {
    setStartAndScroll(viewStart + direction);
  };

  const handleListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const nextStart = Math.max(0, Math.min(maxStart, Math.round(el.scrollTop / rowHeight)));
    setViewStart(nextStart);
  };

  const menu = open && menuRect ? (
    <div
      className="fixed z-[99999] overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-2xl"
      style={{ top: menuRect.top, left: menuRect.left, width: menuRect.width }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="flex h-8 w-full items-center justify-center border-b bg-muted/30 text-muted-foreground hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-30"
        onClick={() => move(-1)}
        disabled={!canMoveUp}
        aria-label="Move farmer list up one"
      >
        ↑
      </button>

      <div
        ref={listRef}
        className="max-h-[216px] overflow-y-auto overscroll-contain p-1"
        onScroll={handleListScroll}
      >
        {options.map((option) => (
          <button
            type="button"
            key={option.id}
            className={cn(
              "flex h-9 w-full items-center rounded-sm px-2 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground",
              value === option.id && "bg-accent",
            )}
            onClick={() => {
              onValueChange(option.id);
              setOpen(false);
            }}
          >
            <span className="truncate">{option.name}</span>
          </button>
        ))}
      </div>

      <button
        type="button"
        className="flex h-8 w-full items-center justify-center border-t bg-muted/30 text-muted-foreground hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-30"
        onClick={() => move(1)}
        disabled={!canMoveDown}
        aria-label="Move farmer list down one"
      >
        ↓
      </button>
    </div>
  ) : null;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background/80 px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="truncate">{selected?.name ?? "All farmers"}</span>
        <span className="ml-2 text-muted-foreground">⌄</span>
      </button>

      {typeof document !== "undefined" ? createPortal(menu, document.body) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Shared advance-payment logic (kept in this single Payments TSX file)       */
/* -------------------------------------------------------------------------- */

type PaymentStatusValue = "pending" | "partial" | "paid";

export type PaymentAllocation = {
  advanceUsed: number;
  cashApplied: number;
  overpayment: number;
  totalApplied: number;
  newPaid: number;
  newPending: number;
  status: PaymentStatusValue;
};

const roundMoney = (value: number): number =>
  Math.round((Number(value) || 0) * 100) / 100;

const availableAdvanceFromBalance = (balance: number | null | undefined): number =>
  Math.max(0, roundMoney(-(Number(balance ?? 0))));

const balanceAfterAdvanceUse = (
  balance: number | null | undefined,
  amount: number,
): number => {
  const currentBalance = Number(balance ?? 0);
  const credit = availableAdvanceFromBalance(currentBalance);
  const used = Math.min(credit, Math.max(0, Number(amount) || 0));
  const remaining = credit - used;
  return remaining > 0.005 ? -roundMoney(remaining) : 0;
};

const balanceAfterNewAdvance = (
  balance: number | null | undefined,
  overpayment: number,
): number => {
  const currentBalance = Number(balance ?? 0);
  const existingCredit = availableAdvanceFromBalance(currentBalance);
  const addedCredit = Math.max(0, Number(overpayment) || 0);
  const totalCredit = existingCredit + addedCredit;
  return totalCredit > 0.005 ? -roundMoney(totalCredit) : 0;
};

const allocatePayment = ({
  total,
  paid,
  enteredAmount,
  availableAdvance,
  useAdvance = true,
}: {
  total: number;
  paid: number;
  enteredAmount: number;
  availableAdvance: number;
  useAdvance?: boolean;
}): PaymentAllocation => {
  const billTotal = Math.max(0, Number(total) || 0);
  const alreadyPaid = Math.min(
    billTotal,
    Math.max(0, Number(paid) || 0),
  );
  const entered = Math.max(0, Number(enteredAmount) || 0);
  const pendingBefore = Math.max(0, billTotal - alreadyPaid);

  const advanceUsed = useAdvance
    ? Math.min(
        Math.max(0, Number(availableAdvance) || 0),
        pendingBefore,
      )
    : 0;

  const cashDueAfterAdvance = Math.max(
    0,
    pendingBefore - advanceUsed,
  );

  const cashApplied = Math.min(entered, cashDueAfterAdvance);
  const overpayment = Math.max(
    0,
    entered - cashApplied,
  );

  const totalApplied = Math.min(
    pendingBefore,
    advanceUsed + cashApplied,
  );

  const newPaid = Math.min(
    billTotal,
    alreadyPaid + totalApplied,
  );

  const newPending = Math.max(
    0,
    billTotal - newPaid,
  );

  const status: PaymentStatusValue =
    newPending <= 0.005
      ? "paid"
      : newPaid > 0
        ? "partial"
        : "pending";

  return {
    advanceUsed: roundMoney(advanceUsed),
    cashApplied: roundMoney(cashApplied),
    overpayment: roundMoney(overpayment),
    totalApplied: roundMoney(totalApplied),
    newPaid: roundMoney(newPaid),
    newPending: roundMoney(newPending),
    status,
  };
};

/* -------------------------------------------------------------------------- */
/* Payments route                                                             */
/* -------------------------------------------------------------------------- */

export const Route = createFileRoute("/_authenticated/payments")({
  component: PaymentsPage,
});

type Farmer = {
  id: string;
  name: string;
  mobile: string;
  whatsapp?: string | null;
  previous_balance?: number | null;
  previous_balance_paid?: number | null;
  previous_balance_date?: string | null;
  previous_balance_note?: string | null;
  previous_balance_original?: number | null;
};

type Receivable = {
  source: "collection" | "drying" | "sorting" | "grading" | "warehouse" | "godown" | "sack" | "previous_balance";
  id: string;
  date: string;
  party: string;
  farm?: string | null;
  farm_id?: string | null;
  farmer_id: string | null;
  total: number;
  paid: number;
  pending: number;
  creditAvailable?: number;
  status: PaymentStatus;
  reference: string | null;
  weight?: number;
  raw_qty_kg?: number | null;
  dry_qty_kg?: number | null;
};

const SOURCE_LABEL: Record<string, string> = {
  collection: "Collection",
  drying: "Collection",
  sorting: "Sorting",
  grading: "Grading",
  warehouse: "Godown (Manual)",
  godown: "Godown (Auto)",
  sack: "Sack Charges",
  previous_balance: "Previous Balance",
};

type PaymentRow = {
  id: string;
  created_at: string;
  payment_date: string;
  kind: "collection" | "sorting" | "other";
  direction: "in" | "out";
  farmer_id: string | null;
  party_name: string | null;
  amount: number;
  method: string | null;
  reference_no: string | null;
  notes: string | null;
  updated_at: string | null;
  farmer: { name: string } | null;
  farm?: { name: string } | null;
  farm_id?: string | null;
};

const PAYMENTS_LEDGER_DRAFT_KEY = "routes-payments-ledger-draft-v1";
const PAYMENTS_PAY_DRAFT_KEY = "routes-payments-pay-draft-v1";
const PAYMENTS_BULK_DRAFT_KEY = "routes-payments-bulk-draft-v1";

const emptyLedger = {
  id: "" as string,
  payment_date: "",
  kind: "other" as "collection" | "sorting" | "other",
  direction: "in" as "in" | "out",
  farmer_id: "" as string,
  amount: "",
  method: "cash",
  reference_no: "",
  notes: "",
};

// Safe chunking using exact count to prevent early loop terminates or 416 range errors
const CHUNK_SIZE = 1000;
async function fetchAllChunked<T = any>(buildQuery: () => any): Promise<T[]> {
  const all: T[] = [];
  let total = 0;
  for (let offset = 0; ; offset += CHUNK_SIZE) {
    const { data, error, count } = await buildQuery().range(offset, offset + CHUNK_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    all.push(...batch);
    total = count ?? all.length;
    if (batch.length < CHUNK_SIZE || all.length >= total) break;
  }
  return all;
}

function PaymentsPage() {
  const qc = useQueryClient();
  const { play, animation } = useActionAnimation();
  const { user, canWrite } = useAuth();

  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerForm, setLedgerForm] = useState({ ...emptyLedger });

  const [payOpen, setPayOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<Receivable | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("cash");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [payDate, setPayDate] = useState("");

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMethod, setBulkMethod] = useState("cash");
  const [bulkRef, setBulkRef] = useState("");
  const [bulkNotes, setBulkNotes] = useState("");
  const [bulkDate, setBulkDate] = useState("");
  const [ledgerDraftRestored, setLedgerDraftRestored] = useState(false);
  const [payDraftRestored, setPayDraftRestored] = useState(false);
  const [bulkDraftRestored, setBulkDraftRestored] = useState(false);

  const clearLocalDraft = (key: string) => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(key);
  };

  const writeLocalDraft = (key: string, value: unknown) => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(key, JSON.stringify({ value, savedAt: Date.now() }));
    } catch { }
  };

  const readLocalDraft = <T,>(key: string): T | null => {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return (parsed?.value ?? null) as T | null;
    } catch {
      clearLocalDraft(key);
      return null;
    }
  };

  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [farmerFilter, setFarmerFilter] = useState<string>("all");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");

  const [sortBy, setSortBy] = useState<string>("date_desc");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (ledgerOpen) writeLocalDraft(PAYMENTS_LEDGER_DRAFT_KEY, ledgerForm);
  }, [ledgerOpen, ledgerForm]);

  useEffect(() => {
    if (!payOpen || !payTarget) return;
    writeLocalDraft(PAYMENTS_PAY_DRAFT_KEY, {
      targetKey: rowKey(payTarget), payAmount, payMethod, payRef, payNotes, payDate,
    });
  }, [payOpen, payTarget, payAmount, payMethod, payRef, payNotes, payDate]);

  useEffect(() => {
    if (!bulkOpen) return;
    writeLocalDraft(PAYMENTS_BULK_DRAFT_KEY, {
      selected: Array.from(selected), bulkMethod, bulkRef, bulkNotes, bulkDate,
    });
  }, [bulkOpen, selected, bulkMethod, bulkRef, bulkNotes, bulkDate]);

  const rowKey = (r: Receivable) => `${r.source}-${r.id}`;
  const toggleRow = (r: Receivable) => setSelected((s) => {
    const next = new Set(s); const k = rowKey(r);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });

  useRealtimeInvalidate(
    ["purchases", "payments", "sorting", "warehousing", "warehouse_lots", "sack_returns", "sack_payments"],
    [["receivables"], ["payments"], ["farmers"], ["dashboard"]],
    { pollMs: 2_000 },
  );
  useDailyRollover();

  const { data: farmers = [] } = useQuery({
    queryKey: ["farmers", "min"],
    queryFn: async () => {
      const { data, error } = await (supabase.from("farmers") as any)
        .select("*")
        .order("name");
      if (error) throw error;
      return (data ?? []) as Farmer[];
    },
  });

  type FarmBalanceRow = {
    id: string; farmer_id: string; name: string; opening_balance: number | null; opening_balance_original?: number | null;
    opening_balance_paid: number | null; opening_balance_date: string | null; opening_balance_note: string | null;
  };

  const { data: farmBalances = [] } = useQuery({
    queryKey: ["farms", "opening-balances"],
    queryFn: async () => {
      const { data, error } = await (supabase.from("farms") as any)
        .select(
          "id,farmer_id,name,opening_balance,opening_balance_original,opening_balance_paid,opening_balance_date,opening_balance_note",
        )
        .order("name");
      if (error) throw error;
      return (data ?? []) as FarmBalanceRow[];
    },
  });

  const farmsByFarmer = useMemo(() => {
    const map = new Map<string, FarmBalanceRow[]>();
    for (const farm of farmBalances) {
      const list = map.get(farm.farmer_id) ?? [];
      list.push(farm);
      map.set(farm.farmer_id, list);
    }
    return map;
  }, [farmBalances]);

  const { data: openingPayments = [] } = useQuery({
    queryKey: ["payments", "opening-balance"],
    queryFn: async () => {
      const data = await fetchAllChunked<any>(() =>
        (supabase.from("payments") as any)
          .select("farmer_id,farm_id,amount,reference_no,notes,direction,payment_date", { count: "exact" })
          .eq("direction", "out")
      );

      return data.filter((row: any) => {
        const reference = String(row?.reference_no ?? "").trim().toLowerCase();
        const notes = String(row?.notes ?? "").trim().toLowerCase();
        return (reference === "opening balance" || notes.includes("opening balance"));
      });
    },
  });

  const openingPaidByFarmer = useMemo(() => {
    const m = new Map<string, number>();
    for (const row of openingPayments) {
      if (!row.farmer_id || row.farm_id) continue;
      const amount = Math.max(0, Number(row.amount ?? 0));
      if (!amount) continue;
      m.set(row.farmer_id, (m.get(row.farmer_id) ?? 0) + amount);
    }
    return m;
  }, [openingPayments]);

  const openingPaidByFarm = useMemo(() => {
    const m = new Map<string, number>();
    for (const row of openingPayments) {
      if (!row.farm_id) continue;
      const amount = Math.max(0, Number(row.amount ?? 0));
      if (!amount) continue;
      m.set(row.farm_id, (m.get(row.farm_id) ?? 0) + amount);
    }
    return m;
  }, [openingPayments]);

  const { data: receivables = [], isLoading: recLoading } = useQuery({
    queryKey: ["receivables", openingPayments, farmers],
    queryFn: async () => {
      const [purData, sorData, whData] = await Promise.all([
        fetchAllChunked(() =>
          supabase
            .from("purchases")
            .select("id,purchase_date,order_no,receipt_no,gross_amount,amount_paid,pending_amount,payment_status,farmer_id,farm_id,dry_qty_kg,raw_qty_kg,net_weight,farm_name_snapshot,farm:farms(name),farmer:farmers(name)", { count: "exact" })
            .order("purchase_date", { ascending: false })
            .order("created_at", { ascending: false })
        ),
        fetchAllChunked(() =>
          supabase
            .from("sorting")
            .select("id,sort_date,receipt_no,amount,amount_paid,pending_amount,payment_status,customer_name,notes", { count: "exact" })
            .order("sort_date", { ascending: false })
        ),
        fetchAllChunked(() =>
          supabase
            .from("warehousing")
            .select("id,entry_date,reference_no,farmer_name,total_amount,warehouse_charge,amount_received,pending_amount,payment_status", { count: "exact" })
            .order("entry_date", { ascending: false })
        ),
      ]);

      const purchases: Receivable[] = purData.map((r: any) => ({
        source: "collection" as const,
        id: r.id, date: r.purchase_date, party: r.farmer?.name ?? "—",
        farm: r.farm_name_snapshot ?? r.farm?.name ?? null, farm_id: r.farm_id ?? null,
        farmer_id: r.farmer_id ?? null, total: Number(r.gross_amount ?? 0),
        paid: Number(r.amount_paid ?? 0),
        pending: Number(r.pending_amount ?? Math.max(0, Number(r.gross_amount ?? 0) - Number(r.amount_paid ?? 0))),
        status: (r.payment_status ?? "pending") as PaymentStatus, reference: r.order_no ?? r.receipt_no ?? null,
        weight: Number(r.raw_qty_kg ?? r.net_weight ?? 0), raw_qty_kg: r.raw_qty_kg != null ? Number(r.raw_qty_kg) : null,
        dry_qty_kg: r.dry_qty_kg != null ? Number(r.dry_qty_kg) : null,
      }));

      const previousBalances: Receivable[] = [];

      for (const f of farmers ?? []) {
        const explicitFarms = farmsByFarmer.get(f.id) ?? [];

        if (explicitFarms.length > 0) {
          for (const farm of explicitFarms) {
            const rawBalance = Number(farm.opening_balance ?? 0);
            const ledgerPaid = Math.max(0, Number(openingPaidByFarm.get(farm.id) ?? 0));
            const originalBalance = farm.opening_balance_original != null
              ? Number(farm.opening_balance_original)
              : rawBalance < 0 && ledgerPaid > 0
                ? Math.max(0, ledgerPaid - Math.abs(rawBalance))
                : rawBalance;
            const creditAvailable = originalBalance - ledgerPaid < 0
              ? Math.abs(originalBalance - ledgerPaid)
              : 0;
            const recordedPaid = Math.max(0, Number(farm.opening_balance_paid ?? 0));

            const total = Math.max(0, originalBalance);
            const paid = ledgerPaid > 0 ? Math.min(ledgerPaid, total) : Math.min(recordedPaid, total);
            const pending = creditAvailable > 0 ? -creditAvailable : Math.max(0, total - paid);

            if (total === 0 && paid === 0 && creditAvailable === 0) continue;

            previousBalances.push({
              source: "previous_balance", id: `opening-farm-${farm.id}`, date: "1900-01-01",
              party: f.name, farm: farm.name, farm_id: farm.id, farmer_id: f.id, total, paid, pending, creditAvailable,
              status: (pending <= 0 ? "paid" : paid > 0 ? "partial" : "pending") as PaymentStatus,
              reference: "Opening Balance", weight: 0,
            });
          }
        } else {
          const rawBalance = Number(f.previous_balance ?? 0);
          const ledgerPaid = Math.max(0, Number(openingPaidByFarmer.get(f.id) ?? 0));
          const originalBalance = f.previous_balance_original != null
            ? Number(f.previous_balance_original)
            : rawBalance < 0 && ledgerPaid > 0
              ? Math.max(0, ledgerPaid - Math.abs(rawBalance))
              : rawBalance;
          const creditAvailable = originalBalance - ledgerPaid < 0
            ? Math.abs(originalBalance - ledgerPaid)
            : 0;
          const recordedPaid = Math.max(0, Number(f.previous_balance_paid ?? 0));

          const total = Math.max(0, originalBalance);
          const paid = ledgerPaid > 0 ? Math.min(ledgerPaid, total) : Math.min(recordedPaid, total);
          const pending = creditAvailable > 0 ? -creditAvailable : Math.max(0, total - paid);

          if (total === 0 && paid === 0 && creditAvailable === 0) continue;

          previousBalances.push({
            source: "previous_balance", id: `opening-${f.id}`, date: "1900-01-01",
            party: f.name, farm: null, farm_id: null, farmer_id: f.id, total, paid, pending, creditAvailable,
            status: (pending <= 0 ? "paid" : paid > 0 ? "partial" : "pending") as PaymentStatus,
            reference: "Opening Balance", weight: 0,
          });
        }
      }

      const sortings: Receivable[] = sorData.map((r: any) => ({
        source: /^\[GRADING\]/i.test(r.notes ?? "") ? "grading" as const : "sorting" as const,
        id: r.id, date: r.sort_date, party: r.customer_name, farmer_id: null, total: Number(r.amount ?? 0),
        paid: Number(r.amount_paid ?? 0),
        pending: Number(r.pending_amount ?? Math.max(0, Number(r.amount ?? 0) - Number(r.amount_paid ?? 0))),
        status: (r.payment_status ?? "pending") as PaymentStatus, reference: r.receipt_no ?? null, weight: 0,
      }));
      const warehouses: Receivable[] = whData.map((r: any) => {
        const total = Number(r.total_amount ?? r.warehouse_charge ?? 0);
        const paid = Number(r.amount_received ?? 0);
        return {
          source: "warehouse" as const, id: r.id, date: r.entry_date, party: r.farmer_name,
          farmer_id: null, total, paid, pending: Number(r.pending_amount ?? Math.max(0, total - paid)),
          status: (r.payment_status ?? "pending") as PaymentStatus, reference: r.reference_no ?? null, weight: 0,
        };
      });

      const lotData = await fetchAllChunked(() =>
        db.from("warehouse_lots")
          .select("id,release_date,approval_date,last_collection_date,farmer_id,farmer_name,final_charge,rate_per_kg_per_day,storage_days_final,amount_received,pending_amount,payment_status,total_weight,status", { count: "exact" })
          .in("status", ["approved", "released"])
      );
        
      const godown: Receivable[] = lotData.map((r: any) => {
        const lot = r as WarehouseLot;
        const live = lot.status !== "released";
        const total = live ? Math.round(lotCharge(lot) * 100) / 100 : Number(r.final_charge ?? 0);
        const paid = Number(r.amount_received ?? 0);
        const days = live ? lotStorageDays(lot) : Number(r.storage_days_final ?? 0);
        return {
          source: "godown" as const, id: r.id, date: (live ? r.approval_date : r.release_date) ?? r.last_collection_date,
          party: r.farmer_name, farmer_id: r.farmer_id ?? null, total, paid, pending: Math.max(0, total - paid),
          status: (total > 0 && paid >= total ? "paid" : paid > 0 ? "partial" : "pending") as PaymentStatus,
          reference: live ? `In storage · ${days} day${days === 1 ? "" : "s"} @ ₹${Number(r.rate_per_kg_per_day ?? 0.1).toFixed(2)}/kg/day` : `Released · ${days} day${days === 1 ? "" : "s"}`,
          weight: Number(r.total_weight ?? 0),
        };
      }).filter((r: Receivable) => r.total > 0);

      const [sackUse, sackRet, sackPay] = await Promise.all([
        fetchAllChunked(() => db.from("purchases").select("farmer_id,purchase_date,drying_date,total_sacks_used,dry_sacks_count,farm_name_snapshot,farmer:farmers(name)", { count: "exact" })),
        fetchAllChunked(() => db.from("sack_returns").select("farmer_id,return_date,sacks_returned", { count: "exact" })),
        fetchAllChunked(() => db.from("sack_payments").select("farmer_id,payment_date,sacks_paid,amount", { count: "exact" })),
      ]);
      
      const sackMap = new Map<string, {
        name: string; farm: string | null; used: number; returned: number; paid: number; date: string;
      }>();
      const ensureSack = (id: string, name: string) => {
        let row = sackMap.get(id);
        if (!row) { row = { name, farm: null, used: 0, returned: 0, paid: 0, date: "" }; sackMap.set(id, row); }
        return row;
      };
      for (const r of sackUse) {
        if (!r.farmer_id) continue;
        const used = Number(r.total_sacks_used ?? r.dry_sacks_count ?? 0);
        if (used <= 0) continue;
        const row = ensureSack(r.farmer_id, r.farmer?.name ?? "—");
        row.used += used;
        row.farm = row.farm ?? r.farm_name_snapshot ?? null;
        const d = r.drying_date ?? r.purchase_date ?? "";
        if (d > row.date) row.date = d;
      }
      for (const r of sackRet) {
        if (!r.farmer_id) continue;
        ensureSack(r.farmer_id, "—").returned += Number(r.sacks_returned ?? 0);
      }
      for (const r of sackPay) {
        if (!r.farmer_id) continue;
        ensureSack(r.farmer_id, "—").paid += Number(r.amount ?? Number(r.sacks_paid ?? 0) * SACK_RATE);
      }
      const sacks: Receivable[] = [];
      for (const [farmer_id, s] of sackMap.entries()) {
        const billableSacks = Math.max(0, s.used - s.returned);
        const total = billableSacks * SACK_RATE;
        const paid = Math.min(s.paid, total);
        const pending = Math.max(0, total - paid);
        const date = s.date || todayIso();

        if (total > 0) {
          sacks.push({
            source: "sack" as const, id: farmer_id, date, party: s.name, farm: s.farm, farmer_id,
            total, paid, pending,
            status: (pending <= 0 ? "paid" : paid > 0 ? "partial" : "pending") as PaymentStatus,
            reference: `${billableSacks} sacks @ ₹${SACK_RATE}`, weight: 0,
          });
        }

        const credit = Math.round(Math.max(0, s.paid - total) * 100) / 100;
        if (credit > 0) {
          sacks.push({
            source: "sack" as const, id: `${farmer_id}:sack-credit`, date, party: s.name, farm: s.farm, farmer_id,
            total: -credit, paid: 0, pending: -credit, status: "pending" as PaymentStatus,
            reference: `Sack return credit — ₹${credit.toFixed(2)} deducted from total due`, weight: 0,
          });
        }
      }

      return [...previousBalances, ...purchases, ...sortings, ...warehouses, ...godown, ...sacks];
    },
  });

  useEffect(() => {
    if (recLoading) return;

    const payDraft = readLocalDraft<{
      targetKey: string; payAmount: string; payMethod: string; payRef: string; payNotes: string; payDate: string;
    }>(PAYMENTS_PAY_DRAFT_KEY);

    if (payDraft && !payOpen) {
      const target = receivables.find((r) => rowKey(r) === payDraft.targetKey);
      if (target) {
        setPayTarget(target);
        setPayAmount(payDraft.payAmount ?? "");
        setPayMethod(payDraft.payMethod ?? "cash");
        setPayRef(payDraft.payRef ?? "");
        setPayNotes(payDraft.payNotes ?? "");
        setPayDate(payDraft.payDate ?? "");
        setPayOpen(true);
        setPayDraftRestored(true);
      } else {
        clearLocalDraft(PAYMENTS_PAY_DRAFT_KEY);
      }
    }

    const ledgerDraft = readLocalDraft<typeof emptyLedger>(PAYMENTS_LEDGER_DRAFT_KEY);
    if (ledgerDraft && !ledgerOpen) {
      setLedgerForm({ ...emptyLedger, ...ledgerDraft });
      setLedgerOpen(true);
      setLedgerDraftRestored(true);
    }

    const bulkDraft = readLocalDraft<{
      selected: string[]; bulkMethod: string; bulkRef: string; bulkNotes: string; bulkDate: string;
    }>(PAYMENTS_BULK_DRAFT_KEY);

    if (bulkDraft && !bulkOpen) {
      const validKeys = new Set(receivables.map(rowKey));
      const restoredSelected = new Set((bulkDraft.selected ?? []).filter((k) => validKeys.has(k)));
      setSelected(restoredSelected);
      setBulkMethod(bulkDraft.bulkMethod ?? "cash");
      setBulkRef(bulkDraft.bulkRef ?? "");
      setBulkNotes(bulkDraft.bulkNotes ?? "");
      setBulkDate(bulkDraft.bulkDate ?? "");
      setBulkOpen(true);
      setBulkDraftRestored(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recLoading]);

  const { data: ledgerRows = [], isLoading: ledgerLoading } = useQuery({
    queryKey: ["payments", "ledger"],
    queryFn: async () => {
      return fetchAllChunked<PaymentRow>(() =>
        supabase.from("payments")
          .select("*, farmer:farmers(name), farm:farms(name)")
          .order("payment_date", { ascending: false })
          .order("created_at", { ascending: false }),
      );
    },
  });

  const { data: paymentFacts = [] } = useQuery({
    queryKey: ["payments", "facts"],
    queryFn: async () => {
      const data = await fetchAllChunked(() => supabase.from("payments")
        .select("id,payment_date,amount,direction,farmer_id,party_name", { count: "exact" })
        .order("payment_date", { ascending: false }));
      return data as unknown as {
        id: string; payment_date: string; amount: number;
        direction: "in" | "out"; farmer_id: string | null; party_name: string | null;
      }[];
    },
  });

  const selectedFarmer = useMemo(() => farmers.find((f) => f.id === farmerFilter) ?? null, [farmers, farmerFilter]);

  const matchesFarmer = useMemo(() => {
    if (farmerFilter === "all" || !selectedFarmer) return () => true;
    const name = selectedFarmer.name.trim().toLowerCase();
    return (r: { farmer_id: string | null; party: string }) =>
      r.farmer_id === selectedFarmer.id || r.party.trim().toLowerCase() === name;
  }, [farmerFilter, selectedFarmer]);

  const period = useMemo(() => {
    if (!fromDate && !toDate) return null;
    const start = fromDate || "0000-01-01";
    const end = toDate || "9999-12-31";
    const label = `${fromDate ? fmtDate(fromDate) : "Beginning"} – ${toDate ? fmtDate(toDate) : "Today"}`;
    return { start, end, label, prevLabel: `Before ${fromDate ? fmtDate(fromDate) : "start"}` };
  }, [fromDate, toDate]);

  const scopedReceivables = useMemo(() => receivables.filter((r) => matchesFarmer(r)), [receivables, matchesFarmer]);

  const scopedPayments = useMemo(() => {
    if (farmerFilter === "all" || !selectedFarmer) return paymentFacts;
    const name = selectedFarmer.name.trim().toLowerCase();
    return paymentFacts.filter((p) => p.farmer_id === selectedFarmer.id || (p.party_name ?? "").trim().toLowerCase() === name);
  }, [paymentFacts, farmerFilter, selectedFarmer]);

  const currentBalanceByFarmer = useMemo(() => {
    const billed = new Map<string, number>();
    const paid = new Map<string, number>();

    // Match every receivable to its farmer. Older Sorting/Warehouse rows may
    // not have farmer_id populated, so fall back to the saved farmer name.
    const farmerByName = new Map(
      farmers.map((f) => [f.name.trim().toLowerCase(), f.id]),
    );

    for (const r of receivables) {
      // Opening balances are added from the immutable original fields below.
      // Do not count those rows here or they would be doubled.
      if (r.source === "previous_balance") continue;

      const farmerId = r.farmer_id ?? farmerByName.get(r.party.trim().toLowerCase());
      if (!farmerId) continue;
      billed.set(farmerId, (billed.get(farmerId) ?? 0) + Number(r.total ?? 0));
    }

    for (const p of paymentFacts) {
      if (p.direction !== "out") continue;
      const farmerId =
        p.farmer_id ??
        farmerByName.get((p.party_name ?? "").trim().toLowerCase());
      if (!farmerId) continue;
      paid.set(
        farmerId,
        (paid.get(farmerId) ?? 0) + Math.max(0, Number(p.amount ?? 0)),
      );
    }

    const result = new Map<string, number>();
    for (const f of farmers) {
      const rawPrevious = Number(f.previous_balance ?? 0);
      const openingPaid = Number(openingPaidByFarmer.get(f.id) ?? 0);
      const originalPrevious =
        f.previous_balance_original != null
          ? Number(f.previous_balance_original)
          : rawPrevious < 0 && openingPaid > 0
            ? Math.max(0, openingPaid - Math.abs(rawPrevious))
            : rawPrevious;

      const farmOpeningTotal = (farmsByFarmer.get(f.id) ?? []).reduce(
        (sum, farm) => {
          const original =
            farm.opening_balance_original != null
              ? Number(farm.opening_balance_original)
              : Number(farm.opening_balance ?? 0);
          return sum + original;
        },
        0,
      );

      // Explicit farm openings replace the legacy farmer-level opening balance.
      const hasExplicitFarms = (farmsByFarmer.get(f.id) ?? []).length > 0;
      const effectivePrevious = hasExplicitFarms ? 0 : originalPrevious;

      result.set(
        f.id,
        roundMoney(
          effectivePrevious +
            farmOpeningTotal +
            (billed.get(f.id) ?? 0) -
            (paid.get(f.id) ?? 0),
        ),
      );
    }

    return result;
  }, [receivables, paymentFacts, farmers, farmsByFarmer, openingPaidByFarmer]);

  // New collection records persist the advance-adjusted amount_paid/pending_amount.
  // Do not apply the same advance a second time on the Payments display.
  const displayReceivables = receivables;
  const scopedDisplayReceivables = useMemo(() => displayReceivables.filter((r) => matchesFarmer(r)), [displayReceivables, matchesFarmer]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    // Always start from the farmer-scoped universe. This keeps the table, CSV,
    // and farmer PDF/JPEG/Excel statements limited to the selected farmer.
    const list = scopedDisplayReceivables.filter((r) => {
      if (sourceFilter !== "all" && r.source !== sourceFilter) return false;
      if (statusFilter !== "all" && r.source !== "previous_balance" && r.status !== statusFilter) return false;
      if (period && r.source !== "previous_balance" && !(r.date >= period.start && r.date <= period.end)) return false;
      if (s && !(r.party.toLowerCase().includes(s) || (r.reference ?? "").toLowerCase().includes(s))) return false;
      return true;
    });
    switch (sortBy) {
      case "date_asc": list.sort((a, b) => a.date.localeCompare(b.date)); break;
      case "date_desc": list.sort((a, b) => b.date.localeCompare(a.date)); break;
      case "farmer": list.sort((a, b) => a.party.localeCompare(b.party)); break;
      case "pending_desc": list.sort((a, b) => b.pending - a.pending); break;
      case "paid_desc": list.sort((a, b) => b.paid - a.paid); break;
    }
    return list;
  }, [scopedDisplayReceivables, sourceFilter, statusFilter, q, sortBy, period]);

  // Keep the expensive unmatched-ledger scan farmer-scoped. The previous
  // implementation scanned the entire payments ledger every time a farmer was
  // selected, which could make the breakdown/pending totals appear frozen for
  // a long time on larger datasets.
  const scopedLedgerRows = useMemo(() => {
    if (farmerFilter === "all" || !selectedFarmer) return ledgerRows;
    const farmerId = selectedFarmer.id;
    const farmerName = selectedFarmer.name.trim().toLowerCase();
    return ledgerRows.filter((row) =>
      row.farmer_id === farmerId ||
      (row.party_name ?? "").trim().toLowerCase() === farmerName,
    );
  }, [ledgerRows, farmerFilter, selectedFarmer]);

  const ledgerOnlyPaid = useMemo(() => {
    const reflectedKeys = new Set<string>();
    for (const r of scopedReceivables) {
      const reference = String(r.reference ?? "").trim().toLowerCase();
      if (!reference) continue;
      reflectedKeys.add([r.farmer_id ?? "", r.farm_id ?? "", reference].join("|"));
    }
    let total = 0;
    for (const row of scopedLedgerRows) {
      if (row.direction !== "out") continue;
      const amount = Math.max(0, Number(row.amount ?? 0));
      if (!amount) continue;
      const reference = String(row.reference_no ?? "").trim().toLowerCase();
      if (reference) {
        const key = [row.farmer_id ?? "", row.farm_id ?? "", reference].join("|");
        if (reflectedKeys.has(key)) continue;
      }
      total += amount;
    }
    return total;
  }, [scopedLedgerRows, scopedReceivables]);

  const totals = useMemo(() => {
    const receivableTotal = filtered.reduce((s, r) => s + r.total, 0);
    const receivablePaid = filtered.reduce((s, r) => s + r.paid, 0);
    const receivablePending = filtered.reduce((s, r) => s + r.pending, 0);
    const useLedgerAdjustment = sourceFilter === "all" && statusFilter === "all" && !q.trim();
    const extraPaid = useLedgerAdjustment ? ledgerOnlyPaid : 0;
    return {
      total: receivableTotal,
      paid: receivablePaid + extraPaid,
      pending: Math.max(0, receivablePending - extraPaid),
    };
  }, [filtered, sourceFilter, statusFilter, q, ledgerOnlyPaid]);

  const bySource = useMemo(() => {
    const map = new Map<string, { source: string; total: number; paid: number; pending: number; count: number }>();
    for (const r of scopedDisplayReceivables) {
      if (period && r.source !== "previous_balance" && !(r.date >= period.start && r.date <= period.end)) continue;
      const cur = map.get(r.source) ?? { source: r.source, total: 0, paid: 0, pending: 0, count: 0 };
      cur.total += r.total; cur.paid += r.paid; cur.pending += r.pending; cur.count += 1;
      map.set(r.source, cur);
    }
    const useLedgerAdjustment = !period;
    if (useLedgerAdjustment && ledgerOnlyPaid > 0) {
      const previous = map.get("previous_balance") ?? { source: "previous_balance", total: 0, paid: 0, pending: 0, count: 0 };
      previous.paid += ledgerOnlyPaid;
      previous.pending -= ledgerOnlyPaid;
      map.set("previous_balance", previous);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [scopedDisplayReceivables, period, ledgerOnlyPaid]);

  const overall = useMemo(() => {
    const payable = scopedDisplayReceivables.reduce((s, r) => s + r.total, 0);
    const receivablePaid = scopedDisplayReceivables.reduce((s, r) => s + r.paid, 0);
    const paid = receivablePaid + ledgerOnlyPaid;
    return { payable, paid, pending: payable - paid };
  }, [scopedDisplayReceivables, ledgerOnlyPaid]);

  const farmerSummary = useMemo(() => {
    if (farmerFilter === "all" || !selectedFarmer) return null;
    const out = scopedPayments.filter((p) => p.direction === "out");
    const dates = out.map((p) => p.payment_date).sort();
    const explicitFarms = farmsByFarmer.get(selectedFarmer.id) ?? [];
    const hasExplicitFarms = explicitFarms.length > 0;
    const farmOpeningTotal = explicitFarms.reduce((sum, farm) => {
      const original = farm.opening_balance_original != null
        ? Number(farm.opening_balance_original)
        : Number(farm.opening_balance ?? 0);
      return sum + original;
    }, 0);
    const originalPrevious = hasExplicitFarms
      ? farmOpeningTotal
      : selectedFarmer.previous_balance_original != null
        ? Number(selectedFarmer.previous_balance_original)
        : (() => {
            const raw = Number(selectedFarmer.previous_balance ?? 0);
            const openingPaid = Number(openingPaidByFarmer.get(selectedFarmer.id) ?? 0);
            return raw < 0 && openingPaid > 0 ? Math.max(0, openingPaid - Math.abs(raw)) : raw;
          })();
    const currentBalance = Number(currentBalanceByFarmer.get(selectedFarmer.id) ?? 0);

    return {
      name: selectedFarmer.name,
      purchases: scopedDisplayReceivables.filter((r) => r.source !== "previous_balance").reduce((s, r) => s + r.total, 0),
      previousBalance: originalPrevious,
      payable: scopedDisplayReceivables.reduce((s, r) => s + r.total, 0),
      paid: out.reduce((s, p) => s + Number(p.amount ?? 0), 0),
      currentBalance,
      paymentsCount: out.length,
      lastPaymentDate: dates.length ? dates[dates.length - 1] : null,
      weight: scopedDisplayReceivables.reduce((s, r) => s + (r.weight ?? 0), 0),
    };
  }, [farmerFilter, selectedFarmer, scopedDisplayReceivables, scopedPayments, openingPaidByFarmer, currentBalanceByFarmer, farmsByFarmer]);

  const advanceByFarmer = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of farmers) {
      const current = Number(currentBalanceByFarmer.get(f.id) ?? 0);
      if (current < 0) m.set(f.id, Math.abs(current));
    }
    return m;
  }, [farmers, currentBalanceByFarmer]);

  const payAdvanceAvailable = payTarget?.farmer_id
    ? (advanceByFarmer.get(payTarget.farmer_id) ?? 0)
    : 0;
  const payAdvanceApplied = payTarget ? Math.min(payAdvanceAvailable, payTarget.pending) : 0;

  const monthly = useMemo(() => {
    if (!period) return null;
    const before = scopedDisplayReceivables.filter((r) => r.date < period.start);
    const openingBilled = before.reduce((s, r) => s + r.total, 0);
    const openingPaid = before.reduce((s, r) => s + r.paid, 0);
    const opening = Math.max(0, openingBilled - openingPaid);
    const inMonth = scopedDisplayReceivables.filter((r) => r.date >= period.start && r.date <= period.end);
    const purchases = inMonth.reduce((s, r) => s + r.total, 0);
    const payments = scopedPayments
      .filter((p) => p.direction === "out" && p.payment_date >= period.start && p.payment_date <= period.end)
      .reduce((s, p) => s + Number(p.amount ?? 0), 0);
    return {
      opening, purchases, payments,
      pending: inMonth.reduce((s, r) => s + r.pending, 0),
      closing: opening + purchases - payments,
      label: period.label, prevLabel: period.prevLabel,
    };
  }, [period, scopedDisplayReceivables, scopedPayments]);

  const sendReminders = () => {
    const chosen = filtered.filter((r) => selected.has(rowKey(r)) && r.pending > 0);
    if (!chosen.length) { toast.error("Select at least one pending receivable"); return; }
    const groups = new Map<string, { party: string; farmer_id: string | null; items: typeof chosen }>();
    for (const r of chosen) {
      const key = r.farmer_id ?? `name:${r.party.trim().toLowerCase()}`;
      const existing = groups.get(key);
      if (existing) existing.items.push(r);
      else groups.set(key, { party: r.party, farmer_id: r.farmer_id, items: [r] });
    }
    const asOf = fmtDate(new Date());
    const serviceOf = (source: string) =>
      source === "collection" || source === "drying" ? "Cardamom Collection"
        : source === "sorting" ? "Cardamom Sorting"
        : source === "grading" ? "Cardamom Grading"
        : source === "sack" ? "Sack Charges"
        : "Cardamom Warehousing";
    const list = [...groups.values()];

    const prevBalanceFor = (farmer_id: string | null, party: string) => {
      if (!period) return 0;
      const key = party.trim().toLowerCase();
      const rows = scopedReceivables.filter((r) =>
        r.date < period.start &&
        (farmer_id ? r.farmer_id === farmer_id : r.party.trim().toLowerCase() === key),
      );
      return Math.max(0, Math.round(rows.reduce((s, r) => s + r.pending, 0) * 100) / 100);
    };
    const itemsOf = (items: typeof chosen) =>
      items.map((r) => ({
        service: serviceOf(r.source), reference: r.reference,
        date: r.date ? fmtDate(r.date) : null, pending: r.pending, total: r.total,
      }));

    if (list.length > 1) {
      const parties = list.map((g) => {
        const prev = prevBalanceFor(g.farmer_id, g.party);
        return {
          party_name: g.party, items: itemsOf(g.items), previous_balance: prev,
          total_outstanding: prev + g.items.reduce((s, r) => s + r.pending, 0),
        };
      });
      const msg = bulkPaymentReminderMessage({
        as_of_date: asOf, parties, grand_total: parties.reduce((s, p) => s + p.total_outstanding, 0),
      });
      window.open(buildWaLink("", msg), "_blank", "noopener,noreferrer");
      toast.success(`Combined reminder for ${list.length} parties ready`);
      setSelected(new Set());
      return;
    }

    const g = list[0];
    const farmer = g.farmer_id ? farmers.find((f) => f.id === g.farmer_id) : farmers.find((f) => f.name.toLowerCase() === g.party.toLowerCase());
    const phone = ((farmer as any)?.whatsapp ?? farmer?.mobile ?? "").trim();
    if (!phone) { toast.error(`No WhatsApp/mobile number saved for ${g.party}`); return; }
    const prev = prevBalanceFor(g.farmer_id, g.party);
    openWhatsApp(phone, paymentReminderMessage({
      party_name: g.party, as_of_date: asOf, items: itemsOf(g.items),
      previous_balance: prev, previous_balance_label: period ? `Previous Balance (before ${period.label})` : "Previous Balance",
      total_outstanding: prev + g.items.reduce((s, r) => s + r.pending, 0),
    }));
    toast.success("Opened WhatsApp reminder");
    setSelected(new Set());
  };

  const openPay = (r: Receivable) => {
    const availableAdvance = r.farmer_id ? (advanceByFarmer.get(r.farmer_id) ?? 0) : 0;
    const advanceToApply = Math.min(availableAdvance, Math.max(0, r.pending));
    const cashDue = Math.max(0, r.pending - advanceToApply);
    const draft = readLocalDraft<{ targetKey: string; payAmount: string; payMethod: string; payRef: string; payNotes: string; payDate: string; }>(PAYMENTS_PAY_DRAFT_KEY);

    if (draft?.targetKey === rowKey(r)) {
      setPayTarget(r);
      setPayAmount(draft.payAmount ?? cashDue.toFixed(2));
      setPayMethod(draft.payMethod ?? "cash");
      setPayRef(draft.payRef ?? "");
      setPayNotes(draft.payNotes ?? "");
      setPayDate(draft.payDate ?? "");
      setPayDraftRestored(true);
    } else {
      setPayTarget(r);
      setPayAmount(cashDue.toFixed(2));
      setPayMethod("cash");
      setPayRef("");
      setPayNotes("");
      setPayDate("");
      setPayDraftRestored(false);
    }
    setPayOpen(true);
  };

  const recordPayment = useMutation({
    mutationFn: async () => {
      if (!payTarget) throw new Error("Missing target");

      const enteredAmount = Number(payAmount || 0);
      if (!Number.isFinite(enteredAmount) || enteredAmount < 0) throw new Error("Enter a valid amount");
      if (!payDate) throw new Error("Select the payment date");

      const advanceAvailable = payTarget.farmer_id
        ? (advanceByFarmer.get(payTarget.farmer_id) ?? 0)
        : 0;
      // The Amount field is the CASH amount the user wants to pay.
      // The dialog has already shown/allowed the existing advance to cover
      // part of the pending amount, so include that advance in the total
      // amount offered to the allocator rather than consuming it twice.
      const advancePreApplied = payTarget.source !== "previous_balance"
        ? Math.min(advanceAvailable, Math.max(0, payTarget.pending))
        : 0;

      const allocation = allocatePayment({
        total: payTarget.total,
        paid: payTarget.paid,
        enteredAmount: enteredAmount + advancePreApplied,
        availableAdvance: advanceAvailable,
        useAdvance: payTarget.source !== "previous_balance",
      });

      const advanceUsed = allocation.advanceUsed;
      const cashAppliedToBill = allocation.cashApplied;
      const overpayment = allocation.overpayment;
      const totalAppliedToBill = allocation.totalApplied;
      const newPaid = allocation.newPaid;
      const newPending = allocation.newPending;
      const newStatus = allocation.status as PaymentStatus;

      // 1. Existing advance is consumed logically through the live balance.
      // Do not mutate previous_balance/opening_balance; those fields are immutable historical values.


      // 2. Direct Payment Against Existing Opening Balance
      // Previous Balance is immutable. Recording this payment in the ledger is
      // what reduces Current Balance while Previous Balance remains unchanged.
      if (payTarget.source === "previous_balance" && !payTarget.farmer_id) {
        throw new Error("Previous balance is not linked to a farmer");
      }

      // 3. Sack Payment
      else if (payTarget.source === "sack") {
        if (cashAppliedToBill > 0) {
          const insSack = await db.from("sack_payments").insert({
            farmer_id: payTarget.farmer_id, payment_date: payDate,
            sacks_paid: Math.round(cashAppliedToBill / SACK_RATE), rate_per_sack: SACK_RATE, amount: cashAppliedToBill,
            method: payMethod || null, notes: payNotes || "Sack charges payment",
          } as any);
          if (insSack.error) throw insSack.error;
        }
      }
      // 4. Normal Receivable 
      else {
        const table = payTarget.source === "godown" ? "warehouse_lots"
            : payTarget.source === "warehouse" ? "warehousing"
            : payTarget.source === "sorting" || payTarget.source === "grading" ? "sorting" : "purchases";
        const paidField = payTarget.source === "warehouse" || payTarget.source === "godown" ? "amount_received" : "amount_paid";
        const upd = await db.from(table).update({
            [paidField]: newPaid, pending_amount: newPending, payment_status: newStatus,
          } as any).eq("id", payTarget.id);
        if (upd.error) throw upd.error;
      }

      // 5. Overpayments automatically become Current Balance credit.
      // The full payment amount is stored in the ledger; no historical opening
      // balance field is modified.

      // 6. Save Ledger Entry
      const kind = payTarget.source === "sorting" || payTarget.source === "grading" ? "sorting" : "collection";
      const paymentNotes = payNotes || `Payment against ${SOURCE_LABEL[payTarget.source] ?? payTarget.source} #${payTarget.reference ?? payTarget.id.slice(0, 8)}`;
      const extraNotes = [
        advanceUsed > 0 ? `₹${advanceUsed.toFixed(2)} adjusted from existing advance` : null,
        overpayment > 0 ? `₹${overpayment.toFixed(2)} added to farmer Current Balance as advance` : null,
      ].filter(Boolean).join(" · ");

      // A pure advance adjustment is an accounting allocation, not a new cash
      // movement, so do not create a zero-value ledger row.
      if (enteredAmount > 0) {
        const ins = await supabase.from("payments").insert({
            payment_date: payDate, kind, direction: "out", farmer_id: payTarget.farmer_id,
            party_name: payTarget.farmer_id ? null : payTarget.party, amount: enteredAmount,
            method: payMethod || null, reference_no: payRef || payTarget.reference || null,
            notes: extraNotes ? `${paymentNotes} (${extraNotes})` : paymentNotes, created_by: user?.id ?? null,
          });

        if (ins.error) throw ins.error;
      }
    },

    onSuccess: () => {
      play("payment", "Payment recorded");
      toast.success("Payment recorded");
      qc.invalidateQueries({ queryKey: ["receivables"] });
      qc.invalidateQueries({ queryKey: ["farmers"] });
      qc.invalidateQueries({ queryKey: ["farms"] });
      qc.invalidateQueries({ queryKey: ["payments"] });
      qc.invalidateQueries({ queryKey: ["purchases"] });
      qc.invalidateQueries({ queryKey: ["sorting"] });
      qc.invalidateQueries({ queryKey: ["sacks"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      setPayOpen(false);
      setPayTarget(null);
      setPayDraftRestored(false);
      clearLocalDraft(PAYMENTS_PAY_DRAFT_KEY);
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not record payment"),
  });

  const bulkSelected = useMemo(
    () => filtered.filter((r) => selected.has(rowKey(r)) && r.pending > 0),
    [filtered, selected],
  );
  const bulkTotalPending = useMemo(
    () => bulkSelected.reduce((s, r) => s + r.pending, 0),
    [bulkSelected],
  );

  const partyKey = (r: Receivable) => r.party.trim().toLowerCase();
  const bulkPartyCount = useMemo(
    () => new Set(bulkSelected.map(partyKey)).size,
    [bulkSelected],
  );

  const openBulkPay = () => {
    if (!bulkSelected.length) { toast.error("Select at least one pending receivable"); return; }
    if (bulkPartyCount > 1) { toast.error("Bulk Payment can only be processed for one farmer at a time. Please select records for a single farmer."); return; }

    const draft = readLocalDraft<{
      selected: string[]; bulkMethod: string; bulkRef: string; bulkNotes: string; bulkDate: string;
    }>(PAYMENTS_BULK_DRAFT_KEY);

    if (draft?.selected?.length) {
      const selectedKeys = new Set(draft.selected);
      const matchesCurrent = bulkSelected.every((r) => selectedKeys.has(rowKey(r)));
      if (matchesCurrent) {
        setSelected(new Set(draft.selected));
        setBulkMethod(draft.bulkMethod ?? "cash");
        setBulkRef(draft.bulkRef ?? "");
        setBulkNotes(draft.bulkNotes ?? "");
        setBulkDate(draft.bulkDate ?? "");
        setBulkDraftRestored(true);
        setBulkOpen(true);
        return;
      }
    }

    setBulkMethod("cash");
    setBulkRef("");
    setBulkNotes("");
    setBulkDate("");
    setBulkDraftRestored(false);
    setBulkOpen(true);
  };

  const recordBulkPayment = useMutation({
    mutationFn: async () => {
      if (!bulkSelected.length) throw new Error("No receivables selected");
      if (!bulkDate) throw new Error("Select the payment date");
      if (bulkPartyCount > 1) throw new Error("Bulk Payment can only be processed for one farmer at a time. Please select records for a single farmer.");
      const remainingAdvance = new Map<string, number>();
      for (const r of bulkSelected) {
        const capped = Math.max(0, Number(r.pending ?? 0));
        const farmerKey = r.farmer_id ?? "";
        const availableAdvance = r.source === "previous_balance"
          ? 0
          : (remainingAdvance.has(farmerKey)
              ? Number(remainingAdvance.get(farmerKey) ?? 0)
              : Number(advanceByFarmer.get(farmerKey) ?? 0));
        const allocation = allocatePayment({
          total: r.total,
          paid: r.paid,
          enteredAmount: capped,
          availableAdvance,
          useAdvance: r.source !== "previous_balance",
        });
        if (r.farmer_id) {
          remainingAdvance.set(r.farmer_id, Math.max(0, availableAdvance - allocation.advanceUsed));
        }
        const newPaid = allocation.newPaid;
        const cashLedgerAmount = Math.max(0, capped - allocation.advanceUsed);
        if (r.source === "previous_balance") {
          if (!r.farmer_id) throw new Error("Previous balance is not linked to a farmer");
          // Immutable Previous Balance: bulk payment is recorded only in the
          // payments ledger; Current Balance changes from the ledger entry.

        } else if (r.source === "sack") {
          const insSack = await db.from("sack_payments").insert({
            farmer_id: r.farmer_id,
            payment_date: bulkDate,
            sacks_paid: Math.round(capped / SACK_RATE),
            rate_per_sack: SACK_RATE,
            amount: capped,
            method: bulkMethod || null,
            notes: bulkNotes || "Sack charges payment",
          } as any);
          if (insSack.error) throw insSack.error;
        } else {
          const table = r.source === "godown"
            ? "warehouse_lots"
            : r.source === "warehouse"
            ? "warehousing"
            : (r.source === "sorting" || r.source === "grading") ? "sorting" : "purchases";
          const paidField = (r.source === "warehouse" || r.source === "godown") ? "amount_received" : "amount_paid";
          const upd = await db.from(table)
            .update({ [paidField]: newPaid, pending_amount: 0, payment_status: "paid" } as any)
            .eq("id", r.id);
          if (upd.error) throw upd.error;
        }

        const kind = (r.source === "sorting" || r.source === "grading") ? "sorting" : "collection";
        if (cashLedgerAmount > 0) {
          const ins = await supabase.from("payments").insert({
            payment_date: bulkDate,
            kind, direction: "out",
            farmer_id: r.farmer_id,
            party_name: r.farmer_id ? null : r.party,
            amount: cashLedgerAmount,
            method: bulkMethod || null,
            reference_no: bulkRef || r.reference || null,
            notes: bulkNotes || `Bulk payment against ${SOURCE_LABEL[r.source] ?? r.source} #${r.reference ?? r.id.slice(0, 8)}`,
            created_by: user?.id ?? null,
          });
          if (ins.error) throw ins.error;
        }
      }
    },
    onSuccess: () => {
      play("payment", `Recorded ${bulkSelected.length} payment${bulkSelected.length > 1 ? "s" : ""}`);
      toast.success(`Recorded ${bulkSelected.length} payment${bulkSelected.length > 1 ? "s" : ""}`);
      qc.invalidateQueries({ queryKey: ["receivables"] });
      qc.invalidateQueries({ queryKey: ["payments"] });
      qc.invalidateQueries({ queryKey: ["purchases"] });
      qc.invalidateQueries({ queryKey: ["sorting"] });
      qc.invalidateQueries({ queryKey: ["sacks"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      setBulkOpen(false);
      setSelected(new Set());
      setBulkDraftRestored(false);
      clearLocalDraft(PAYMENTS_BULK_DRAFT_KEY);
    },
    onError: (e: any) => toast.error(e.message),
  });

  const saveLedger = useMutation({
    mutationFn: async () => {
      const amt = Number(ledgerForm.amount || 0);
      if (!ledgerForm.farmer_id) throw new Error("Select a farmer");
      if (!amt) throw new Error("Amount is required");
      if (!ledgerForm.payment_date) throw new Error("Select the date");
      const payload = {
        payment_date: ledgerForm.payment_date,
        kind: ledgerForm.kind,
        direction: ledgerForm.direction,
        farmer_id: ledgerForm.farmer_id,
        party_name: null,
        amount: amt,
        method: ledgerForm.method || null,
        reference_no: ledgerForm.reference_no || null,
        notes: ledgerForm.notes || null,
        created_by: user?.id ?? null,
      };
      if (ledgerForm.id) {
        const { error } = await supabase.from("payments").update(payload).eq("id", ledgerForm.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("payments").insert(payload);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success("Ledger entry saved");
      qc.invalidateQueries({ queryKey: ["payments"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      setLedgerOpen(false);
      setLedgerDraftRestored(false);
      clearLocalDraft(PAYMENTS_LEDGER_DRAFT_KEY);
    },
    onError: (e: any) => toast.error(e.message),
  });

  const delLedger = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("payments").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Deleted"); qc.invalidateQueries({ queryKey: ["payments"] }); },
    onError: (e: any) => toast.error(e.message),
  });

  const openNewLedger = () => {
    clearLocalDraft(PAYMENTS_LEDGER_DRAFT_KEY);
    setLedgerDraftRestored(false);
    setLedgerForm({ ...emptyLedger });
    setLedgerOpen(true);
  };
  const openEditLedger = (r: PaymentRow) => {
    setLedgerForm({
      id: r.id, payment_date: r.payment_date, kind: r.kind, direction: r.direction,
      farmer_id: r.farmer_id ?? "",
      amount: r.amount.toString(), method: r.method ?? "cash",
      reference_no: r.reference_no ?? "", notes: r.notes ?? "",
    });
    setLedgerOpen(true);
  };
  const setLF = <K extends keyof typeof ledgerForm>(k: K, v: (typeof ledgerForm)[K]) =>
    setLedgerForm((s) => ({ ...s, [k]: v }));

  const H = ({ children, right }: { children: ReactNode; right?: boolean }) => (
    <th className={`px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap sticky top-0 z-10 bg-muted border-b border-border shadow-sm ${right ? "text-right" : ""}`}>{children}</th>
  );

  const exportCsv = () => {
    const openingRows = selectedFarmer
      ? scopedDisplayReceivables.filter((r) => r.source === "previous_balance")
      : [];
    const rows = selectedFarmer
      ? [...openingRows, ...filtered.filter((r) => r.source !== "previous_balance")]
      : filtered;
    const reportLedgerRows = selectedFarmer ? scopedLedgerRows : ledgerRows;
    if (!rows.length && !reportLedgerRows.length) { toast.error("Nothing to export"); return; }
    const recHeader = ["Section","Source","Date","Party","Farm","Receipt","Total","Paid","Pending","Status"];
    const recLines = rows.map((r) => [
      "Receivable", SOURCE_LABEL[r.source] ?? r.source, r.date, r.party, r.farm ?? "", r.reference ?? "", r.total, r.paid, r.pending, r.status,
    ]);
    const ledHeader = ["Section","Date","Kind","Direction","Party","Method","Reference","Amount","Notes"];
    const ledLines = reportLedgerRows.map((r) => [
      "Ledger", r.payment_date, r.kind, r.direction, r.farmer?.name ?? r.party_name ?? "",
      r.method ?? "", r.reference_no ?? "", r.amount, r.notes ?? "",
    ]);
    const toCsv = (arr: (string | number)[][]) =>
      arr.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const csv = [
      toCsv([recHeader]), toCsv(recLines), "", toCsv([ledHeader]), toCsv(ledLines),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `payments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const buildStatement = () => {
    if (!selectedFarmer) return null;
    // Previous balance is a carried-forward item and must appear in every
    // farmer statement report, even when the user applies source/status/date
    // filters to the transaction table.
    const openingRows = scopedDisplayReceivables.filter((r) => r.source === "previous_balance");
    const reportRows = [
      ...openingRows,
      ...filtered.filter((r) => r.source !== "previous_balance"),
    ];
    const rows: StatementRow[] = reportRows.map((r) => ({
      date: fmtDate(r.date),
      source: SOURCE_LABEL[r.source] ?? r.source,
      farm: r.farm ?? "—",
      reference: r.reference ?? "—",
      total: r.total,
      paid: r.paid,
      pending: r.pending,
      status: paymentStatusLabel(r.status),
    }));
    const filters: string[] = [];
    if (sourceFilter !== "all") filters.push(`Source: ${SOURCE_LABEL[sourceFilter] ?? sourceFilter}`);
    if (statusFilter !== "all") filters.push(`Status: ${paymentStatusLabel(statusFilter as PaymentStatus)}`);
    return {
      farmer_name: selectedFarmer.name,
      mobile: selectedFarmer.mobile,
      period_label: period ? period.label : "All time",
      filters,
      opening_balance: monthly?.opening ?? 0,
      rows,
    };
  };

  const runStatement = async (fn: (d: any) => void | Promise<void>) => {
    const d = buildStatement();
    if (!d) { toast.error("Select a farmer first"); return; }
    if (!d.rows.length) { toast.error("No records for this farmer"); return; }
    try { await fn(d); } catch (e: any) { toast.error(e?.message ?? "Export failed"); }
  };

  const sendFarmerReminder = () => {
    if (!selectedFarmer) { toast.error("Select a farmer first"); return; }
    const pendingRows = scopedDisplayReceivables.filter((r) => r.pending > 0);
    const items = period ? pendingRows.filter((r) => r.date >= period.start && r.date <= period.end) : pendingRows;
    const previous = period
      ? Math.max(0, Math.round(pendingRows.filter((r) => r.date < period.start)
          .reduce((s, r) => s + r.pending, 0) * 100) / 100)
      : 0;
    if (!items.length && previous <= 0) { toast.success("No pending balance for this farmer"); return; }
    const phone = ((selectedFarmer as any).whatsapp ?? selectedFarmer.mobile ?? "").trim();
    if (!phone) { toast.error(`No WhatsApp/mobile number saved for ${selectedFarmer.name}`); return; }
    openWhatsApp(phone, paymentReminderMessage({
      party_name: selectedFarmer.name,
      as_of_date: fmtDate(new Date()),
      items: items.map((r) => ({
        service: SOURCE_LABEL[r.source] ?? r.source,
        reference: r.reference,
        date: r.date ? fmtDate(r.date) : null,
        pending: r.pending,
        total: r.total,
      })),
      previous_balance: previous,
      previous_balance_label: period ? `Previous Balance (before ${period.label})` : "Previous Balance",
      total_outstanding: previous + items.reduce((s, r) => s + r.pending, 0),
    }));
    toast.success("Opened WhatsApp reminder");
  };

  return (
    <div className="max-w-[100rem] mx-auto space-y-6">
      {animation}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Payments</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Auto-loaded receivables from Collections, Sorting, Warehouse and Sack Charges. Record partial or full payments.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportCsv} variant="outline" className="h-11 rounded-2xl">
            <Download className="size-4 mr-1.5" />Export CSV
          </Button>
          {canWrite && (
            <Button onClick={openNewLedger} variant="outline" className="h-11 rounded-2xl">
              <Plus className="size-4 mr-1.5" />Add Ledger Entry
            </Button>
          )}
        </div>
      </div>

      {selectedFarmer && (
        <Card className="border-brand/30">
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <div className="font-medium">Farmer Export — {selectedFarmer.name}</div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Full statement with previous balance, billed, paid and total balance due.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="rounded-xl"
                onClick={() => runStatement(exportStatementPdf)}>
                <Download className="size-4 mr-1.5" />PDF
              </Button>
              <Button variant="outline" size="sm" className="rounded-xl"
                onClick={() => runStatement(exportStatementJpeg)}>
                <Download className="size-4 mr-1.5" />JPEG
              </Button>
              <Button variant="outline" size="sm" className="rounded-xl"
                onClick={() => runStatement(exportStatementExcel)}>
                <Download className="size-4 mr-1.5" />Excel
              </Button>
              <Button size="sm" className="rounded-xl" onClick={sendFarmerReminder}>
                <MessageCircle className="size-4 mr-1.5" />Send Payment Reminder
              </Button>
            </div>
          </CardContent>
        </Card>
      )}


      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <KPI label={farmerSummary ? `${farmerSummary.name} — Total Payable` : "Overall Total Payable"}
          value={inr(overall.payable)} icon={IndianRupee} tone="text-brand" />
        <KPI label="Total Paid" value={inr(overall.paid)} icon={ArrowDownCircle} tone="text-emerald-600 dark:text-emerald-400" />
        <KPI label="Total Pending" value={inr(overall.pending)} icon={ArrowUpCircle} tone="text-rose-600 dark:text-rose-400" />
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Breakdown by Module</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <H>Module</H><H right>Records</H><H right>Total</H><H right>Paid</H><H right>Pending</H>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {bySource.length === 0 && (
                <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No receivables yet.</td></tr>
              )}
              {bySource.map((s) => (
                <tr key={s.source} className="hover:bg-muted/30">
                  <td className="px-3 py-3 font-medium">{SOURCE_LABEL[s.source] ?? s.source}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{s.count}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold">{inr(s.total)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(s.paid)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-rose-600 dark:text-rose-400">{inr(s.pending)}</td>
                </tr>
              ))}
              {bySource.length > 0 && (
                <tr className="bg-muted/30 font-semibold">
                  <td className="px-3 py-3">Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{bySource.reduce((a, s) => a + s.count, 0)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{inr(bySource.reduce((a, s) => a + s.total, 0))}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(bySource.reduce((a, s) => a + s.paid, 0))}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-rose-600 dark:text-rose-400">{inr(bySource.reduce((a, s) => a + s.pending, 0))}</td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>


      {farmerSummary && (
        <Card className="border-brand/30">
          <CardHeader><CardTitle className="text-base">Farmer Summary — {farmerSummary.name}</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 md:grid-cols-6 gap-4 text-sm">
            <Stat label="Current Purchases" value={inr(farmerSummary.purchases)} />
            <Stat label="Previous Balance" value={inr(farmerSummary.previousBalance)} tone="text-amber-600 dark:text-amber-400" />
            <Stat
              label="Current Balance"
              value={farmerSummary.currentBalance < 0 ? `-${inr(Math.abs(farmerSummary.currentBalance))} adv.` : inr(farmerSummary.currentBalance)}
              tone={farmerSummary.currentBalance < 0 ? "text-emerald-600 dark:text-emerald-400" : farmerSummary.currentBalance > 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground"}
            />
            <Stat label="Total Paid" value={inr(farmerSummary.paid)} tone="text-emerald-600 dark:text-emerald-400" />
            <Stat label="No. of Payments" value={String(farmerSummary.paymentsCount)} />
          </CardContent>
        </Card>
      )}

      {monthly && (
        <Card className="border-amber-500/30">
          <CardHeader>
            <CardTitle className="text-base">Monthly Statement — {monthly.label}</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
            <Stat label={`Opening Balance (till ${monthly.prevLabel})`} value={inr(monthly.opening)} tone="text-amber-600 dark:text-amber-400" />
            <Stat label="Purchases This Month" value={inr(monthly.purchases)} />
            <Stat label="Payments This Month" value={inr(monthly.payments)} tone="text-emerald-600 dark:text-emerald-400" />
            <Stat label="Pending This Month" value={inr(monthly.pending)} tone="text-rose-600 dark:text-rose-400" />
            <Stat label="Closing Balance" value={inr(monthly.closing)} tone="text-rose-600 dark:text-rose-400" />
          </CardContent>
        </Card>
      )}


      <Card>
        <CardContent className="p-4 grid grid-cols-1 md:grid-cols-6 gap-3">
          <div className="space-y-1.5">
            <Label>Farmer</Label>
            <FarmerFilterSelect
              value={farmerFilter}
              farmers={farmers}
              onValueChange={setFarmerFilter}
            />
          </div>
          <div className="space-y-1.5">
            <Label>From Date</Label>
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>To Date</Label>
            <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>

          <div className="space-y-1.5">

            <Label>Source</Label>
            <Select value={sourceFilter} onValueChange={setSourceFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All sources</SelectItem>
                <SelectItem value="collection">Collection</SelectItem>
                <SelectItem value="sack">Sack Charges</SelectItem>
                <SelectItem value="sorting">Sorting</SelectItem>
                <SelectItem value="grading">Grading</SelectItem>
                <SelectItem value="warehouse">Godown (Manual)</SelectItem>
                <SelectItem value="godown">Godown (Auto)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {PAYMENT_STATUS_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Sort by</Label>
            <Select value={sortBy} onValueChange={setSortBy}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="date_desc">Date (newest)</SelectItem>
                <SelectItem value="date_asc">Date (oldest)</SelectItem>
                <SelectItem value="farmer">Farmer / Party</SelectItem>
                <SelectItem value="pending_desc">Pending (high → low)</SelectItem>
                <SelectItem value="paid_desc">Paid (high → low)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label>Search party / receipt</Label>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Receivables</CardTitle>
            {selected.size > 0 && (
              <p className="text-xs text-muted-foreground mt-0.5">
                {selected.size} selected · Pending {inr(bulkTotalPending)}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canWrite && (
              <Button
                size="sm"
                className="rounded-xl"
                onClick={openBulkPay}
                disabled={bulkSelected.length === 0 || bulkPartyCount > 1}
                title={bulkPartyCount > 1 ? "Bulk Payment can only be processed for one farmer at a time." : "Mark all selected receivables as fully paid"}
              >
                <Wallet className="size-4 mr-1.5" />Record Bulk Payment
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="rounded-xl"
              onClick={sendReminders}
              disabled={selected.size === 0}
              title="Send WhatsApp reminders to selected farmers"
            >
              <MessageCircle className="size-4 mr-1.5" />Send Payment Reminder
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0 overflow-auto max-h-[75vh]">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left sticky top-0 z-10 shadow-sm">
              <tr>
                <th className="px-3 py-3 w-8">
                  <Checkbox
                    checked={filtered.length > 0 && filtered.every((r) => selected.has(rowKey(r)))}
                    onCheckedChange={(v) => {
                      if (v) setSelected(new Set(filtered.filter((r) => r.pending > 0).map(rowKey)));
                      else setSelected(new Set());
                    }}
                    aria-label="Select all"
                  />
                </th>
                <H>Source</H><H>Date</H><H>Party</H><H>Receipt</H>
                <H right>Raw Qty</H><H right>Dry Qty</H>
                <H right>Total</H><H right>Paid</H><H right>Pending</H><H>Status</H><H>&nbsp;</H>

              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {recLoading && <tr><td colSpan={12} className="p-8 text-center text-muted-foreground">Loading…</td></tr>}
              {!recLoading && filtered.length === 0 && (
                <tr><td colSpan={12} className="p-10 text-center text-muted-foreground">
                  No receivables match these filters.
                </td></tr>
              )}
              {filtered.map((r) => (
                <tr key={`${r.source}-${r.id}`} className="hover:bg-muted/30">
                  <td className="px-3 py-3">
                    <Checkbox
                      checked={selected.has(rowKey(r))}
                      onCheckedChange={() => toggleRow(r)}
                      disabled={r.pending <= 0}
                      aria-label="Select row"
                    />
                  </td>
                  <td className="px-3 py-3">
                    <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{SOURCE_LABEL[r.source] ?? r.source}</span>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {r.source === "previous_balance" && r.date === "1900-01-01"
                      ? "Opening"
                      : fmtDate(r.date)}
                  </td>
                  <td className="px-3 py-3 font-medium">
                    <div>{r.party}</div>
                    {r.farm && <div className="text-[11px] font-normal text-muted-foreground">{r.farm}</div>}
                  </td>
                  <td className="px-3 py-3 tabular-nums text-muted-foreground">{r.reference ?? "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.raw_qty_kg != null ? `${Number(r.raw_qty_kg).toFixed(2)} kg` : "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.dry_qty_kg != null ? `${Number(r.dry_qty_kg).toFixed(2)} kg` : "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold">{inr(r.total)}</td>

                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(r.paid)}</td>
                  <td className={cn(
                    "px-3 py-3 text-right tabular-nums",
                    r.pending < 0
                      ? "font-semibold text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400",
                  )}>
                    {r.pending < 0 ? `-${inr(Math.abs(r.pending))} adv.` : inr(r.pending)}
                  </td>
                  <td className="px-3 py-3">
                    {r.source === "previous_balance" && r.pending <= 0 ? (
                      <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        Paid
                      </span>
                    ) : (
                      <span className={cn("text-xs font-medium", paymentStatusTone(r.status))}>
                        {paymentStatusLabel(r.status)}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <Button
                      size="sm" variant="outline" className="rounded-xl"
                      disabled={r.pending <= 0}
                      onClick={() => openPay(r)}
                    >
                      <Wallet className="size-3.5 mr-1" />Record Payment
                    </Button>
                  </td>
                </tr>
              ))}
              {filtered.length > 0 && (
                <tr className="bg-muted/30 font-semibold">
                  <td className="px-3 py-3" colSpan={7}>Total ({filtered.length} records)</td>
                  <td className="px-3 py-3 text-right tabular-nums">{inr(totals.total)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(totals.paid)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-rose-600 dark:text-rose-400">{inr(totals.pending)}</td>
                  <td colSpan={2}></td>
                </tr>
              )}
            </tbody>

          </table>
        </CardContent>
      </Card>


      <Card>
        <CardHeader><CardTitle className="text-base">Payment Ledger</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <H>Date &amp; Time</H><H>Kind</H><H>Direction</H><H>Party</H>
                <H>Method</H><H>Reference</H><H right>Amount</H><H>&nbsp;</H>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ledgerLoading && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Loading…</td></tr>}
              {!ledgerLoading && ledgerRows.length === 0 && (
                <tr><td colSpan={8} className="p-10 text-center text-muted-foreground">No ledger entries yet.</td></tr>
              )}
              {ledgerRows.map((r) => (
                <tr key={r.id} className="hover:bg-muted/30">
                  <td className="px-3 py-3 whitespace-nowrap">
                    <div>{fmtDateTime(r.created_at || r.payment_date)}</div>
                    {r.updated_at && r.updated_at !== r.created_at && (
                      <div className="text-[10px] text-muted-foreground">edited {timeAgo(r.updated_at)}</div>
                    )}
                  </td>
                  <td className="px-3 py-3 capitalize">{r.kind}</td>
                  <td className="px-3 py-3">
                    <span className={r.direction === "in" ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                      {r.direction === "in" ? "Received" : "Paid Out"}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-medium">
                    <div>{r.farmer?.name ?? r.party_name ?? "—"}</div>
                    {r.farm?.name && (
                      <div className="text-[11px] font-normal text-muted-foreground">
                        {r.farm.name}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 capitalize">{r.method ?? "—"}</td>
                  <td className="px-3 py-3 tabular-nums">{r.reference_no ?? "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold">{inr(r.amount)}</td>
                  <td className="px-3 py-3 text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="icon" variant="ghost" onClick={() => openEditLedger(r)}><Pencil className="size-4" /></Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="icon" variant="ghost" className="text-destructive"><Trash2 className="size-4" /></Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete ledger entry?</AlertDialogTitle>
                            <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => delLedger.mutate(r.id)}>Delete</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Record Payment Dialog */}
      <Dialog
        open={payOpen}
        onOpenChange={(next) => {
          if (next) {
            setPayOpen(true);
            return;
          }
          setPayOpen(false);
          setPayTarget(null);
          setPayDraftRestored(false);
          clearLocalDraft(PAYMENTS_PAY_DRAFT_KEY);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Record Payment</DialogTitle>
            {payTarget && (
              <DialogDescription>
                {payTarget.party} · {payTarget.source} · Pending {inr(payTarget.pending)} of {inr(payTarget.total)}
              </DialogDescription>
            )}
          </DialogHeader>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <F label="Payment Date"><Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></F>
            <F label="Amount (₹)" required>
              <Input
                type="number"
                step="0.01"
                min="0"
                className="tabular-nums"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
              />
              {payTarget && Number(payAmount || 0) > Math.max(0, payTarget.pending - payAdvanceApplied) && (
                <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                  Extra amount will be saved as farmer credit and reduce future pending balances.
                </p>
              )}
            </F>
            {payAdvanceApplied > 0 && (
              <div className="md:col-span-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                Advance available: {inr(payAdvanceAvailable)} · {inr(payAdvanceApplied)} will be adjusted
                automatically against this bill, so only {inr(Math.max(0, (payTarget?.pending ?? 0) - payAdvanceApplied))} needs to be paid.
              </div>
            )}
            <F label="Method">
              <Select value={payMethod} onValueChange={setPayMethod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="bank">Bank Transfer</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </F>
            <F label="Reference No"><Input value={payRef} onChange={(e) => setPayRef(e.target.value)} /></F>
            <div className="md:col-span-2">
              <F label="Notes"><Textarea rows={2} value={payNotes} onChange={(e) => setPayNotes(e.target.value)} /></F>
            </div>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            {payDraftRestored && (
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  clearLocalDraft(PAYMENTS_PAY_DRAFT_KEY);
                  setPayDraftRestored(false);
                  if (payTarget) {
                    setPayAmount(Math.max(0, payTarget.pending - payAdvanceApplied).toFixed(2));
                    setPayMethod("cash");
                    setPayRef("");
                    setPayNotes("");
                    setPayDate("");
                  }
                }}
              >
                Discard Draft
              </Button>
            )}
            <Button variant="ghost" onClick={() => {
              setPayOpen(false);
              setPayTarget(null);
              setPayDraftRestored(false);
              clearLocalDraft(PAYMENTS_PAY_DRAFT_KEY);
            }}>Cancel</Button>
            <Button onClick={() => recordPayment.mutate()} disabled={recordPayment.isPending}>
              <Save className="size-4 mr-1.5" />
              {recordPayment.isPending ? "Saving…" : "Record Payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manual Ledger Dialog */}
      <Dialog
        open={ledgerOpen}
        onOpenChange={(next) => {
          if (next) {
            setLedgerOpen(true);
            return;
          }
          setLedgerOpen(false);
          setLedgerDraftRestored(false);
          clearLocalDraft(PAYMENTS_LEDGER_DRAFT_KEY);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{ledgerForm.id ? "Edit Ledger Entry" : "New Ledger Entry"}</DialogTitle>
            {ledgerDraftRestored && (
              <p className="text-xs text-muted-foreground">Draft restored automatically.</p>
            )}
          </DialogHeader>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <F label="Date"><Input type="date" value={ledgerForm.payment_date} onChange={(e) => setLF("payment_date", e.target.value)} /></F>
            <F label="Kind">
              <Select value={ledgerForm.kind} onValueChange={(v) => setLF("kind", v as any)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="collection">Collection</SelectItem>
                  <SelectItem value="sorting">Sorting</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </F>
            <F label="Direction">
              <Select value={ledgerForm.direction} onValueChange={(v) => setLF("direction", v as any)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="in">Received (In)</SelectItem>
                  <SelectItem value="out">Paid Out</SelectItem>
                </SelectContent>
              </Select>
            </F>
            <F label="Farmer" required>
              <Select
                value={ledgerForm.farmer_id}
                onValueChange={(v) => setLF("farmer_id", v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select farmer…" />
                </SelectTrigger>
                <SelectContent>
                  {farmers.map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </F>
            <F label="Amount (₹)" required>
              <Input type="number" step="0.01" className="tabular-nums" value={ledgerForm.amount} onChange={(e) => setLF("amount", e.target.value)} />
            </F>
            <F label="Method">
              <Select value={ledgerForm.method} onValueChange={(v) => setLF("method", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="bank">Bank Transfer</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </F>
            <F label="Reference No"><Input value={ledgerForm.reference_no} onChange={(e) => setLF("reference_no", e.target.value)} /></F>
            <div className="md:col-span-2">
              <F label="Notes"><Textarea rows={2} value={ledgerForm.notes} onChange={(e) => setLF("notes", e.target.value)} /></F>
            </div>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            {ledgerDraftRestored && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  clearLocalDraft(PAYMENTS_LEDGER_DRAFT_KEY);
                  setLedgerDraftRestored(false);
                  setLedgerForm({ ...emptyLedger });
                }}
              >
                Discard Draft
              </Button>
            )}
            <Button variant="ghost" onClick={() => {
              setLedgerOpen(false);
              setLedgerDraftRestored(false);
              clearLocalDraft(PAYMENTS_LEDGER_DRAFT_KEY);
            }}>Cancel</Button>
            <Button onClick={() => saveLedger.mutate()} disabled={saveLedger.isPending}>
              <Save className="size-4 mr-1.5" />
              {saveLedger.isPending ? "Saving…" : ledgerForm.id ? "Update" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Record Payment Dialog */}
      <Dialog
        open={bulkOpen}
        onOpenChange={(next) => {
          if (next) {
            setBulkOpen(true);
            return;
          }
          setBulkOpen(false);
          setBulkDraftRestored(false);
          clearLocalDraft(PAYMENTS_BULK_DRAFT_KEY);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Record Bulk Payment</DialogTitle>
            {bulkDraftRestored && (
              <p className="text-xs text-muted-foreground">Draft restored automatically.</p>
            )}
            <DialogDescription>
              Mark {bulkSelected.length} receivable{bulkSelected.length === 1 ? "" : "s"} as fully paid ·
              Total {inr(bulkTotalPending)}
            </DialogDescription>
          </DialogHeader>
          {bulkSelected.length > 0 && (
            <div className="max-h-40 overflow-auto rounded-lg border bg-muted/30 text-xs divide-y">
              {bulkSelected.map((r) => (
                <div key={`${r.source}-${r.id}`} className="flex items-center justify-between px-3 py-1.5">
                  <span className="truncate">{r.party} · <span className="text-muted-foreground capitalize">{r.source}</span> {r.reference ? `· ${r.reference}` : ""}</span>
                  <span className="tabular-nums font-medium">{inr(r.pending)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <F label="Payment Date"><Input type="date" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} /></F>
            <F label="Method">
              <Select value={bulkMethod} onValueChange={setBulkMethod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="bank">Bank Transfer</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </F>
            <F label="Reference No"><Input value={bulkRef} onChange={(e) => setBulkRef(e.target.value)} /></F>
            <div className="md:col-span-2">
              <F label="Notes"><Textarea rows={2} value={bulkNotes} onChange={(e) => setBulkNotes(e.target.value)} /></F>
            </div>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            {bulkDraftRestored && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  clearLocalDraft(PAYMENTS_BULK_DRAFT_KEY);
                  setBulkDraftRestored(false);
                  setBulkMethod("cash");
                  setBulkRef("");
                  setBulkNotes("");
                  setBulkDate("");
                }}
              >
                Discard Draft
              </Button>
            )}
            <Button variant="ghost" onClick={() => {
              setBulkOpen(false);
              setBulkDraftRestored(false);
              clearLocalDraft(PAYMENTS_BULK_DRAFT_KEY);
            }}>Cancel</Button>
            <Button onClick={() => recordBulkPayment.mutate()} disabled={recordBulkPayment.isPending}>
              <Save className="size-4 mr-1.5" />
              {recordBulkPayment.isPending ? "Saving…" : `Mark ${bulkSelected.length} as Paid`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function KPI({ label, value, icon: Icon, tone }: any) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
            <div className={`text-2xl font-semibold tabular-nums mt-2 ${tone ?? ""}`}>{value}</div>
          </div>
          <div className="size-9 rounded-2xl bg-muted grid place-items-center text-muted-foreground">
            <Icon className="size-4" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`text-lg font-semibold tabular-nums mt-1 ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

function F({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}{required && <span className="text-destructive"> *</span>}</Label>
      {children}
    </div>
  );
}