import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db";
import { lotCharge, lotStorageDays, type WarehouseLot } from "@/lib/godown";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Plus, Pencil, Trash2, Save, Wallet, ArrowDownCircle, ArrowUpCircle, IndianRupee, Download, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { inr, fmtDate, fmtDateTime, todayIso } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { PAYMENT_STATUS_OPTIONS, paymentStatusLabel, paymentStatusTone, type PaymentStatus } from "@/lib/payment-status";
import { allocateOpeningAdvance, allocatePayment, historicalOpeningBalance, type AdvanceAllocationInput } from "@/lib/advance-accounting";
import { cn } from "@/lib/utils";
import { openWhatsApp, paymentReminderMessage, bulkPaymentReminderMessage, buildWaLink } from "@/lib/whatsapp";
import { Checkbox } from "@/components/ui/checkbox";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { useDailyRollover } from "@/hooks/use-daily-rollover";
import { useActionAnimation } from "@/components/ui/action-animation";
import { SACK_RATE } from "@/lib/sack-export";
import {
  exportStatementExcel, exportStatementPdf, exportStatementJpeg, type StatementRow,
} from "@/lib/farmer-statement";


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
  advanceAdjusted?: number;
  autoAdvanceApplied?: number;
};

const SOURCE_LABEL: Record<string, string> = {
  collection: "Collection",
  drying: "Collection",
  sorting: "Sorting",
  grading: "Grading",
  warehouse: "Warehouse (Manual)",
  godown: "Warehouse (Auto)",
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
};

const PAYMENTS_LEDGER_DRAFT_KEY = "routes-payments-ledger-draft-v1";
const PAYMENTS_PAY_DRAFT_KEY = "routes-payments-pay-draft-v1";
const PAYMENTS_BULK_DRAFT_KEY = "routes-payments-bulk-draft-v1";

// Supabase/PostgREST can cap each response at the project's configured Max Rows
// value even when a larger .limit() is requested. Fetch every page explicitly so
// receivables and their supporting calculations never silently omit older rows.
const FETCH_PAGE_SIZE = 1000;
const FETCH_PAGE_CONCURRENCY = 4;

async function fetchAllRows<T = any>(
  buildQuery: (includeCount: boolean) => any,
): Promise<T[]> {
  const first = await buildQuery(true).range(0, FETCH_PAGE_SIZE - 1);
  if (first.error) throw first.error;

  const firstRows = (first.data ?? []) as T[];
  const total = Number(first.count ?? firstRows.length);
  if (firstRows.length >= total) return firstRows;
  if (firstRows.length === 0 && total > 0) {
    throw new Error("Supabase reported records but returned an empty first page.");
  }

  // If the project has a Max Rows setting below 1,000, use the actual first-page
  // size as the offset step. This prevents gaps between pages in that setup too.
  const pageSize = Math.min(FETCH_PAGE_SIZE, firstRows.length);
  const offsets: number[] = [];
  for (let offset = pageSize; offset < total; offset += pageSize) {
    offsets.push(offset);
  }

  const all = [...firstRows];
  for (let i = 0; i < offsets.length; i += FETCH_PAGE_CONCURRENCY) {
    const pageResults = await Promise.all(
      offsets.slice(i, i + FETCH_PAGE_CONCURRENCY).map((offset) =>
        buildQuery(false).range(offset, offset + pageSize - 1),
      ),
    );
    for (const result of pageResults) {
      if (result.error) throw result.error;
      all.push(...((result.data ?? []) as T[]));
    }
  }

  if (all.length < total) {
    throw new Error(`Could not load all records (${all.length} of ${total}). Please refresh and try again.`);
  }
  return all;
}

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

function PaymentsPage() {
  const qc = useQueryClient();
  const { play, animation } = useActionAnimation();
  const { user, canWrite } = useAuth();

  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerForm, setLedgerForm] = useState({ ...emptyLedger });

  const [payOpen, setPayOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<Receivable | null>(null);
  const [farmerPaymentMode, setFarmerPaymentMode] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("cash");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [payDate, setPayDate] = useState<string>(() => todayIso());

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMethod, setBulkMethod] = useState("cash");
  const [bulkRef, setBulkRef] = useState("");
  const [bulkNotes, setBulkNotes] = useState("");
  const [bulkDate, setBulkDate] = useState<string>(() => todayIso());
  const [bulkAmount, setBulkAmount] = useState("");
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
      window.localStorage.setItem(
        key,
        JSON.stringify({ value, savedAt: Date.now() }),
      );
    } catch {
      // Ignore storage failures; the payment page remains usable.
    }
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

  // Independent filters for the Payment Ledger (farmer/party name and date range).
  const [ledgerNameFilter, setLedgerNameFilter] = useState("");
  const [ledgerFromDate, setLedgerFromDate] = useState("");
  const [ledgerToDate, setLedgerToDate] = useState("");

  // Persist all payment-entry dialogs while they are open.
  useEffect(() => {
    if (ledgerOpen) writeLocalDraft(PAYMENTS_LEDGER_DRAFT_KEY, ledgerForm);
  }, [ledgerOpen, ledgerForm]);

  useEffect(() => {
    if (!payOpen || !payTarget) return;
    writeLocalDraft(PAYMENTS_PAY_DRAFT_KEY, {
      targetKey: rowKey(payTarget),
      payAmount,
      payMethod,
      payRef,
      payNotes,
      payDate,
    });
  }, [payOpen, payTarget, payAmount, payMethod, payRef, payNotes, payDate]);

  useEffect(() => {
    if (!bulkOpen) return;
    writeLocalDraft(PAYMENTS_BULK_DRAFT_KEY, {
      selected: Array.from(selected),
      bulkMethod,
      bulkRef,
      bulkNotes,
      bulkDate,
      bulkAmount,
    });
  }, [bulkOpen, selected, bulkMethod, bulkRef, bulkNotes, bulkDate, bulkAmount]);

  const rowKey = (r: Receivable) => `${r.source}-${r.id}`;
  const toggleRow = (r: Receivable) => setSelected((s) => {
    const next = new Set(s); const k = rowKey(r);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });

  // Live updates: any change in the source tables refreshes every derived figure.
  useRealtimeInvalidate(
    ["purchases", "payments", "sorting", "warehousing", "warehouse_lots", "sack_returns", "sack_payments"],
    [["receivables"], ["payments"], ["farmers"], ["dashboard"]],
    { pollMs: 2_000 },
  );
  useDailyRollover();

  const { data: farmers = [] } = useQuery({
    queryKey: ["farmers", "min"],
    queryFn: () => fetchAllRows<Farmer>((includeCount) =>
      (supabase.from("farmers") as any)
        .select(
          "id,name,mobile,whatsapp,previous_balance,previous_balance_paid,previous_balance_date,previous_balance_note,previous_balance_original",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("name", { ascending: true })
        .order("id", { ascending: true }),
    ),
  });

  type FarmBalanceRow = {
    id: string;
    farmer_id: string;
    name: string;
    location?: string | null;
    opening_balance: number | null;
    opening_balance_original?: number | null;
    opening_balance_paid: number | null;
    opening_balance_date?: string | null;
    opening_balance_note?: string | null;
  };

  const { data: farmBalances = [] } = useQuery({
    queryKey: ["farms", "opening-balances"],
    queryFn: () => fetchAllRows<FarmBalanceRow>((includeCount) =>
      (supabase.from("farms") as any)
        .select(
          "id,farmer_id,name,location,opening_balance,opening_balance_original,opening_balance_paid,opening_balance_date,opening_balance_note",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("name", { ascending: true })
        .order("id", { ascending: true }),
    ),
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
  const paymentHistoricalOpeningBalance = (
  farmer: Farmer,
  farms: FarmBalanceRow[],
): number => {
  const normalizedFarms = farms.map((farm) => {
    const original = Number(farm.opening_balance_original ?? 0);
    const current = Number(farm.opening_balance ?? 0);

    return {
      ...farm,
      opening_balance_original:
        Math.abs(original) > 0.005 ? original : current,
    };
  });

  return historicalOpeningBalance({
    farmerPreviousOriginal:
      farmer.previous_balance_original != null
        ? Number(farmer.previous_balance_original)
        : Number(farmer.previous_balance ?? 0),
    farmerPreviousFallback: Number(farmer.previous_balance ?? 0),
    farms: normalizedFarms,
  });
};

  const { data: receivables = [], isLoading: recLoading } = useQuery({
    queryKey: ["receivables", farmers, farmBalances],
    queryFn: async () => {
      const [purchaseRows, sortingRows, warehouseRows, openingPaymentRows] = await Promise.all([
        fetchAllRows<any>((includeCount) =>
          (supabase.from("purchases") as any)
            .select(
              "id,purchase_date,order_no,receipt_no,gross_amount,amount_paid,pending_amount,payment_status,farmer_id,farm_id,dry_qty_kg,raw_qty_kg,net_weight,farm_name_snapshot,advance_adjusted_amount,farm:farms(name),farmer:farmers(name)",
              includeCount ? { count: "exact" } : undefined,
            )
            .order("purchase_date", { ascending: false })
            .order("id", { ascending: true }),
        ),
        fetchAllRows<any>((includeCount) =>
          (supabase.from("sorting") as any)
            .select(
              "id,sort_date,receipt_no,amount,amount_paid,pending_amount,payment_status,customer_name,notes",
              includeCount ? { count: "exact" } : undefined,
            )
            .order("sort_date", { ascending: false })
            .order("id", { ascending: true }),
        ),
        fetchAllRows<any>((includeCount) =>
          (supabase.from("warehousing") as any)
            .select(
              "id,entry_date,reference_no,farmer_name,total_amount,warehouse_charge,amount_received,pending_amount,payment_status",
              includeCount ? { count: "exact" } : undefined,
            )
            .order("entry_date", { ascending: false })
            .order("id", { ascending: true }),
        ),
        fetchAllRows<any>((includeCount) =>
          supabase.from("payments")
            .select(
              "farmer_id,amount,reference_no,notes,direction",
              includeCount ? { count: "exact" } : undefined,
            )
            .eq("direction", "out")
            .order("id", { ascending: true }),
        ),
      ]);
      const purchases: Receivable[] = purchaseRows.map((r: any) => ({
        source: "collection" as const,
        id: r.id,
        date: r.purchase_date,
        party: r.farmer?.name ?? "—",
        farm: r.farm_name_snapshot ?? r.farm?.name ?? null,
        farm_id: r.farm_id ?? null,
        farmer_id: r.farmer_id ?? null,
        total: Number(r.gross_amount ?? 0),
        paid: Math.min(Number(r.gross_amount ?? 0), Math.max(0, Number(r.amount_paid ?? 0))),
        pending: Number(Math.max(0, Number(r.gross_amount ?? 0) - Number(r.amount_paid ?? 0)).toFixed(2)),
        status: (r.payment_status ?? "pending") as PaymentStatus,
        // Collections use the real receipt number; imported/older rows may have
        // the order number populated instead, so use it as the reliable fallback.
        reference: r.receipt_no ?? r.order_no ?? null,
        weight: Number(r.raw_qty_kg ?? r.net_weight ?? 0),
        raw_qty_kg: r.raw_qty_kg != null ? Number(r.raw_qty_kg) : null,
        dry_qty_kg: r.dry_qty_kg != null ? Number(r.dry_qty_kg) : null,
        advanceAdjusted: Math.max(0, Math.min(Number(r.amount_paid ?? 0), Number(r.advance_adjusted_amount ?? 0))),

      }));
      /*
       * Opening / previous balance is stored on the farmer record.
       *
       * IMPORTANT:
       * Keep a positive opening balance as a real receivable row so it
       * appears in the Receivables table and participates in totals.
       *
       * A negative previous_balance is a farmer credit/advance. It is not
       * a receivable row, but we keep the credit on the row for future use.
       */
      /*
       * Opening / previous balance is stored on the farmer record.
       *
       * Positive previous_balance:
       *   current opening balance still due.
       *
       * Negative previous_balance:
       *   farmer credit / advance.
       *
       * When an opening balance has been overpaid, the original opening
       * total can be reconstructed from the Opening Balance payments:
       *
       *   original total = opening payments - current credit
       *
       * Example:
       *   opening amount = ₹710
       *   paid = ₹730
       *   previous_balance = -₹20
       *
       *   Receivable row = Total ₹710 | Paid ₹730 | Pending -₹20
       */
      // One immutable opening position per farmer. Explicit farm openings are
      // summed once; the legacy farmer-level opening is not added again.
      // Payments recorded against the opening balance are read from the ledger
      // so an already-recorded payment immediately moves from Pending to Paid.
      const openingPaidByFarmer = new Map<string, number>();
      for (const row of openingPaymentRows as any[]) {
        if (!row?.farmer_id) continue;
        const reference = String(row.reference_no ?? "").trim().toLowerCase();
        const notes = String(row.notes ?? "").trim().toLowerCase();
        const isOpeningPayment =
          reference === "opening balance" ||
          notes.includes("payment against previous balance") ||
          notes.includes("opening balance");
        if (!isOpeningPayment) continue;

        const amount = Math.max(0, Number(row.amount ?? 0));
        if (amount <= 0) continue;
        openingPaidByFarmer.set(
          row.farmer_id,
          (openingPaidByFarmer.get(row.farmer_id) ?? 0) + amount,
        );
      }

      const previousBalances: Receivable[] = [];
      for (const f of farmers ?? []) {
        const farms = farmsByFarmer.get(f.id) ?? [];

        const farmOpeningRows = farms
          .map((farm) => {
            const original = Number(farm.opening_balance_original ?? 0);
            const current = Number(farm.opening_balance ?? 0);
            const opening = Math.abs(original) > 0.005 ? original : current;
            return { farm, opening };
          })
          .filter((item) => Math.abs(item.opening) > 0.005);

        if (farmOpeningRows.length > 0) {
          // Farm-wise opening balances must use the paid amount stored on the
          // matching farm record. Do not redistribute the farmer-level payment
          // ledger across farms, because that can mark the wrong farm as paid.
          farmOpeningRows.forEach(({ farm, opening }) => {
            const storedPaid = Math.max(
              0,
              Number(farm.opening_balance_paid ?? 0),
            );

            const paid =
              opening > 0 ? Math.min(storedPaid, opening) : 0;

            const pending =
              opening > 0
                ? Number((opening - paid).toFixed(2))
                : Number(opening.toFixed(2));

            const status: PaymentStatus =
              opening <= 0
                ? "pending"
                : pending <= 0.005
                  ? "paid"
                  : paid > 0
                    ? "partial"
                    : "pending";

            previousBalances.push({
              source: "previous_balance",
              id: `opening-farm-${farm.id}`,
              date: farm.opening_balance_date ?? "1900-01-01",
              party: f.name,
              farm: farm.name,
              farm_id: farm.id,
              farmer_id: f.id,
              total: opening,
              paid,
              pending,
              creditAvailable: Math.max(0, -opening),
              status,
              reference: "Opening Balance",
              weight: 0,
              advanceAdjusted: 0,
              autoAdvanceApplied: 0,
            });
          });
        } else {
          // No farm-wise opening balance exists, so keep the legacy farmer-level row.
          const opening = paymentHistoricalOpeningBalance(f, farms);
          if (Math.abs(opening) <= 0.005) continue;

          const ledgerPaid = Math.max(
            0,
            Number(openingPaidByFarmer.get(f.id) ?? 0),
          );
          const storedPaid = Math.max(
            0,
            Number(f.previous_balance_paid ?? 0),
          );

          const paid =
            opening > 0 ? Math.max(storedPaid, ledgerPaid) : 0;
          const pending =
            opening > 0
              ? Number((opening - paid).toFixed(2))
              : Number(opening.toFixed(2));

          const status: PaymentStatus =
            opening <= 0
              ? "pending"
              : pending <= 0.005
                ? "paid"
                : paid > 0
                  ? "partial"
                  : "pending";

          previousBalances.push({
            source: "previous_balance",
            id: `opening-${f.id}`,
            date: "1900-01-01",
            party: f.name,
            farm: null,
            farm_id: null,
            farmer_id: f.id,
            total: opening,
            paid,
            pending,
            creditAvailable: Math.max(0, -opening),
            status,
            reference: "Opening Balance",
            weight: 0,
            advanceAdjusted: 0,
            autoAdvanceApplied: 0,
          });
        }
      }

      const sortings: Receivable[] = sortingRows.map((r: any) => ({
        source: /^\[GRADING\]/i.test(r.notes ?? "") ? "grading" as const : "sorting" as const,
        id: r.id,
        date: r.sort_date,
        party: r.customer_name,
        farmer_id: null,
        total: Number(r.amount ?? 0),
        paid: Math.min(Number(r.amount ?? 0), Math.max(0, Number(r.amount_paid ?? 0))),
        pending: Number(Math.max(0, Number(r.amount ?? 0) - Number(r.amount_paid ?? 0)).toFixed(2)),
        status: (r.payment_status ?? "pending") as PaymentStatus,
        reference: r.receipt_no ?? null,
        weight: 0,
      }));
      const warehouses: Receivable[] = warehouseRows.map((r: any) => {
        const total = Number(r.total_amount ?? r.warehouse_charge ?? 0);
        const paid = Math.min(total, Math.max(0, Number(r.amount_received ?? 0)));
        return {
          source: "warehouse" as const,
          id: r.id,
          date: r.entry_date,
          party: r.farmer_name,
          farmer_id: null,
          total,
          paid,
          pending: Number(Math.max(0, total - paid).toFixed(2)),
          status: (r.payment_status ?? "pending") as PaymentStatus,
          reference: r.reference_no ?? null,
          weight: 0,
        };
      });
      // Automatic warehouse records. Stock still in storage accrues a live
      // daily charge, so it appears here from the approval date onward and the
      // amount grows every day until the lot is released.
      const lotRows = await fetchAllRows<any>((includeCount) =>
        (db.from("warehouse_lots") as any)
          .select(
            "id,release_date,approval_date,last_collection_date,farmer_id,farmer_name,final_charge,rate_per_kg_per_day,storage_days_final,amount_received,pending_amount,payment_status,total_weight,status",
            includeCount ? { count: "exact" } : undefined,
          )
          .in("status", ["approved", "released"])
          .order("id", { ascending: true }),
      );
      const godown: Receivable[] = lotRows.map((r: any) => {
        const lot = r as WarehouseLot;
        const live = lot.status !== "released";
        const total = live
          ? Math.round(lotCharge(lot) * 100) / 100
          : Number(r.final_charge ?? 0);
        const paid = Number(r.amount_received ?? 0);
        const days = live ? lotStorageDays(lot) : Number(r.storage_days_final ?? 0);
        return {
          source: "godown" as const,
          id: r.id,
          date: (live ? r.approval_date : r.release_date) ?? r.last_collection_date,
          party: r.farmer_name,
          farmer_id: r.farmer_id ?? null,
          total,
          paid,
          pending: Math.max(0, total - paid),
          status: (total > 0 && paid >= total ? "paid" : paid > 0 ? "partial" : "pending") as PaymentStatus,
          reference: live
            ? `In storage · ${days} day${days === 1 ? "" : "s"} @ ₹${Number(r.rate_per_kg_per_day ?? 0.1).toFixed(2)}/kg/day`
            : `Released · ${days} day${days === 1 ? "" : "s"}`,
          weight: Number(r.total_weight ?? 0),
        };
      }).filter((r: Receivable) => r.total > 0);

      // Sack charges (₹40 per Routes sack used in Drying & Polishing).
      // Sacks the farmer returns are deducted before billing.
      const [sackUseRows, sackReturnRows, sackPaymentRows] = await Promise.all([
        fetchAllRows<any>((includeCount) =>
          (db.from("purchases") as any)
            .select(
              "id,farmer_id,purchase_date,drying_date,total_sacks_used,dry_sacks_count,farm_name_snapshot,farmer:farmers(name)",
              includeCount ? { count: "exact" } : undefined,
            )
            .order("purchase_date", { ascending: false })
            .order("id", { ascending: true }),
        ),
        fetchAllRows<any>((includeCount) =>
          (db.from("sack_returns") as any)
            .select(
              "id,farmer_id,return_date,sacks_returned",
              includeCount ? { count: "exact" } : undefined,
            )
            .order("return_date", { ascending: false })
            .order("id", { ascending: true }),
        ),
        fetchAllRows<any>((includeCount) =>
          (db.from("sack_payments") as any)
            .select(
              "id,farmer_id,payment_date,sacks_paid,amount",
              includeCount ? { count: "exact" } : undefined,
            )
            .order("payment_date", { ascending: false })
            .order("id", { ascending: true }),
        ),
      ]);
      const sackMap = new Map<string, {
        name: string; farm: string | null; used: number; returned: number; paid: number; date: string;
      }>();
      const ensureSack = (id: string, name: string) => {
        let row = sackMap.get(id);
        if (!row) { row = { name, farm: null, used: 0, returned: 0, paid: 0, date: "" }; sackMap.set(id, row); }
        return row;
      };
      for (const r of sackUseRows as any[]) {
        if (!r.farmer_id) continue;
        const used = Number(r.dry_sacks_count ?? 0);
        if (used <= 0) continue;
        const row = ensureSack(r.farmer_id, r.farmer?.name ?? "—");
        row.used += used;
        row.farm = row.farm ?? r.farm_name_snapshot ?? null;
        const d = r.drying_date ?? r.purchase_date ?? "";
        if (d > row.date) row.date = d;
      }
      for (const r of sackReturnRows as any[]) {
        if (!r.farmer_id) continue;
        ensureSack(r.farmer_id, "—").returned += Number(r.sacks_returned ?? 0);
      }
      for (const r of sackPaymentRows as any[]) {
        if (!r.farmer_id) continue;
        ensureSack(r.farmer_id, "—").paid += Number(r.amount ?? Number(r.sacks_paid ?? 0) * SACK_RATE);
      }
      const sacks: Receivable[] = [];
      for (const [farmer_id, s] of sackMap.entries()) {
        // Sacks the farmer still holds are billed; anything returned is not.
        const billableSacks = Math.max(0, s.used - s.returned);
        const total = billableSacks * SACK_RATE;
        const paid = Math.min(s.paid, total);
        const pending = Math.max(0, total - paid);
        const date = s.date || todayIso();

        if (total > 0) {
          sacks.push({
            source: "sack" as const,
            id: farmer_id,
            date,
            party: s.name,
            farm: s.farm,
            farmer_id,
            total,
            paid,
            pending,
            status: (pending <= 0 ? "paid" : paid > 0 ? "partial" : "pending") as PaymentStatus,
            reference: `${billableSacks} sacks @ ₹${SACK_RATE}`,
            weight: 0,
          });
        }

        // Sacks returned after the farmer had already paid for them. That money
        // is owed back, so it shows as a credit line that reduces the farmer's
        // total outstanding automatically.
        const credit = Math.round(Math.max(0, s.paid - total) * 100) / 100;
        if (credit > 0) {
          sacks.push({
            source: "sack" as const,
            id: `${farmer_id}:sack-credit`,
            date,
            party: s.name,
            farm: s.farm,
            farmer_id,
            total: -credit,
            paid: 0,
            pending: -credit,
            status: "pending" as PaymentStatus,
            reference: `Sack return credit — ₹${credit.toFixed(2)} deducted from total due`,
            weight: 0,
          });
        }
      }


      const allReceivables = [...previousBalances, ...purchases, ...sortings, ...warehouses, ...godown, ...sacks];

      // Legacy compatibility: show unpersisted opening-credit allocations
      // virtually. New Purchase Entry persists advance_adjusted_amount.
      const openingCreditByFarmer = new Map<string, number>();
      for (const f of farmers ?? []) {
        const farms = farmsByFarmer.get(f.id) ?? [];
        const opening = paymentHistoricalOpeningBalance(f, farms);
      }
      const purchasesByFarmer = new Map<string, Receivable[]>();
      for (const row of purchases) {
        if (!row.farmer_id) continue;
        const list=purchasesByFarmer.get(row.farmer_id) ?? []; list.push(row); purchasesByFarmer.set(row.farmer_id,list);
      }
      for (const [farmerId, rows] of purchasesByFarmer) {
        const credit=openingCreditByFarmer.get(farmerId) ?? 0;
        if (credit <= 0.005) continue;
        const allocation=allocateOpeningAdvance(rows.map(row => ({
          id:row.id,date:row.date,total:row.total,paid:row.paid,pending:row.pending,
          persistedAdvance:row.advanceAdjusted ?? 0,
        } satisfies AdvanceAllocationInput)),credit);
        const byId=new Map<string, any>((allocation.rows as any[]).map((r: any)=>[r.id,r]));
        for (const row of rows) {
          const a=byId.get(row.id); if (!a) continue;
          row.autoAdvanceApplied=a.autoAdvanceApplied;
          row.advanceAdjusted=a.effectiveAdvanceAdjusted;
          row.paid=a.effectivePaid; row.pending=a.effectivePending;
          row.status=row.pending<=0.005?"paid":row.paid>0?"partial":"pending";
        }
      }

      return allReceivables;


    },
  });

  // Restore an unfinished payment dialog after receivables are available.
  useEffect(() => {
    if (recLoading) return;

    const payDraft = readLocalDraft<{
      targetKey: string;
      payAmount: string;
      payMethod: string;
      payRef: string;
      payNotes: string;
      payDate: string;
    }>(PAYMENTS_PAY_DRAFT_KEY);

    if (payDraft && !payOpen) {
      const target = receivables.find((r) => rowKey(r) === payDraft.targetKey);
      if (target) {
        setPayTarget(target);
        setPayAmount(payDraft.payAmount ?? "");
        setPayMethod(payDraft.payMethod ?? "cash");
        setPayRef(payDraft.payRef ?? "");
        setPayNotes(payDraft.payNotes ?? "");
        setPayDate(payDraft.payDate || todayIso());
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
      selected: string[];
      bulkMethod: string;
      bulkRef: string;
      bulkNotes: string;
      bulkDate: string;
      bulkAmount?: string;
    }>(PAYMENTS_BULK_DRAFT_KEY);

    if (bulkDraft && !bulkOpen) {
      const validKeys = new Set(receivables.map(rowKey));
      const restoredSelected = new Set(
        (bulkDraft.selected ?? []).filter((k) => validKeys.has(k)),
      );
      setSelected(restoredSelected);
      setBulkMethod(bulkDraft.bulkMethod ?? "cash");
      setBulkRef(bulkDraft.bulkRef ?? "");
      setBulkNotes(bulkDraft.bulkNotes ?? "");
      setBulkDate(bulkDraft.bulkDate || todayIso());
      const restoredBulkTotal = receivables
        .filter((r) => restoredSelected.has(rowKey(r)) && r.pending > 0)
        .reduce((sum, r) => sum + Math.max(0, Number(r.pending ?? 0)), 0);
      setBulkAmount(bulkDraft.bulkAmount ?? "");
      setBulkOpen(true);
      setBulkDraftRestored(true);
    }
    // Restore only once after initial receivables load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recLoading]);

  const { data: ledgerRows = [], isLoading: ledgerLoading } = useQuery({
    queryKey: ["payments", "ledger"],
    queryFn: () => fetchAllRows<PaymentRow>((includeCount) =>
      supabase.from("payments")
        .select(
          "*, farmer:farmers(name)",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("payment_date", { ascending: false })
        .order("created_at", { ascending: false }),
    ),
  });

  // Filter the complete ledger dataset locally, so older entries remain
  // discoverable and the date/name filters do not stop at the latest 200 rows.
  const filteredLedgerRows = useMemo(() => {
    const nameTerm = ledgerNameFilter.trim().toLowerCase();

    return ledgerRows.filter((row) => {
      const searchableName = [
        row.farmer?.name,
        row.party_name,
      ].filter(Boolean).join(" ").trim().toLowerCase();

      if (nameTerm && !searchableName.includes(nameTerm)) return false;

      const paymentDate = String(row.payment_date ?? "").slice(0, 10);
      if (ledgerFromDate && (!paymentDate || paymentDate < ledgerFromDate)) return false;
      if (ledgerToDate && (!paymentDate || paymentDate > ledgerToDate)) return false;

      return true;
    });
  }, [ledgerRows, ledgerNameFilter, ledgerFromDate, ledgerToDate]);

  // Lightweight aggregate feed for month / farmer maths (no joins, no extra columns).
  const { data: paymentFacts = [] } = useQuery({
    queryKey: ["payments", "facts"],
    queryFn: () => fetchAllRows<{
      id: string; payment_date: string; amount: number;
      direction: "in" | "out"; farmer_id: string | null; party_name: string | null;
    }>((includeCount) =>
      supabase.from("payments")
        .select(
          "id,payment_date,amount,direction,farmer_id,party_name",
          includeCount ? { count: "exact" } : undefined,
        )
        .order("payment_date", { ascending: false })
        .order("id", { ascending: true }),
    ),
  });

  const selectedFarmer = useMemo(
    () => farmers.find((f) => f.id === farmerFilter) ?? null,
    [farmers, farmerFilter],
  );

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


  // Farmer-scoped universe (all time), used by summaries and opening balances.
  const scopedReceivables = useMemo(
    () => receivables.filter((r) => matchesFarmer(r)),
    [receivables, matchesFarmer],
  );

  const scopedPayments = useMemo(() => {
    if (farmerFilter === "all" || !selectedFarmer) return paymentFacts;
    const name = selectedFarmer.name.trim().toLowerCase();
    return paymentFacts.filter(
      (p) => p.farmer_id === selectedFarmer.id || (p.party_name ?? "").trim().toLowerCase() === name,
    );
  }, [paymentFacts, farmerFilter, selectedFarmer]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = scopedReceivables.filter((r) => {
      if (sourceFilter !== "all" && r.source !== sourceFilter) return false;

      /*
       * Opening balance is carried forward, so it must remain visible even
       * when a normal transaction status filter is active.
       */
      if (
        statusFilter !== "all" &&
        r.source !== "previous_balance" &&
        r.status !== statusFilter
      ) {
        return false;
      }

      /*
       * Opening balance is historical/carry-forward data. Do not hide it
       * because its stored date is before the selected reporting period.
       */
      if (
        period &&
        r.source !== "previous_balance" &&
        !(r.date >= period.start && r.date <= period.end)
      ) {
        return false;
      }

      if (
        s &&
        !(
          r.party.toLowerCase().includes(s) ||
          (r.farm ?? "").toLowerCase().includes(s) ||
          (r.reference ?? "").toLowerCase().includes(s)
        )
      ) {
        return false;
      }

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
  }, [scopedReceivables, sourceFilter, statusFilter, q, sortBy, period]);

  const totals = useMemo(() => ({
    total: filtered.reduce((s, r) => s + r.total, 0),
    paid: filtered.reduce((s, r) => s + r.paid, 0),
    pending: filtered.reduce((s, r) => s + r.pending, 0),
  }), [filtered]);

  // Per-module breakdown (Collection, Sack, Sorting, Grading, Warehouse…)
  // built from the same farmer/date-scoped receivables shown in the table.
  const bySource = useMemo(() => {
    const map = new Map<string, { source: string; total: number; paid: number; pending: number; count: number }>();
    for (const r of scopedReceivables) {
      /*
       * Opening balance is always a carried-forward amount and should remain
       * in the module breakdown even when a date range is selected.
       */
      if (
        period &&
        r.source !== "previous_balance" &&
        !(r.date >= period.start && r.date <= period.end)
      ) {
        continue;
      }

      const cur = map.get(r.source) ?? {
        source: r.source,
        total: 0,
        paid: 0,
        pending: 0,
        count: 0,
      };
      cur.total += r.total; cur.paid += r.paid; cur.pending += r.pending; cur.count += 1;
      map.set(r.source, cur);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [scopedReceivables, period]);



  // Top-level payment KPIs must reconcile exactly with the receivable rows.
  // Do not subtract ledger payments a second time here: source rows already
  // contain their applied Paid values, and Previous Balance rows include the
  // full opening payment (including any overpayment) in their paid amount.
  //
  // Example:
  //   Total    ₹710
  //   Paid     ₹732
  //   Pending -₹22
  //
  // Therefore the three KPIs must satisfy: Total = Paid + Pending.
  const overall = useMemo(() => {
    const total = scopedReceivables.reduce(
      (sum, r) => sum + Number(r.total ?? 0),
      0,
    );

    const paid = scopedReceivables.reduce(
      (sum, r) => sum + Number(r.paid ?? 0),
      0,
    );

    const pending = Number((total - paid).toFixed(2));

    return {
      grossPayable: total,
      creditAmount: Math.max(0, -pending),
      payable: total,
      paid,
      pending,
      currentBalance: pending,
    };
  }, [scopedReceivables]);

  const farmerSummary = useMemo(() => {
    if (farmerFilter === "all" || !selectedFarmer) return null;
    const out = scopedPayments.filter((p) => p.direction === "out");
    const dates = out.map((p) => p.payment_date).sort();
    const selectedFarms = farmsByFarmer.get(selectedFarmer.id) ?? [];
    const historicalPrevious = paymentHistoricalOpeningBalance(selectedFarmer, selectedFarms);
    const currentRows = scopedReceivables.filter((r) => r.source !== "previous_balance");
    const previousRows = scopedReceivables.filter((r) => r.source === "previous_balance");

    const purchases = currentRows.reduce((sum, r) => sum + Number(r.total ?? 0), 0);
    // Receivable rows are the authoritative applied-payment balances. The
    // ledger is a cash journal and can differ when advances/opening credits
    // have been applied; adding ledger cash here caused the Farmer Summary
    // to disagree with the KPI and module breakdown. It also counted sack
    // payments twice when both sack_payments and the cash ledger were read.
    const paid = scopedReceivables.reduce((sum, r) => sum + Number(r.paid ?? 0), 0);
    const netPending = Number(overall.pending.toFixed(2));
    const advanceAdjusted = currentRows
      .filter((r) => r.source === "collection")
      .reduce((sum, r) => sum + Math.max(0, Number(r.advanceAdjusted ?? 0)), 0);

    return {
      name: selectedFarmer.name,
      purchases,
      previousBalance: historicalPrevious,
      previousBalancePaid: previousRows.reduce((sum, r) => sum + Number(r.paid ?? 0), 0),
      previousBalancePending: previousRows.reduce((sum, r) => sum + Number(r.pending ?? 0), 0),
      payable: Math.max(0, netPending),
      paid,
      pending: Math.max(0, netPending),
      paymentsCount: out.length,
      lastPaymentDate: dates.length ? dates[dates.length - 1] : null,
      weight: scopedReceivables.reduce((sum, r) => sum + (r.weight ?? 0), 0),
      advanceAvailable: Math.max(0, -netPending),
      advanceAdjusted,
    };
  }, [farmerFilter, selectedFarmer, scopedReceivables, scopedPayments, farmsByFarmer, overall]);

  const farmerPaymentDue = useMemo(() => {
    if (!selectedFarmer) return 0;
    // Summary payments are cash payments against positive non-sack balances.
    // Keep the existing allocation contract: opening-credit use is handled by
    // the receivable-specific payment flow, not silently deducted here.
    return scopedReceivables
      .filter((r) => r.source !== "sack" && Number(r.pending ?? 0) > 0.005)
      .reduce((sum, r) => sum + Math.max(0, Number(r.pending ?? 0)), 0);
  }, [selectedFarmer, scopedReceivables]);

  // Month-based reporting: opening (carried forward) → closing balance.
  const monthly = useMemo(() => {
    if (!period) return null;
    const before = scopedReceivables.filter((r) => r.date < period.start);
    const openingBilled = before.reduce((s, r) => s + r.total, 0);
    const openingPaid = before.reduce((s, r) => s + r.paid, 0);
    const opening = Math.max(0, openingBilled - openingPaid);
    const inMonth = scopedReceivables.filter((r) => r.date >= period.start && r.date <= period.end);
    const purchases = inMonth.reduce((s, r) => s + r.total, 0);
    const payments = scopedPayments
      .filter((p) => p.direction === "out" && p.payment_date >= period.start && p.payment_date <= period.end)
      .reduce((s, p) => s + Number(p.amount ?? 0), 0);
    return {
      opening,
      purchases,
      payments,
      pending: inMonth.reduce((s, r) => s + r.pending, 0),
      closing: opening + purchases - payments,
      label: period.label,
      prevLabel: period.prevLabel,
    };
  }, [period, scopedReceivables, scopedPayments]);


  const sendReminders = () => {
    const chosen = filtered.filter((r) => selected.has(rowKey(r)) && r.pending > 0);
    if (!chosen.length) { toast.error("Select at least one pending receivable"); return; }
    // Group by farmer_id if present, else by party name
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

    // Anything still unpaid from before the selected period is carried into the
    // reminder as "Previous Balance" so the farmer sees the true total due.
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
        service: serviceOf(r.source),
        reference: r.reference,
        date: r.date ? fmtDate(r.date) : null,
        pending: r.pending,
        total: r.total,
      }));

    // More than one party → one combined message covering every selected reminder.
    if (list.length > 1) {
      const parties = list.map((g) => {
        const prev = prevBalanceFor(g.farmer_id, g.party);
        return {
          party_name: g.party,
          items: itemsOf(g.items),
          previous_balance: prev,
          total_outstanding: prev + g.items.reduce((s, r) => s + r.pending, 0),
        };
      });
      const msg = bulkPaymentReminderMessage({
        as_of_date: asOf,
        parties,
        grand_total: parties.reduce((s, p) => s + p.total_outstanding, 0),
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
      party_name: g.party,
      as_of_date: asOf,
      items: itemsOf(g.items),
      previous_balance: prev,
      previous_balance_label: period ? `Previous Balance (before ${period.label})` : "Previous Balance",
      total_outstanding: prev + g.items.reduce((s, r) => s + r.pending, 0),
    }));
    toast.success("Opened WhatsApp reminder");
    setSelected(new Set());
  };


  const advanceByFarmer = useMemo(() => {
    const map=new Map<string,number>();
    for (const f of farmers) {
      const farms=farmsByFarmer.get(f.id) ?? [];
      const opening=historicalOpeningBalance({
        farmerPreviousOriginal:f.previous_balance_original != null ? Number(f.previous_balance_original) : Number(f.previous_balance ?? 0),
        farmerPreviousFallback:Number(f.previous_balance ?? 0), farms,
      });
      const initialCredit=Math.max(0,-opening);
      if (initialCredit<=0.005) continue;
      const used=receivables.filter(r=>r.farmer_id===f.id && r.source==='collection')
        .reduce((sum,r)=>sum+Math.max(0,Number(r.advanceAdjusted ?? 0)),0);
      const remaining=Math.max(0,Number((initialCredit-used).toFixed(2)));
      if (remaining>0.005) map.set(f.id,remaining);
    }
    return map;
  },[farmers,farmsByFarmer,receivables]);

  const openFarmerSummaryPayment = () => {
    if (!selectedFarmer) {
      toast.error("Select a farmer first");
      return;
    }

    setFarmerPaymentMode(true);
    setPayTarget(null);
    setPayAmount(farmerPaymentDue > 0.005 ? farmerPaymentDue.toFixed(2) : "");
    setPayMethod("cash");
    setPayRef("");
    setPayNotes("");
    setPayDate(todayIso());
    setPayDraftRestored(false);
    setPayOpen(true);
  };

  const openPay = (r: Receivable) => {
    setFarmerPaymentMode(false);
    const available=r.farmer_id ? (advanceByFarmer.get(r.farmer_id) ?? 0) : 0;
    const advance=r.source==='previous_balance'?0:Math.min(available,Math.max(0,r.pending));
    const cashDue=Math.max(0,r.pending-advance);
    const draft=readLocalDraft<any>(PAYMENTS_PAY_DRAFT_KEY);
    setPayTarget(r);
    if (draft?.targetKey===rowKey(r)) {
      setPayAmount(draft.payAmount ?? cashDue.toFixed(2));
      setPayMethod(draft.payMethod ?? 'cash'); setPayRef(draft.payRef ?? '');
      setPayNotes(draft.payNotes ?? ''); setPayDate(draft.payDate || todayIso()); setPayDraftRestored(true);
    } else {
      setPayAmount(cashDue.toFixed(2)); setPayMethod('cash'); setPayRef(''); setPayNotes(''); setPayDate(todayIso()); setPayDraftRestored(false);
    }
    setPayOpen(true);
  };

  const payAdvanceAvailable=payTarget?.farmer_id ? (advanceByFarmer.get(payTarget.farmer_id) ?? 0) : 0;
  const payAdvanceApplied=payTarget && payTarget.source!=='previous_balance'
    ? Math.min(payAdvanceAvailable,Math.max(0,payTarget.pending)) : 0;

  const recordPayment = useMutation({
    mutationFn: async () => {
      const enteredAmount=Number(payAmount || 0);
      if (!Number.isFinite(enteredAmount) || enteredAmount <= 0) throw new Error('Enter a valid amount');
      if (!payDate) throw new Error('Select the payment date');

      if (farmerPaymentMode) {
        if (!selectedFarmer) throw new Error('Select a farmer first');

        const paymentCutoff = String(payDate).slice(0, 10);
        const eligible = [...scopedReceivables]
          .filter((r) =>
            r.source !== 'sack' &&
            Number(r.total ?? 0) - Number(r.paid ?? 0) > 0.005 &&
            (!r.date || String(r.date).slice(0, 10) <= paymentCutoff)
          )
          .map((r) => {
            const total = Math.max(0, Number(r.total ?? 0));
            const paid = Math.min(total, Math.max(0, Number(r.paid ?? 0)));
            return { ...r, paid, pending: Number(Math.max(0, total - paid).toFixed(2)) };
          })
          .filter((r) => r.pending > 0.005)
          .sort((a, b) => {
            const aOpening = a.source === 'previous_balance' ? 0 : 1;
            const bOpening = b.source === 'previous_balance' ? 0 : 1;
            if (aOpening !== bOpening) return aOpening - bOpening;
            const dateCompare = String(a.date ?? '').localeCompare(String(b.date ?? ''));
            if (dateCompare !== 0) return dateCompare;
            return String(a.id).localeCompare(String(b.id));
          });

        let remaining = enteredAmount;
        const allocations: Array<{
          source: Receivable['source'];
          id: string;
          farm_id: string | null;
          amount: number;
          total: number;
          paid: number;
          advanceAdjusted: number;
          autoAdvanceApplied: number;
        }> = [];

        for (const r of eligible) {
          if (remaining <= 0.005) break;
          const pending = Math.max(0, Number(r.pending ?? 0));
          const amount = Math.min(remaining, pending);
          if (amount <= 0.005) continue;

          allocations.push({
            source: r.source,
            id: r.id,
            farm_id: r.farm_id ?? null,
            amount,
            total: Number(r.total ?? 0),
            paid: Number(r.paid ?? 0),
            advanceAdjusted: Number(r.advanceAdjusted ?? 0),
            autoAdvanceApplied: Number(r.autoAdvanceApplied ?? 0),
          });

          remaining = Math.max(0, remaining - amount);
        }

        for (const allocation of allocations) {
          if (allocation.source === 'previous_balance') {
            if (allocation.farm_id) {
              const { data: farmRow, error: farmError } = await (supabase.from('farms') as any)
                .select('opening_balance,opening_balance_paid')
                .eq('id', allocation.farm_id)
                .single();
              if (farmError) throw farmError;

              const openingTotal = Math.max(0, Number(farmRow?.opening_balance ?? allocation.total ?? 0));
              const currentPaid = Math.max(0, Number(farmRow?.opening_balance_paid ?? 0));
              const nextPaid = Math.min(
                openingTotal,
                Math.round((currentPaid + allocation.amount) * 100) / 100,
              );

              const { error: updateError } = await (supabase.from('farms') as any)
                .update({ opening_balance_paid: nextPaid })
                .eq('id', allocation.farm_id);
              if (updateError) throw updateError;
            } else {
              const { data: farmerRow, error: farmerError } = await (supabase.from('farmers') as any)
                .select('previous_balance_paid')
                .eq('id', selectedFarmer.id)
                .single();
              if (farmerError) throw farmerError;

              const currentPaid = Math.max(0, Number(farmerRow?.previous_balance_paid ?? 0));
              const openingTotal = Math.max(0, Number(allocation.total ?? 0));
              const nextPaid = Math.min(
                openingTotal,
                Math.round((currentPaid + allocation.amount) * 100) / 100,
              );

              const { error: updateError } = await (supabase.from('farmers') as any)
                .update({ previous_balance_paid: nextPaid })
                .eq('id', selectedFarmer.id);
              if (updateError) throw updateError;
            }
            continue;
          }

          const table = allocation.source === 'godown'
            ? 'warehouse_lots'
            : allocation.source === 'warehouse'
              ? 'warehousing'
              : (allocation.source === 'sorting' || allocation.source === 'grading')
                ? 'sorting'
                : 'purchases';

          const paidField =
            allocation.source === 'warehouse' || allocation.source === 'godown'
              ? 'amount_received'
              : 'amount_paid';

          const sourceRow = await (db.from(table) as any)
            .select(`id,${paidField}`)
            .eq('id', allocation.id)
            .single();

          if (sourceRow.error) throw sourceRow.error;

          const total = Math.max(0, Number(allocation.total ?? 0));
          const currentPaid = Math.max(0, Number(sourceRow.data?.[paidField] ?? allocation.paid ?? 0));
          // A legacy opening advance may already reduce the visible pending
          // amount without being persisted on this purchase yet. Persist that
          // amount together with the new cash payment so the row remains paid
          // after the next refresh and is not charged again.
          const autoAdvanceApplied = allocation.source === 'collection'
            ? Math.max(0, Number(allocation.autoAdvanceApplied ?? 0))
            : 0;
          const newPaid = Math.min(
            total,
            currentPaid + autoAdvanceApplied + allocation.amount,
          );
          const newPending = Number(Math.max(0, total - newPaid).toFixed(2));
          const paymentStatus = newPending <= 0.005 ? 'paid' : newPaid > 0 ? 'partial' : 'pending';
          const updatePayload: Record<string, unknown> = {
            [paidField]: newPaid,
            pending_amount: newPending,
            payment_status: paymentStatus,
          };
          if (allocation.source === 'collection' && Number(allocation.advanceAdjusted ?? 0) > 0) {
            updatePayload.advance_adjusted_amount = Math.min(
              total,
              Math.max(0, Number(allocation.advanceAdjusted ?? 0)),
            );
          }

          const { error: updateError } = await (db.from(table) as any)
            .update(updatePayload)
            .eq('id', allocation.id);

          if (updateError) throw updateError;
        }

        const advanceAmount = Math.round(Math.max(0, remaining) * 100) / 100;
        const allocationMarker = `ROUTES_FARMER_SUMMARY_PAYMENT_V1:${JSON.stringify({
          farmer_id: selectedFarmer.id,
          allocations,
          advanceAmount,
        })}`;

        const ledgerNotes = [
          payNotes?.trim() || `Farmer summary payment for ${selectedFarmer.name}`,
          allocationMarker,
        ].join('\n');

        const { error: paymentError } = await supabase.from('payments').insert({
          payment_date: payDate,
          kind: 'collection',
          direction: 'out',
          farmer_id: selectedFarmer.id,
          party_name: null,
          amount: enteredAmount,
          method: payMethod || null,
          reference_no: payRef || 'Farmer Payment',
          notes: ledgerNotes,
          created_by: user?.id ?? null,
        });

        if (paymentError) throw paymentError;

        return { advanceAmount };
      }

      if (!payTarget) throw new Error('Missing target');

      const advanceAvailable=payTarget.farmer_id ? (advanceByFarmer.get(payTarget.farmer_id) ?? 0) : 0;
      const persistedPaid=Math.max(0,Number(payTarget.paid ?? 0)-Number(payTarget.autoAdvanceApplied ?? 0));
      const allocation=allocatePayment({
        total:Number(payTarget.total ?? 0), paid:persistedPaid, enteredAmount,
        availableAdvance:advanceAvailable, useAdvance:payTarget.source!=='previous_balance',
      });
      const {advanceUsed,cashApplied,overpayment}=allocation;

      if (enteredAmount<=0.005 && advanceUsed<=0.005 && payTarget.source!=='previous_balance')
        throw new Error('Enter a payment amount or use an available advance');

      if (payTarget.source==='previous_balance') {
        if (!payTarget.farmer_id) throw new Error('Previous balance is not linked to a farmer');

        if (payTarget.farm_id) {
          const { data: farmRow, error: farmError } = await (supabase.from('farms') as any)
            .select('opening_balance,opening_balance_paid')
            .eq('id', payTarget.farm_id)
            .single();
          if (farmError) throw farmError;

          const openingTotal = Math.max(0, Number(payTarget.total ?? farmRow?.opening_balance ?? 0));
          const alreadyPaid = Math.max(0, Number(farmRow?.opening_balance_paid ?? payTarget.paid ?? 0));
          const remainingOpening = Math.max(0, openingTotal - alreadyPaid);
          const amountApplied = Math.min(enteredAmount, remainingOpening);
          const nextOpeningPaid = Math.min(openingTotal, alreadyPaid + amountApplied);

          const { error: updateFarmError } = await (supabase.from('farms') as any)
            .update({ opening_balance_paid: nextOpeningPaid })
            .eq('id', payTarget.farm_id);
          if (updateFarmError) throw updateFarmError;
        } else {
          // Keep the legacy farmer-level opening balance behavior when no farm is attached.
          const { data: farmerRow, error: farmerError } = await (supabase.from('farmers') as any)
            .select('previous_balance,previous_balance_paid')
            .eq('id', payTarget.farmer_id)
            .single();
          if (farmerError) throw farmerError;

          const openingTotal = Math.max(0, Number(payTarget.total ?? farmerRow?.previous_balance ?? 0));
          const alreadyPaid = Math.max(0, Number(farmerRow?.previous_balance_paid ?? payTarget.paid ?? 0));
          const remainingOpening = Math.max(0, openingTotal - alreadyPaid);
          const amountApplied = Math.min(enteredAmount, remainingOpening);
          const nextOpeningPaid = Math.min(openingTotal, alreadyPaid + amountApplied);

          const { error: updateFarmerError } = await (supabase.from('farmers') as any)
            .update({ previous_balance_paid: nextOpeningPaid })
            .eq('id', payTarget.farmer_id);
          if (updateFarmerError) throw updateFarmerError;
        }
      } else if (payTarget.source==='sack') {
        if (cashApplied>0) {
          const ins=await db.from('sack_payments').insert({
            farmer_id:payTarget.farmer_id,payment_date:payDate,sacks_paid:Math.round(cashApplied/SACK_RATE),
            rate_per_sack:SACK_RATE,amount:cashApplied,method:payMethod||null,notes:payNotes||'Sack charges payment',
          } as any);
          if (ins.error) throw ins.error;
        }
      } else {
        const table=payTarget.source==='godown'?'warehouse_lots':payTarget.source==='warehouse'?'warehousing':
          (payTarget.source==='sorting'||payTarget.source==='grading')?'sorting':'purchases';
        const paidField=(payTarget.source==='warehouse'||payTarget.source==='godown')?'amount_received':'amount_paid';
        const updatePayload:any={
          [paidField]:allocation.newPaid,pending_amount:allocation.newPending,payment_status:allocation.status,
        };
        if (payTarget.source==='collection' && advanceUsed>0) {
          const existingPersisted=Math.max(0,Number(payTarget.advanceAdjusted ?? 0)-Number(payTarget.autoAdvanceApplied ?? 0));
          updatePayload.advance_adjusted_amount=Math.min(Number(payTarget.total ?? 0),existingPersisted+advanceUsed);
        }
        const upd=await (db.from(table) as any).update(updatePayload).eq('id',payTarget.id);
        if (upd.error) throw upd.error;
      }

      // Advance is an accounting offset, never a cash ledger row.
      if (enteredAmount>0.005) {
        const kind=(payTarget.source==='sorting'||payTarget.source==='grading')?'sorting':'collection';
        const paymentNotes=payNotes||`Payment against ${SOURCE_LABEL[payTarget.source] ?? payTarget.source} #${payTarget.reference ?? payTarget.id.slice(0,8)}`;
        const extra=[
          advanceUsed>0?`₹${advanceUsed.toFixed(2)} adjusted from previous balance / advance`:null,
          overpayment>0?`₹${overpayment.toFixed(2)} added to farmer Current Balance as advance`:null,
        ].filter(Boolean).join(' · ');
        const ins=await supabase.from('payments').insert({
          payment_date:payDate,kind,direction:'out',farmer_id:payTarget.farmer_id,
          party_name:payTarget.farmer_id?null:payTarget.party,amount:enteredAmount,method:payMethod||null,
          reference_no:payRef||payTarget.reference||null,notes:extra?`${paymentNotes} (${extra})`:paymentNotes,created_by:user?.id??null,
        });
        if (ins.error) throw ins.error;
      }
    },
    onSuccess:(result)=>{
      play('payment','Payment recorded');
      const advanceAmount =
        result && typeof result === 'object' && 'advanceAmount' in result
          ? Number((result as { advanceAmount?: number }).advanceAmount ?? 0)
          : 0;
      if (farmerPaymentMode && advanceAmount > 0.005) {
        toast.success(`Payment recorded. ${inr(advanceAmount)} kept as advance.`);
      } else {
        toast.success('Payment recorded');
      }
      qc.invalidateQueries({queryKey:['receivables']}); qc.invalidateQueries({queryKey:['farmers']});
      qc.invalidateQueries({queryKey:['payments']}); qc.invalidateQueries({queryKey:['purchases']});
      qc.invalidateQueries({queryKey:['sorting']}); qc.invalidateQueries({queryKey:['sacks']}); qc.invalidateQueries({queryKey:['dashboard']});
      setPayOpen(false); setPayTarget(null); setFarmerPaymentMode(false); setPayDraftRestored(false); clearLocalDraft(PAYMENTS_PAY_DRAFT_KEY);
    },
    onError:(e:any)=>toast.error(e?.message??'Could not record payment'),
  });

  const bulkSelected = useMemo(
    () => filtered.filter((r) => selected.has(rowKey(r)) && r.pending > 0),
    [filtered, selected],
  );
  const bulkTotalPending = useMemo(
    () => bulkSelected.reduce((s, r) => s + r.pending, 0),
    [bulkSelected],
  );

  // A farmer is identified by their name so that records coming from different
  // modules (Collection, Drying, Sorting, Grading, Godown, Dispatch) group together.
  const partyKey = (r: Receivable) => r.party.trim().toLowerCase();
  const bulkPartyCount = useMemo(
    () => new Set(bulkSelected.map(partyKey)).size,
    [bulkSelected],
  );

  const openBulkPay = () => {
    if (!bulkSelected.length) { toast.error("Select at least one pending receivable"); return; }
    if (bulkPartyCount > 1) { toast.error("Bulk Payment can only be processed for one farmer at a time. Please select records for a single farmer."); return; }

    const draft = readLocalDraft<{
      selected: string[];
      bulkMethod: string;
      bulkRef: string;
      bulkNotes: string;
      bulkDate: string;
      bulkAmount?: string;
    }>(PAYMENTS_BULK_DRAFT_KEY);

    if (draft?.selected?.length) {
      const selectedKeys = new Set(draft.selected);
      const matchesCurrent = bulkSelected.every((r) => selectedKeys.has(rowKey(r)));
      if (matchesCurrent) {
        setSelected(new Set(draft.selected));
        setBulkMethod(draft.bulkMethod ?? "cash");
        setBulkRef(draft.bulkRef ?? "");
        setBulkNotes(draft.bulkNotes ?? "");
        setBulkDate(draft.bulkDate || todayIso());
        setBulkAmount(draft.bulkAmount ?? "");
        setBulkDraftRestored(true);
        setBulkOpen(true);
        return;
      }
    }

    setBulkMethod("cash");
    setBulkRef("");
    setBulkNotes("");
    setBulkDate(todayIso());
    setBulkAmount("");
    setBulkDraftRestored(false);
    setBulkOpen(true);
  };

  const recordBulkPayment = useMutation({
    mutationFn: async () => {
      if (!bulkSelected.length) throw new Error("No receivables selected");
      if (!bulkDate) throw new Error("Select the payment date");
      if (bulkPartyCount > 1) throw new Error("Bulk Payment can only be processed for one farmer at a time. Please select records for a single farmer.");

      const enteredAmount = Number(bulkAmount || 0);
      if (!Number.isFinite(enteredAmount) || enteredAmount <= 0) {
        throw new Error("Enter the actual amount received");
      }

      const totalSelectedDue = Number(bulkSelected.reduce((sum, r) => {
        const total = Math.max(0, Number(r.total ?? 0));
        const paid = Math.min(total, Math.max(0, Number(r.paid ?? 0)));
        return sum + Math.max(0, total - paid);
      }, 0).toFixed(2));

      if (enteredAmount - totalSelectedDue > 0.005) {
        throw new Error(`Payment amount cannot exceed the selected outstanding balance of ${inr(totalSelectedDue)}. Record any extra amount separately as farmer advance.`);
      }

      const bulkAllocationOrder = [...bulkSelected].sort((a, b) =>
        String(a.date ?? "").localeCompare(String(b.date ?? "")) ||
        String(a.id).localeCompare(String(b.id)),
      );
      const futureRows = bulkAllocationOrder.filter((r) => r.date && String(r.date).slice(0, 10) > bulkDate);
      if (futureRows.length) {
        throw new Error(`Payment date cannot be earlier than the selected transaction date (${futureRows[0].date}). Remove future-dated entries or change the payment date.`);
      }

      let remaining = Math.round(enteredAmount * 100) / 100;
      let recordedCount = 0;

      for (const r of bulkAllocationOrder) {
        if (remaining <= 0.005) break;

        const total = Math.max(0, Number(r.total ?? 0));
        const alreadyPaid = Math.min(total, Math.max(0, Number(r.paid ?? 0)));
        const pending = Number(Math.max(0, total - alreadyPaid).toFixed(2));
        const cashApplied = Number(Math.min(remaining, pending).toFixed(2));
        if (cashApplied <= 0.005) continue;

        const newPaid = Number(Math.min(total, alreadyPaid + cashApplied).toFixed(2));
        const newPending = Number(Math.max(0, total - newPaid).toFixed(2));
        const nextStatus: PaymentStatus = newPending <= 0.005
          ? "paid"
          : newPaid > 0.005 ? "partial" : "pending";

        if (r.source === "previous_balance") {
          if (!r.farmer_id) throw new Error("Previous balance is not linked to a farmer");

          if (r.farm_id) {
            const { data: farmRow, error: farmError } = await (supabase.from("farms") as any)
              .select("opening_balance,opening_balance_paid")
              .eq("id", r.farm_id)
              .single();
            if (farmError) throw farmError;

            const openingTotal = Math.max(0, Number(r.total ?? farmRow?.opening_balance ?? 0));
            const alreadyPaidOpening = Math.max(0, Number(farmRow?.opening_balance_paid ?? r.paid ?? 0));
            const nextPaid = Math.min(openingTotal, Number((alreadyPaidOpening + cashApplied).toFixed(2)));
            const { error: updateError } = await (supabase.from("farms") as any)
              .update({ opening_balance_paid: nextPaid })
              .eq("id", r.farm_id);
            if (updateError) throw updateError;
          } else {
            const { data: farmerRow, error: farmerError } = await (supabase.from("farmers") as any)
              .select("previous_balance,previous_balance_paid")
              .eq("id", r.farmer_id)
              .single();
            if (farmerError) throw farmerError;

            const openingTotal = Math.max(0, Number(r.total ?? farmerRow?.previous_balance ?? 0));
            const alreadyPaidOpening = Math.max(0, Number(farmerRow?.previous_balance_paid ?? r.paid ?? 0));
            const nextPaid = Math.min(openingTotal, Number((alreadyPaidOpening + cashApplied).toFixed(2)));
            const { error: updateError } = await (supabase.from("farmers") as any)
              .update({ previous_balance_paid: nextPaid })
              .eq("id", r.farmer_id);
            if (updateError) throw updateError;
          }
        } else if (r.source === "sack") {
          const insSack = await db.from("sack_payments").insert({
            farmer_id: r.farmer_id,
            payment_date: bulkDate,
            sacks_paid: Math.round(cashApplied / SACK_RATE),
            rate_per_sack: SACK_RATE,
            amount: cashApplied,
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
          const updatePayload: Record<string, unknown> = {
            [paidField]: newPaid,
            pending_amount: newPending,
            payment_status: nextStatus,
          };
          if (r.source === "collection" && Number(r.advanceAdjusted ?? 0) > 0) {
            updatePayload.advance_adjusted_amount = Math.min(
              total,
              Math.max(0, Number(r.advanceAdjusted ?? 0)),
            );
          }
          const upd = await (db.from(table) as any)
            .update(updatePayload as any)
            .eq("id", r.id);
          if (upd.error) throw upd.error;
        }

        const kind = (r.source === "sorting" || r.source === "grading") ? "sorting" : "collection";
        const ins = await supabase.from("payments").insert({
          payment_date: bulkDate,
          kind,
          direction: "out",
          farmer_id: r.farmer_id,
          party_name: r.farmer_id ? null : r.party,
          amount: cashApplied,
          method: bulkMethod || null,
          reference_no: bulkRef || r.reference || null,
          notes: bulkNotes || `Bulk payment against ${SOURCE_LABEL[r.source] ?? r.source} #${r.reference ?? r.id.slice(0, 8)}`,
          created_by: user?.id ?? null,
        });
        if (ins.error) throw ins.error;

        remaining = Number(Math.max(0, remaining - cashApplied).toFixed(2));
        recordedCount += 1;
      }

      if (remaining > 0.005) {
        throw new Error(`Only ${inr(enteredAmount - remaining)} could be allocated. The remaining ${inr(remaining)} was not recorded. Refresh and try again.`);
      }
      return { recordedCount, enteredAmount };
    },
    onSuccess: (result) => {
      const count = result?.recordedCount ?? bulkSelected.length;
      play("payment", `Recorded ${count} payment${count === 1 ? "" : "s"}`);
      toast.success(`Recorded ${inr(result?.enteredAmount ?? Number(bulkAmount))} across ${count} receivable${count === 1 ? "" : "s"}. Any unpaid balance remains pending.`);
      qc.invalidateQueries({ queryKey: ["receivables"] });
      qc.invalidateQueries({ queryKey: ["payments"] });
      qc.invalidateQueries({ queryKey: ["purchases"] });
      qc.invalidateQueries({ queryKey: ["sorting"] });
      qc.invalidateQueries({ queryKey: ["sacks"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      setBulkOpen(false);
      setSelected(new Set());
      setBulkDraftRestored(false);
      setBulkAmount("");
      clearLocalDraft(PAYMENTS_BULK_DRAFT_KEY);
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not record bulk payment"),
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
        // Ledger entries are now farmer-only. Keep the DB column null for new entries.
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
    // Get the payment before deleting it so we can reverse
    // the exact amount from the receivable it was recorded against.
    const { data: payment, error: paymentFetchError } = await supabase
      .from("payments")
      .select("id,amount,direction,kind,farmer_id,reference_no,notes")
      .eq("id", id)
      .single();

    if (paymentFetchError) throw paymentFetchError;
    if (!payment) throw new Error("Payment entry not found");

    const amount = Math.max(0, Number(payment.amount ?? 0));
    const reference = String(payment.reference_no ?? "").trim();
    const normalizedReference = reference.toLowerCase();
    const farmerSummaryMarker = "ROUTES_FARMER_SUMMARY_PAYMENT_V1:";

    if (payment.direction === "out" && String(payment.notes ?? "").includes(farmerSummaryMarker)) {
      const markerIndex = String(payment.notes ?? "").indexOf(farmerSummaryMarker);
      const markerJson = String(payment.notes ?? "").slice(markerIndex + farmerSummaryMarker.length).trim();

      let allocationData: {
        farmer_id?: string;
        allocations?: Array<{ source: Receivable["source"]; id: string; farm_id?: string | null; amount: number }>;
      };

      try {
        allocationData = JSON.parse(markerJson);
      } catch {
        throw new Error("Could not read Farmer Summary payment allocation data");
      }

      for (const allocation of allocationData.allocations ?? []) {
        const appliedAmount = Math.max(0, Number(allocation.amount ?? 0));
        if (appliedAmount <= 0.005) continue;

        if (allocation.source === "previous_balance") {
          // Farm-wise rows created by older Farmer Summary versions may not
          // have farm_id in the stored allocation marker, but their row id
          // still contains the exact farm id as opening-farm-<farm_id>.
          const encodedFarmId =
            allocation.farm_id ??
            (String(allocation.id).startsWith("opening-farm-")
              ? String(allocation.id).slice("opening-farm-".length)
              : null);

          if (encodedFarmId) {
            const { data: farmRow, error: farmError } = await (supabase.from("farms") as any)
              .select("opening_balance_paid")
              .eq("id", encodedFarmId)
              .single();
            if (farmError) throw farmError;

            const currentPaid = Math.max(0, Number(farmRow?.opening_balance_paid ?? 0));
            const restoredPaid = Math.max(0, currentPaid - appliedAmount);

            const { error: updateFarmError } = await (supabase.from("farms") as any)
              .update({ opening_balance_paid: restoredPaid })
              .eq("id", encodedFarmId);
            if (updateFarmError) throw updateFarmError;
          } else {
            const farmerId = allocationData.farmer_id ?? payment.farmer_id;
            if (!farmerId) continue;

            const { data: farmerRow, error: farmerError } = await (supabase.from("farmers") as any)
              .select("previous_balance_paid")
              .eq("id", farmerId)
              .single();
            if (farmerError) throw farmerError;

            const currentPaid = Math.max(0, Number(farmerRow?.previous_balance_paid ?? 0));
            const restoredPaid = Math.max(0, currentPaid - appliedAmount);

            const { error: updateFarmerError } = await (supabase.from("farmers") as any)
              .update({ previous_balance_paid: restoredPaid })
              .eq("id", farmerId);
            if (updateFarmerError) throw updateFarmerError;
          }
          continue;
        }

        const table = allocation.source === "godown"
          ? "warehouse_lots"
          : allocation.source === "warehouse"
            ? "warehousing"
            : (allocation.source === "sorting" || allocation.source === "grading")
              ? "sorting"
              : "purchases";

        const paidField =
          allocation.source === "warehouse" || allocation.source === "godown"
            ? "amount_received"
            : "amount_paid";
        const totalField =
          allocation.source === "warehouse"
            ? "total_amount"
            : allocation.source === "godown"
              ? "final_charge"
              : (allocation.source === "sorting" || allocation.source === "grading")
                ? "amount"
                : "gross_amount";

        const sourceRow = await (db.from(table) as any)
          .select(`id,${paidField},${totalField}`)
          .eq("id", allocation.id)
          .single();
        if (sourceRow.error) throw sourceRow.error;

        const total = Number(sourceRow.data?.[totalField] ?? 0);
        const currentPaid = Math.max(0, Number(sourceRow.data?.[paidField] ?? 0));
        const restoredPaid = Math.max(0, currentPaid - appliedAmount);
        const restoredPending = Math.max(0, total - restoredPaid);
        const restoredStatus = restoredPending <= 0.005
          ? "paid"
          : restoredPaid > 0
            ? "partial"
            : "pending";

        const { error: updateError } = await (db.from(table) as any)
          .update({
            [paidField]: restoredPaid,
            pending_amount: restoredPending,
            payment_status: restoredStatus,
          })
          .eq("id", allocation.id);
        if (updateError) throw updateError;
      }
    } else {

    // ---------------------------------------------------------
    // 1. Previous / Opening Balance
    // ---------------------------------------------------------
    if (
      payment.direction === "out" &&
      payment.farmer_id &&
      normalizedReference === "opening balance"
    ) {
      const { data: farmerRow, error: farmerError } =
        await (supabase.from("farmers") as any)
          .select("previous_balance_paid")
          .eq("id", payment.farmer_id)
          .single();

      if (farmerError) throw farmerError;

      const currentPaid = Math.max(
        0,
        Number(farmerRow?.previous_balance_paid ?? 0),
      );

      const restoredPaid = Math.max(
        0,
        currentPaid - amount,
      );

      const { error: updateFarmerError } =
        await (supabase.from("farmers") as any)
          .update({
            previous_balance_paid: restoredPaid,
          })
          .eq("id", payment.farmer_id);

      if (updateFarmerError) {
        throw updateFarmerError;
      }
    }

    // ---------------------------------------------------------
    // 2. Collection / Purchase Receivable
    // ---------------------------------------------------------
    if (
      payment.direction === "out" &&
      payment.farmer_id &&
      normalizedReference !== "opening balance" &&
      reference
    ) {
      let purchase: any = null;

      const { data: receiptMatch, error: receiptError } =
        await (supabase.from("purchases") as any)
          .select("id,gross_amount,amount_paid")
          .eq("farmer_id", payment.farmer_id)
          .eq("receipt_no", reference)
          .maybeSingle();

      if (receiptError) throw receiptError;

      if (receiptMatch) {
        purchase = receiptMatch;
      } else {
        const { data: orderMatch, error: orderError } =
          await (supabase.from("purchases") as any)
            .select("id,gross_amount,amount_paid")
            .eq("farmer_id", payment.farmer_id)
            .eq("order_no", reference)
            .maybeSingle();

        if (orderError) throw orderError;

        if (orderMatch) {
          purchase = orderMatch;
        }
      }

      if (purchase) {
        const total = Math.max(
          0,
          Number(purchase.gross_amount ?? 0),
        );

        const currentPaid = Math.max(
          0,
          Number(purchase.amount_paid ?? 0),
        );

        const restoredPaid = Math.max(
          0,
          currentPaid - amount,
        );

        const restoredPending = Math.max(
          0,
          total - restoredPaid,
        );

        const restoredStatus =
          restoredPending <= 0.005
            ? "paid"
            : restoredPaid > 0
              ? "partial"
              : "pending";

        const { error: updatePurchaseError } =
          await (supabase.from("purchases") as any)
            .update({
              amount_paid: restoredPaid,
              pending_amount: restoredPending,
              payment_status: restoredStatus,
            })
            .eq("id", purchase.id);

        if (updatePurchaseError) {
          throw updatePurchaseError;
        }
      }
    }

    }

    // ---------------------------------------------------------
    // 3. Finally delete the ledger entry
    // ---------------------------------------------------------
    const { error: deleteError } = await supabase
      .from("payments")
      .delete()
      .eq("id", id);

    if (deleteError) throw deleteError;
  },

  onSuccess: () => {
    toast.success("Payment deleted and receivable restored");

    // Refresh everything affected by the deleted payment.
    qc.invalidateQueries({ queryKey: ["payments"] });
    qc.invalidateQueries({ queryKey: ["receivables"] });
    qc.invalidateQueries({ queryKey: ["farmers"] });
    qc.invalidateQueries({ queryKey: ["purchases"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  },

  onError: (e: any) => {
    toast.error(e?.message ?? "Could not delete payment");
  },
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

  const H = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
    <th className={`px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap ${right ? "text-right" : ""}`}>{children}</th>
  );

  const exportCsv = () => {
    const rows = filtered;
    if (!rows.length && !ledgerRows.length) { toast.error("Nothing to export"); return; }
    const recHeader = ["Section","Source","Date","Party","Farm","Receipt","Total","Paid","Pending","Status"];
    const recLines = rows.map((r) => [
      "Receivable", SOURCE_LABEL[r.source] ?? r.source, r.date, r.party, r.farm ?? "", r.reference ?? "", r.total, r.paid, r.pending, r.status,
    ]);
    const toCsv = (arr: (string | number)[][]) =>
      arr.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  const totalReceivable = rows.reduce((sum, r) => sum + Number(r.total ?? 0), 0);

const totalPaid = rows.reduce((sum, r) => sum + Number(r.paid ?? 0), 0);

const totalPending = Math.max(0, totalReceivable - totalPaid);

const totalRow = [
  "TOTAL RECEIVABLE",
  "",
  "",
  "",
  "",
  "",
  totalReceivable,
  totalPaid,
  totalPending,
  "",
];

const csv = [
  toCsv([recHeader]),
  toCsv(recLines),
  "",
  toCsv([totalRow]),
].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `payments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /* ----------------------- Farmer statement (PDF/JPEG/Excel) ---------------------- */
  const buildStatement = () => {
    if (!selectedFarmer) return null;
    const rows: StatementRow[] = filtered.map((r) => ({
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
    // Inside the selected period vs. carried forward from before it.
    const pendingRows = scopedReceivables.filter((r) => r.pending > 0);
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


      {/* Financial dashboard */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <KPI label={farmerSummary ? `${farmerSummary.name} — Net Payable` : "Total Receivable"}
          value={inr(overall.payable)} icon={IndianRupee} tone="text-brand" />
        <KPI label="Total Paid" value={inr(overall.paid)} icon={ArrowDownCircle} tone="text-emerald-600 dark:text-emerald-400" />
        <KPI label="Total Pending" value={inr(overall.pending)} icon={ArrowUpCircle} tone="text-rose-600 dark:text-rose-400" />
      </div>

      {/* Module-wise breakdown */}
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
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <CardTitle className="text-base">Farmer Summary — {farmerSummary.name}</CardTitle>
            {canWrite && (
              <Button
                size="sm"
                className="rounded-xl"
                onClick={openFarmerSummaryPayment}
              >
                <Wallet className="size-4 mr-1.5" />
                Record Payment
              </Button>
            )}
          </CardHeader>
          <CardContent className="grid grid-cols-2 md:grid-cols-6 gap-4 text-sm">
            <Stat label="Current Purchases" value={inr(farmerSummary.purchases)} />
            <Stat label="Previous Balance" value={inr(farmerSummary.previousBalance)} tone="text-amber-600 dark:text-amber-400" />
            <Stat label="Previous Balance Pending" value={inr(farmerSummary.previousBalancePending)} tone="text-orange-600 dark:text-orange-400" />
            {farmerSummary.advanceAvailable > 0 && (
              <Stat label="Advance (Extra Paid)" value={inr(farmerSummary.advanceAvailable)} tone="text-emerald-600 dark:text-emerald-400" />
            )}
            <Stat label="Total Paid (incl. advance)" value={inr(farmerSummary.paid)} tone="text-emerald-600 dark:text-emerald-400" />
            <Stat label="Total Balance Due" value={inr(farmerSummary.pending)} tone="text-rose-600 dark:text-rose-400" />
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
            <Select value={farmerFilter} onValueChange={setFarmerFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All farmers</SelectItem>
                {farmers.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
              </SelectContent>
            </Select>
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
            <Label>Search Farmer/Receipt#/Farm</Label>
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
        <CardContent className="p-0">
          <div className="max-h-[65vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-30 bg-background text-left shadow-sm">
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
                  <td className="px-3 py-3 text-right tabular-nums">{r.raw_qty_kg != null ? `${r.raw_qty_kg.toFixed(2)} kg` : "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.dry_qty_kg != null ? `${r.dry_qty_kg.toFixed(2)} kg` : "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold">{inr(r.total)}</td>

                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                    <div>{inr(r.paid)}</div>
                    {Number((r as any).advanceAdjusted ?? 0) > 0 && (
                      <div className="text-[10px] leading-tight font-medium text-emerald-600/80 dark:text-emerald-300/80">
                        ({inr(Number((r as any).advanceAdjusted ?? 0))} adjusted from previous balance / advance)
                      </div>
                    )}
                  </td>
                  <td className={cn(
                    "px-3 py-3 text-right tabular-nums",
                    r.pending < 0
                      ? "font-semibold text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400",
                  )}>
                    {r.pending < 0 ? `-${inr(Math.abs(r.pending))} adv.` : inr(r.pending)}
                  </td>
                  <td className="px-3 py-3">
                    {r.pending < 0 ? (
                      <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        Advance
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
            </tbody>
            {filtered.length > 0 && (
              <tfoot className="sticky bottom-0 z-20 bg-background/95 backdrop-blur-md shadow-[0_-4px_12px_rgba(0,0,0,0.12)]">
                <tr className="font-semibold border-t border-border">
                  <td className="px-3 py-3" colSpan={7}>Total ({filtered.length} records)</td>
                  <td className="px-3 py-3 text-right tabular-nums">{inr(totals.total)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(totals.paid)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-rose-600 dark:text-rose-400">{inr(totals.pending)}</td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            )}
            </table>
          </div>
        </CardContent>
      </Card>


      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Payment Ledger</CardTitle>
            <span className="text-xs text-muted-foreground tabular-nums">
              Showing {filteredLedgerRows.length.toLocaleString("en-IN")} of {ledgerRows.length.toLocaleString("en-IN")} entries
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="ledger-name-filter">Farmer / Party Name</Label>
              <Input
                id="ledger-name-filter"
                value={ledgerNameFilter}
                onChange={(e) => setLedgerNameFilter(e.target.value)}
                placeholder="Search name…"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ledger-from-date">From Date</Label>
              <Input
                id="ledger-from-date"
                type="date"
                value={ledgerFromDate}
                max={ledgerToDate || undefined}
                onChange={(e) => setLedgerFromDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ledger-to-date">To Date</Label>
              <Input
                id="ledger-to-date"
                type="date"
                value={ledgerToDate}
                min={ledgerFromDate || undefined}
                onChange={(e) => setLedgerToDate(e.target.value)}
              />
            </div>
          </div>
        </CardHeader>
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
              {!ledgerLoading && filteredLedgerRows.length === 0 && (
                <tr><td colSpan={8} className="p-10 text-center text-muted-foreground">
                  {ledgerRows.length === 0 ? "No ledger entries yet." : "No ledger entries match these filters."}
                </td></tr>
              )}
              {filteredLedgerRows.map((r) => (
                <tr key={r.id} className="hover:bg-muted/30">
                  <td className="px-3 py-3 whitespace-nowrap">
                   <div>
                    {r.payment_date
                      ? `${fmtDate(r.payment_date)}, ${fmtDateTime(r.created_at).split(", ").slice(1).join(", ")}`
                      : fmtDateTime(r.created_at)}
                  </div>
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
                  <td className="px-3 py-3 font-medium">{r.farmer?.name ?? r.party_name ?? "—"}</td>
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
          setFarmerPaymentMode(false);
          setPayDraftRestored(false);
          clearLocalDraft(PAYMENTS_PAY_DRAFT_KEY);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Record Payment</DialogTitle>
            {farmerPaymentMode && selectedFarmer ? (
              <DialogDescription>
                {selectedFarmer.name} · Farmer Payment · Payable excluding Sack Charges {inr(farmerPaymentDue)}
              </DialogDescription>
            ) : payTarget ? (
              <DialogDescription>
                {payTarget.party} · {payTarget.source} · Pending {inr(payTarget.pending)} of {inr(payTarget.total)}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <F label="Payment Date"><Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></F>
            <F label="Cash Amount (₹)" required>
              <Input
                type="number"
                step="0.01"
                min="0"
                className="tabular-nums"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
              />
              {((farmerPaymentMode && Number(payAmount || 0) > farmerPaymentDue) ||
                (!farmerPaymentMode && payTarget && Number(payAmount || 0) > Math.max(0, payTarget.pending))) && (
                <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                  The extra amount will be treated as farmer advance. Sack Charges are not included in this payment.
                </p>
              )}
            </F>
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
                    setPayAmount(Math.max(0, payTarget.pending).toFixed(2));
                    setPayMethod("cash");
                    setPayRef("");
                    setPayNotes("");
                    setPayDate(todayIso());
                  }
                }}
              >
                Discard Draft
              </Button>
            )}
            <Button variant="ghost" onClick={() => {
              setPayOpen(false);
              setPayTarget(null);
              setFarmerPaymentMode(false);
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
              Enter the cash actually received. The system allocates it across the selected receivables in order; any unpaid amount stays pending.
              Selected outstanding: {inr(bulkTotalPending)}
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
            <div className="md:col-span-2">
              <F label="Actual Amount Received (₹)">
                <Input
                  type="number"
                  min="0.01"
                  max={bulkTotalPending}
                  step="0.01"
                  value={bulkAmount}
                  onChange={(e) => setBulkAmount(e.target.value)}
                  placeholder="Enter amount actually received"
                />
              </F>
              <p className="mt-1 text-xs text-muted-foreground">
                Remaining after this payment: {inr(Math.max(0, bulkTotalPending - Math.max(0, Number(bulkAmount || 0))))}
              </p>
            </div>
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
                  setBulkDate(todayIso());
                  setBulkAmount("");
                }}
              >
                Discard Draft
              </Button>
            )}
            <Button variant="ghost" onClick={() => {
              setBulkOpen(false);
              setBulkDraftRestored(false);
              setBulkAmount("");
              clearLocalDraft(PAYMENTS_BULK_DRAFT_KEY);
            }}>Cancel</Button>
            <Button onClick={() => recordBulkPayment.mutate()} disabled={recordBulkPayment.isPending}>
              <Save className="size-4 mr-1.5" />
              {recordBulkPayment.isPending ? "Saving…" : `Record ${inr(Math.max(0, Number(bulkAmount || 0)))} Payment`}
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
