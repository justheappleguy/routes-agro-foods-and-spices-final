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
import { PAYMENT_STATUS_OPTIONS, paymentStatusLabel, paymentStatusTone, previousBalanceParts, settleParts, type PaymentStatus } from "@/lib/payment-status";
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
  advance: number;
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
    });
  }, [bulkOpen, selected, bulkMethod, bulkRef, bulkNotes, bulkDate]);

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
    queryFn: async () => {
      const { data, error } = await (supabase.from("farmers") as any)
        .select("id,name,mobile,whatsapp,previous_balance,previous_balance_paid,previous_balance_date,previous_balance_note")
        .order("name");
      if (error) throw error;
      return (data ?? []) as Farmer[];
    },
  });

  type FarmBalanceRow = {
    id: string;
    farmer_id: string;
    name: string;
    opening_balance: number | null;
    opening_balance_paid: number | null;
    opening_balance_date: string | null;
    opening_balance_note: string | null;
  };

  const { data: farmBalances = [] } = useQuery({
    queryKey: ["farms", "opening-balances"],
    queryFn: async () => {
      const { data, error } = await (supabase.from("farms") as any)
        .select(
          "id,farmer_id,name,opening_balance,opening_balance_paid,opening_balance_date,opening_balance_note",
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

  // Opening-balance payments are kept in the payments ledger.
  // We use them to reconstruct the original opening amount when a farmer
  // has overpaid and previous_balance has become negative.
  const { data: openingPayments = [] } = useQuery({
    queryKey: ["payments", "opening-balance"],
    queryFn: async () => {
      /*
       * Fetch outgoing payments and identify Opening Balance entries
       * in JavaScript. This is deliberately more reliable than using
       * a PostgREST .or() expression for text containing spaces.
       */
      const { data, error } = await (supabase.from("payments") as any)
        .select("farmer_id,farm_id,amount,reference_no,notes,direction,payment_date")
        .eq("direction", "out")
        .limit(5000);

      if (error) throw error;

      return (data ?? []).filter((row: any) => {
        const reference =
          String(row?.reference_no ?? "").trim().toLowerCase();

        const notes =
          String(row?.notes ?? "").trim().toLowerCase();

        return (
          reference === "opening balance" ||
          notes.includes("opening balance")
        );
      }) as Array<{
        farmer_id: string | null;
        farm_id: string | null;
        amount: number | null;
        reference_no: string | null;
        notes: string | null;
        direction: string | null;
        payment_date: string | null;
      }>;
    },
  });

  const openingPaidByFarmer = useMemo(() => {
    const m = new Map<string, number>();

    for (const row of openingPayments) {
      if (!row.farmer_id || row.farm_id) continue;

      const amount = Math.max(
        0,
        Number(row.amount ?? 0),
      );

      if (!amount) continue;

      m.set(
        row.farmer_id,
        (m.get(row.farmer_id) ?? 0) + amount,
      );
    }

    return m;
  }, [openingPayments]);

  const openingPaidByFarm = useMemo(() => {
    const m = new Map<string, number>();

    for (const row of openingPayments) {
      if (!row.farm_id) continue;

      const amount = Math.max(
        0,
        Number(row.amount ?? 0),
      );

      if (!amount) continue;

      m.set(
        row.farm_id,
        (m.get(row.farm_id) ?? 0) + amount,
      );
    }

    return m;
  }, [openingPayments]);

  const { data: receivables = [], isLoading: recLoading } = useQuery({
    /*
     * IMPORTANT:
     * Previous Balance rows are built from the farmers query below.
     * Include farmers in the query key so the receivables query runs
     * again after the farmer list finishes loading.
     *
     * Without this, the first render can cache an empty previous-balance
     * list and the Receivables table shows ₹0 for an existing opening balance.
     */
    queryKey: ["receivables", openingPayments, farmers],
    queryFn: async () => {
      const [pur, sor, wh] = await Promise.all([
        supabase.from("purchases")
          .select("id,purchase_date,receipt_no,gross_amount,amount_paid,pending_amount,payment_status,farmer_id,farm_id,dry_qty_kg,raw_qty_kg,net_weight,farm_name_snapshot,farm:farms(name),farmer:farmers(name)")
          .order("purchase_date", { ascending: false }).limit(2000),
        supabase.from("sorting")
          .select("id,sort_date,receipt_no,amount,amount_paid,pending_amount,payment_status,customer_name,notes")
          .order("sort_date", { ascending: false }).limit(2000),
        supabase.from("warehousing")
          .select("id,entry_date,reference_no,farmer_name,total_amount,warehouse_charge,amount_received,pending_amount,payment_status")
          .order("entry_date", { ascending: false }).limit(2000),
      ]);
      if (pur.error) throw pur.error;
      if (sor.error) throw sor.error;
      if (wh.error) throw wh.error;
      const purchases: Receivable[] = (pur.data ?? []).map((r: any) => {
        const parts = settleParts(r.gross_amount, r.amount_paid);
        return {
          source: "collection" as const,
          id: r.id,
          date: r.purchase_date,
          party: r.farmer?.name ?? "—",
          farm: r.farm_name_snapshot ?? r.farm?.name ?? null,
          farm_id: r.farm_id ?? null,
          farmer_id: r.farmer_id ?? null,
          total: parts.total,
          paid: parts.paid,
          pending: parts.pending,
          advance: parts.advance,
          status: (r.payment_status ?? "pending") as PaymentStatus,
          reference: r.receipt_no ?? null,
          weight: Number(r.raw_qty_kg ?? r.net_weight ?? 0),
          raw_qty_kg: r.raw_qty_kg != null ? Number(r.raw_qty_kg) : null,
          dry_qty_kg: r.dry_qty_kg != null ? Number(r.dry_qty_kg) : null,
        };
      });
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
      const previousBalances: Receivable[] = [];

      /*
       * Farm owners get one Opening Balance receivable per farm.
       * Farmers without explicit farms use the existing farmer-level
       * previous_balance row.
       */
      for (const f of farmers ?? []) {
        const explicitFarms =
          farmsByFarmer.get(f.id) ?? [];

        if (explicitFarms.length > 0) {
          for (const farm of explicitFarms) {
            const rawBalance = Number(
              farm.opening_balance ?? 0,
            );

            const creditAvailable =
              rawBalance < 0
                ? Math.abs(rawBalance)
                : 0;

            const ledgerPaid =
              Math.max(
                0,
                Number(
                  openingPaidByFarm.get(
                    farm.id,
                  ) ?? 0,
                ),
              );

            const recordedPaid =
              Math.max(
                0,
                Number(
                  farm.opening_balance_paid ??
                    0,
                ),
              );

            const total =
              rawBalance < 0
                ? Math.max(
                    0,
                    ledgerPaid -
                      creditAvailable,
                  )
                : Math.max(
                    0,
                    rawBalance,
                  );

            const paid =
              rawBalance < 0
                ? ledgerPaid
                : Math.min(
                    recordedPaid,
                    total,
                  );

            const pending =
              rawBalance < 0
                ? -creditAvailable
                : Math.max(
                    0,
                    total - paid,
                  );

            if (
              total === 0 &&
              paid === 0 &&
              creditAvailable === 0
            ) {
              continue;
            }

            previousBalances.push({
              source:
                "previous_balance",
              id:
                `opening-farm-${farm.id}`,
              date:
                "1900-01-01",
              party:
                f.name,
              farm:
                farm.name,
              farm_id:
                farm.id,
              farmer_id:
                f.id,
              total,
              paid,
              pending,
              advance: 0,
              creditAvailable,
              status:
                (
                  pending <= 0
                    ? "paid"
                    : paid > 0
                      ? "partial"
                      : "pending"
                ) as PaymentStatus,
              reference:
                "Opening Balance",
              weight:
                0,
            });
          }
        } else {
          const rawBalance = Number(
            f.previous_balance ?? 0,
          );

          const isCredit =
            rawBalance < 0;

          const creditAvailable =
            isCredit
              ? Math.abs(rawBalance)
              : 0;

          const ledgerPaid =
            Math.max(
              0,
              Number(
                openingPaidByFarmer.get(
                  f.id,
                ) ?? 0,
              ),
            );

          const total =
            isCredit
              ? Math.max(
                  0,
                  ledgerPaid -
                    creditAvailable,
                )
              : Math.max(
                  0,
                  rawBalance,
                );

          const recordedPaid =
            Math.max(
              0,
              Number(
                f.previous_balance_paid ??
                  0,
              ),
            );

          const paid =
            isCredit
              ? ledgerPaid
              : Math.min(
                  recordedPaid,
                  total,
                );

          const pending =
            isCredit
              ? -creditAvailable
              : Math.max(
                  0,
                  total - paid,
                );

          if (
            total === 0 &&
            paid === 0 &&
            creditAvailable === 0
          ) {
            continue;
          }

          previousBalances.push({
            source:
              "previous_balance",
            id:
              `opening-${f.id}`,
            date:
              "1900-01-01",
            party:
              f.name,
            farm:
              null,
            farm_id:
              null,
            farmer_id:
              f.id,
            total,
            paid,
            pending,
            advance: 0,
            creditAvailable,
            status:
              (
                pending <= 0
                  ? "paid"
                  : paid > 0
                    ? "partial"
                    : "pending"
              ) as PaymentStatus,
            reference:
              "Opening Balance",
            weight:
              0,
          });
        }
      }

      const sortings: Receivable[] = (sor.data ?? []).map((r: any) => {
        const parts = settleParts(r.amount, r.amount_paid);
        return {
          source: /^\[GRADING\]/i.test(r.notes ?? "") ? "grading" as const : "sorting" as const,
          id: r.id,
          date: r.sort_date,
          party: r.customer_name,
          farmer_id: null,
          total: parts.total,
          paid: parts.paid,
          pending: parts.pending,
          advance: parts.advance,
          status: (r.payment_status ?? "pending") as PaymentStatus,
          reference: r.receipt_no ?? null,
          weight: 0,
        };
      });
      const warehouses: Receivable[] = (wh.data ?? []).map((r: any) => {
        const total = Number(r.total_amount ?? r.warehouse_charge ?? 0);
        const paid = Number(r.amount_received ?? 0);
        const parts = settleParts(total, paid);
        return {
          source: "warehouse" as const,
          id: r.id,
          date: r.entry_date,
          party: r.farmer_name,
          farmer_id: null,
          total: parts.total,
          paid: parts.paid,
          pending: parts.pending,
          advance: parts.advance,
          status: (r.payment_status ?? "pending") as PaymentStatus,
          reference: r.reference_no ?? null,
          weight: 0,
        };
      });
      // Automatic warehouse records. Stock still in storage accrues a live
      // daily charge, so it appears here from the approval date onward and the
      // amount grows every day until the lot is released.
      const lotRes = await db.from("warehouse_lots")
        .select("id,release_date,approval_date,last_collection_date,farmer_id,farmer_name,final_charge,rate_per_kg_per_day,storage_days_final,amount_received,pending_amount,payment_status,total_weight,status")
        .in("status", ["approved", "released"]);
      const godown: Receivable[] = (lotRes.data ?? []).map((r: any) => {
        const lot = r as WarehouseLot;
        const live = lot.status !== "released";
        const total = live
          ? Math.round(lotCharge(lot) * 100) / 100
          : Number(r.final_charge ?? 0);
        const paid = Number(r.amount_received ?? 0);
        const parts = settleParts(total, paid);
        const days = live ? lotStorageDays(lot) : Number(r.storage_days_final ?? 0);
        return {
          source: "godown" as const,
          id: r.id,
          date: (live ? r.approval_date : r.release_date) ?? r.last_collection_date,
          party: r.farmer_name,
          farmer_id: r.farmer_id ?? null,
          total: parts.total,
          paid: parts.paid,
          pending: parts.pending,
          advance: parts.advance,
          status: (parts.total > 0 && parts.paid >= parts.total ? "paid" : parts.paid > 0 ? "partial" : "pending") as PaymentStatus,
          reference: live
            ? `In storage · ${days} day${days === 1 ? "" : "s"} @ ₹${Number(r.rate_per_kg_per_day ?? 0.1).toFixed(2)}/kg/day`
            : `Released · ${days} day${days === 1 ? "" : "s"}`,
          weight: Number(r.total_weight ?? 0),
        };
      }).filter((r: Receivable) => r.total > 0);

      // Sack charges (₹40 per Routes sack used in Drying & Polishing).
      // Sacks the farmer returns are deducted before billing.
      const [sackUse, sackRet, sackPay] = await Promise.all([
        db.from("purchases")
          .select("farmer_id,purchase_date,drying_date,total_sacks_used,dry_sacks_count,farm_name_snapshot,farmer:farmers(name)")
          .limit(2000),
        db.from("sack_returns").select("farmer_id,return_date,sacks_returned").limit(2000),
        db.from("sack_payments").select("farmer_id,payment_date,sacks_paid,amount").limit(2000),
      ]);
      const sackMap = new Map<string, {
        name: string; farm: string | null; used: number; returned: number; paid: number; date: string;
      }>();
      const ensureSack = (id: string, name: string) => {
        let row = sackMap.get(id);
        if (!row) { row = { name, farm: null, used: 0, returned: 0, paid: 0, date: "" }; sackMap.set(id, row); }
        return row;
      };
      for (const r of (sackUse.data ?? []) as any[]) {
        if (!r.farmer_id) continue;
        const used = Number(r.total_sacks_used ?? r.dry_sacks_count ?? 0);
        if (used <= 0) continue;
        const row = ensureSack(r.farmer_id, r.farmer?.name ?? "—");
        row.used += used;
        row.farm = row.farm ?? r.farm_name_snapshot ?? null;
        const d = r.drying_date ?? r.purchase_date ?? "";
        if (d > row.date) row.date = d;
      }
      for (const r of (sackRet.data ?? []) as any[]) {
        if (!r.farmer_id) continue;
        ensureSack(r.farmer_id, "—").returned += Number(r.sacks_returned ?? 0);
      }
      for (const r of (sackPay.data ?? []) as any[]) {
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
          const parts = settleParts(total, paid);
          sacks.push({
            source: "sack" as const,
            id: farmer_id,
            date,
            party: s.name,
            farm: s.farm,
            farmer_id,
            total: parts.total,
            paid: parts.paid,
            pending: parts.pending,
            advance: parts.advance,
            status: (parts.pending <= 0 ? "paid" : parts.paid > 0 ? "partial" : "pending") as PaymentStatus,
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
            advance: 0,
            status: "pending" as PaymentStatus,
            reference: `Sack return credit — ₹${credit.toFixed(2)} deducted from total due`,
            weight: 0,
          });
        }
      }


      return [...previousBalances, ...purchases, ...sortings, ...warehouses, ...godown, ...sacks];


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
      selected: string[];
      bulkMethod: string;
      bulkRef: string;
      bulkNotes: string;
      bulkDate: string;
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
      setBulkDate(bulkDraft.bulkDate ?? "");
      setBulkOpen(true);
      setBulkDraftRestored(true);
    }
    // Restore only once after initial receivables load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recLoading]);

  const { data: ledgerRows = [], isLoading: ledgerLoading } = useQuery({
    queryKey: ["payments", "ledger"],
    queryFn: async () => {
      const { data, error } = await supabase.from("payments")
        .select("*, farmer:farmers(name), farm:farms(name)")
        .order("payment_date", { ascending: false }).order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as PaymentRow[];
    },
  });

  // Lightweight aggregate feed for month / farmer maths (no joins, no extra columns).
  const { data: paymentFacts = [] } = useQuery({
    queryKey: ["payments", "facts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("payments")
        .select("id,payment_date,amount,direction,farmer_id,party_name")
        .order("payment_date", { ascending: false }).limit(5000);
      if (error) throw error;
      return (data ?? []) as unknown as {
        id: string; payment_date: string; amount: number;
        direction: "in" | "out"; farmer_id: string | null; party_name: string | null;
      }[];
    },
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

  /*
   * Ledger payments that are NOT already represented by a receivable.
   *
   * Record Payment writes to both:
   *   1. the source receivable (amount_paid / pending_amount)
   *   2. the payments ledger
   *
   * Therefore we must not add every ledger row again or totals would
   * double-count payments.
   *
   * Manual / unlinked ledger entries, however, are not represented in
   * receivables and must reduce the outstanding payable.
   */
  const ledgerOnlyPaid = useMemo(() => {
    const reflectedKeys = new Set<string>();

    for (const r of scopedReceivables) {
      const reference =
        String(r.reference ?? "")
          .trim()
          .toLowerCase();

      if (!reference) continue;

      reflectedKeys.add(
        [
          r.farmer_id ?? "",
          r.farm_id ?? "",
          reference,
        ].join("|"),
      );
    }

    let total = 0;

    for (const row of ledgerRows) {
      if (row.direction !== "out") continue;

      const amount = Math.max(
        0,
        Number(row.amount ?? 0),
      );

      if (!amount) continue;

      const reference =
        String(row.reference_no ?? "")
          .trim()
          .toLowerCase();

      if (reference) {
        const key = [
          row.farmer_id ?? "",
          row.farm_id ?? "",
          reference,
        ].join("|");

        /*
         * Same farmer/farm + same reference means this ledger
         * payment is already represented inside a receivable.
         */
        if (reflectedKeys.has(key)) {
          continue;
        }
      }

      /*
       * No matching receivable:
       * this is a genuine standalone ledger payment and must
       * reduce the overall amount still payable.
       */
      total += amount;
    }

    return total;
  }, [ledgerRows, scopedReceivables]);

  const totals = useMemo(() => {
    const receivableTotal = filtered.reduce(
      (s, r) => s + r.total,
      0,
    );

    const receivablePaid = filtered.reduce(
      (s, r) => s + r.paid,
      0,
    );

    const receivablePending = filtered.reduce(
      (s, r) => s + r.pending,
      0,
    );

    const receivableAdvance = filtered.reduce(
      (s, r) => s + r.advance,
      0,
    );

    /*
     * Manual ledger entries are global financial payments.
     * For the normal unfiltered view, add them to Paid and reduce
     * Pending. For filtered/search views, keep the table totals
     * strictly tied to the visible receivables.
     */
    const useLedgerAdjustment =
      sourceFilter === "all" &&
      statusFilter === "all" &&
      !q.trim();

    const extraPaid =
      useLedgerAdjustment
        ? ledgerOnlyPaid
        : 0;

    return {
      total: receivableTotal,
      paid: receivablePaid + extraPaid,
      pending:
        receivablePending -
        extraPaid,
      advance: receivableAdvance,
    };
  }, [
    filtered,
    sourceFilter,
    statusFilter,
    q,
    ledgerOnlyPaid,
  ]);

  // Per-module breakdown (Collection, Sack, Sorting, Grading, Warehouse…)
  // built from the same farmer/date-scoped receivables shown in the table.
  const bySource = useMemo(() => {
    const map = new Map<string, { source: string; total: number; paid: number; pending: number; advance: number; count: number }>();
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
        advance: 0,
        count: 0,
      };
      cur.total += r.total; cur.paid += r.paid; cur.pending += r.pending; cur.advance += r.advance; cur.count += 1;
      map.set(r.source, cur);
    }
    /*
     * Standalone ledger payments have no receivable/module row.
     * Keep them visible financially by placing them under the
     * existing Previous Balance bucket. This prevents the
     * breakdown's Paid and Pending totals from disagreeing with
     * the top-level KPI.
     */
    const useLedgerAdjustment =
      !period;

    if (useLedgerAdjustment && ledgerOnlyPaid > 0) {
      const previous =
        map.get("previous_balance") ?? {
          source: "previous_balance",
          total: 0,
          paid: 0,
          pending: 0,
          advance: 0,
          count: 0,
        };

      previous.paid += ledgerOnlyPaid;
      previous.pending -= ledgerOnlyPaid;

      map.set(
        "previous_balance",
        previous,
      );
    }

    return [...map.values()].sort(
      (a, b) => b.total - a.total,
    );
  }, [
    scopedReceivables,
    period,
    ledgerOnlyPaid,
  ]);



  // Overall financial dashboard.
  //
  // Receivables already contain payments made against those records.
  // Add only standalone ledger payments that are not represented by
  // a receivable, then derive pending from payable - paid.
  const overall = useMemo(() => {
    const payable =
      scopedReceivables.reduce(
        (s, r) => s + r.total,
        0,
      );

    const receivablePaid =
      scopedReceivables.reduce(
        (s, r) => s + r.paid,
        0,
      );

    const receivableAdvance =
      scopedReceivables.reduce(
        (s, r) => s + r.advance,
        0,
      );

    const paid =
      receivablePaid +
      ledgerOnlyPaid;

    return {
      payable,
      paid,
      pending: payable - paid,
      advance: receivableAdvance,
    };
  }, [
    scopedReceivables,
    ledgerOnlyPaid,
  ]);

  const farmerSummary = useMemo(() => {
    if (farmerFilter === "all" || !selectedFarmer) return null;
    const out = scopedPayments.filter((p) => p.direction === "out");
    const dates = out.map((p) => p.payment_date).sort();
    const pb = previousBalanceParts(
      selectedFarmer.previous_balance,
      selectedFarmer.previous_balance_paid,
    );

    const selectedFarms =
      farmsByFarmer.get(
        selectedFarmer.id,
      ) ?? [];

    let previousTotal = 0;
    let previousPaid = 0;
    let previousPending = 0;
    let creditAvailable = 0;

    if (selectedFarms.length > 0) {
      for (const farm of selectedFarms) {
        const balance = Number(
          farm.opening_balance ?? 0,
        );

        const credit =
          balance < 0
            ? Math.abs(balance)
            : 0;

        const recordedPaid =
          Math.max(
            0,
            Number(
              farm.opening_balance_paid ??
                0,
            ),
          );

        const ledgerPaid =
          Math.max(
            0,
            Number(
              openingPaidByFarm.get(
                farm.id,
              ) ?? 0,
            ),
          );

        const total =
          balance < 0
            ? Math.max(
                0,
                ledgerPaid - credit,
              )
            : Math.max(
                0,
                balance,
              );

        previousTotal += total;
        previousPaid +=
          balance < 0
            ? ledgerPaid
            : Math.min(
                recordedPaid,
                total,
              );

        previousPending +=
          balance < 0
            ? -credit
            : Math.max(
                0,
                total -
                  Math.min(
                    recordedPaid,
                    total,
                  ),
              );

        creditAvailable += credit;
      }
    } else {
      creditAvailable =
        pb.creditAvailable;

      const openingLedgerPaid =
        Math.max(
          0,
          Number(
            openingPaidByFarmer.get(
              selectedFarmer.id,
            ) ?? 0,
          ),
        );

      previousTotal =
        pb.isCredit
          ? Math.max(
              0,
              openingLedgerPaid -
                creditAvailable,
            )
          : Math.max(
              0,
              Number(
                selectedFarmer.previous_balance ??
                  0,
              ),
            );

      previousPaid =
        pb.isCredit
          ? openingLedgerPaid
          : pb.paid;

      previousPending =
        pb.isCredit
          ? -creditAvailable
          : pb.due;
    }

    const moduleAdvance = scopedReceivables
      .filter((r) => r.source !== "previous_balance")
      .reduce((s, r) => s + r.advance, 0);

    return {
      name: selectedFarmer.name,
      purchases: scopedReceivables
        .filter((r) => r.source !== "previous_balance")
        .reduce((s, r) => s + r.total, 0),
      previousBalance: previousTotal,
      previousBalancePaid: previousPaid,
      previousBalancePending: previousPending,
      payable: scopedReceivables.reduce((s, r) => s + r.total, 0),
      paid: scopedReceivables.reduce((s, r) => s + r.paid, 0),
      pending: scopedReceivables.reduce((s, r) => s + r.pending, 0),
      paymentsCount: out.length,
      lastPaymentDate: dates.length ? dates[dates.length - 1] : null,
      weight: scopedReceivables.reduce((s, r) => s + (r.weight ?? 0), 0),
      advanceAvailable: pb.creditAvailable + moduleAdvance,
    };
  }, [
    farmerFilter,
    selectedFarmer,
    scopedReceivables,
    scopedPayments,
    openingPaidByFarmer,
    openingPaidByFarm,
    farmsByFarmer,
  ]);

  // Advances are scoped to the same farm when a farm is present.
  const advanceByFarmer = useMemo(() => {
    const m = new Map<string, number>();

    for (const f of farmers) {
      const explicitFarms =
        farmsByFarmer.get(f.id) ?? [];

      if (explicitFarms.length > 0) continue;

      const pb = previousBalanceParts(
        f.previous_balance,
        f.previous_balance_paid,
      );

      let total = pb.creditAvailable;

      // Add module-level overpayments (paid > total) as farmer-wide advance.
      for (const r of scopedReceivables) {
        if (r.source === "previous_balance") continue;
        if (r.farmer_id !== f.id) continue;
        if (r.advance > 0) total += r.advance;
      }

      if (total > 0) {
        m.set(f.id, total);
      }
    }

    return m;
  }, [farmers, farmsByFarmer, scopedReceivables]);

  const advanceByFarm = useMemo(() => {
    const m = new Map<string, number>();

    for (const farm of farmBalances) {
      const balance =
        Number(
          farm.opening_balance ?? 0,
        );

      if (balance < 0) {
        m.set(
          farm.id,
          Math.abs(balance),
        );
      }
    }

    return m;
  }, [farmBalances]);

  const payAdvanceAvailable = payTarget?.farm_id
    ? (advanceByFarm.get(payTarget.farm_id) ?? 0)
    : payTarget?.farmer_id
      ? (advanceByFarmer.get(payTarget.farmer_id) ?? 0)
      : 0;
  const payAdvanceApplied = payTarget
    ? Math.min(payAdvanceAvailable, payTarget.pending)
    : 0;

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


  const openPay = (r: Receivable) => {
    const availableAdvance = r.farm_id
      ? (advanceByFarm.get(r.farm_id) ?? 0)
      : r.farmer_id
        ? (advanceByFarmer.get(r.farmer_id) ?? 0)
        : 0;

    const advanceToApply = Math.min(
      availableAdvance,
      Math.max(0, r.pending),
    );

    const cashDue = Math.max(
      0,
      r.pending - advanceToApply,
    );

    const draft = readLocalDraft<{
      targetKey: string;
      payAmount: string;
      payMethod: string;
      payRef: string;
      payNotes: string;
      payDate: string;
    }>(PAYMENTS_PAY_DRAFT_KEY);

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
      if (!Number.isFinite(enteredAmount) || enteredAmount <= 0) {
        throw new Error("Enter a valid amount");
      }

      if (!payDate) {
        throw new Error("Select the payment date");
      }

      /*
       * Existing farmer credit is stored in farmers.previous_balance as
       * a negative number.
       *
       * Example:
       * previous_balance = -300
       * available credit = ₹300
       */
      const advanceAvailable = payTarget.farm_id
        ? (advanceByFarm.get(payTarget.farm_id) ?? 0)
        : payTarget.farmer_id
          ? (advanceByFarmer.get(payTarget.farmer_id) ?? 0)
          : 0;

      /*
       * Use existing credit against this bill first.
       */
      const advanceUsed =
        payTarget.source === "previous_balance"
          ? 0
          : Math.min(
              advanceAvailable,
              Math.max(0, payTarget.pending),
            );

      /*
       * Amount of the new payment used to settle the current bill.
       * IMPORTANT: do NOT cap the user's entered amount here. Any excess
       * becomes a new farmer credit below.
       */
      const cashAppliedToBill = Math.min(
        enteredAmount,
        Math.max(0, payTarget.pending - advanceUsed),
      );

      /*
       * Any amount above the remaining bill becomes farmer credit.
       *
       * Example:
       * bill pending = 1200
       * entered = 1500
       * cashAppliedToBill = 1200
       * overpayment = 300
       */
      const overpayment = Math.max(
        0,
        enteredAmount - cashAppliedToBill,
      );

      const totalAppliedToBill =
        advanceUsed + cashAppliedToBill;

      const newPaid = Math.min(
        payTarget.total,
        payTarget.paid + totalAppliedToBill,
      );

      const newPending = Math.max(
        0,
        payTarget.total - newPaid,
      );

      const newStatus: PaymentStatus =
        newPending <= 0
          ? "paid"
          : newPaid > 0
            ? "partial"
            : "pending";

      /*
       * -------------------------------------------------------
       * 1. CONSUME EXISTING NEGATIVE previous_balance CREDIT
       * -------------------------------------------------------
       */
      if (advanceUsed > 0 && payTarget.farmer_id) {
        const { data: farmerRow, error: farmerError } =
          await (supabase.from("farmers") as any)
            .select("previous_balance,previous_balance_paid")
            .eq("id", payTarget.farmer_id)
            .single();

        if (farmerError) throw farmerError;

        const currentPreviousBalance = Number(
          farmerRow?.previous_balance ?? 0,
        );
        const currentPaid = Math.max(
          0,
          Number(farmerRow?.previous_balance_paid ?? 0),
        );

        /*
         * The recorded previous balance itself is NEVER rewritten.
         * Only the settled column moves:
         *   negative balance (manual advance) -> using credit increases it
         *   positive balance overpaid         -> using credit decreases it
         */
        const nextPaid =
          currentPreviousBalance < 0
            ? currentPaid + advanceUsed
            : Math.max(0, currentPaid - advanceUsed);

        const { error: updateCreditError } =
          await (supabase.from("farmers") as any)
            .update({
              previous_balance_paid:
                Math.round(nextPaid * 100) / 100,
            })
            .eq("id", payTarget.farmer_id);

        if (updateCreditError) {
          throw updateCreditError;
        }
      }

      /*
       * -------------------------------------------------------
       * 2. PAYMENT AGAINST THE EXISTING PREVIOUS BALANCE
       * -------------------------------------------------------
       *
       * This is also allowed to create a negative balance.
       *
       * Example:
       * previous_balance = 1200
       * payment = 1500
       * new previous_balance = -300
       */
      if (payTarget.source === "previous_balance") {
        if (payTarget.farm_id) {
          const { data: farmRow, error: farmError } =
            await (supabase.from("farms") as any)
              .select(
                "opening_balance,opening_balance_paid,opening_balance_note",
              )
              .eq(
                "id",
                payTarget.farm_id,
              )
              .single();

          if (farmError) throw farmError;

          const openingBalance =
            Number(
              farmRow?.opening_balance ?? 0,
            );

          const openingPaid =
            Math.max(
              0,
              Number(
                farmRow?.opening_balance_paid ??
                  0,
              ),
            );

          const openingDue =
            openingBalance > 0
              ? Math.max(
                  0,
                  openingBalance -
                    openingPaid,
                )
              : 0;

          const paymentApplied =
            Math.min(
              enteredAmount,
              openingDue,
            );

          const openingOverpayment =
            Math.max(
              0,
              enteredAmount -
                paymentApplied,
            );

          const newOpeningBalance =
            openingOverpayment > 0
              ? -Math.round(
                  openingOverpayment *
                    100,
                ) / 100
              : openingBalance;

          const newOpeningPaid =
            openingOverpayment > 0
              ? 0
              : openingPaid +
                paymentApplied;

          const { error: updateFarmError } =
            await (supabase.from("farms") as any)
              .update({
                opening_balance:
                  newOpeningBalance,
                opening_balance_paid:
                  newOpeningPaid,
                opening_balance_date:
                  payDate,
                opening_balance_note:
                  openingOverpayment > 0
                    ? `Farm credit from overpayment of ₹${enteredAmount.toFixed(2)} against Opening Balance`
                    : farmRow?.opening_balance_note ??
                      null,
              })
              .eq(
                "id",
                payTarget.farm_id,
              );

          if (updateFarmError) {
            throw updateFarmError;
          }
        } else {
          if (!payTarget.farmer_id) {
            throw new Error(
              "Previous balance is not linked to a farmer",
            );
          }

          const { data: farmerRow, error: farmerError } =
            await (supabase.from("farmers") as any)
              .select(
                "previous_balance,previous_balance_paid",
              )
              .eq(
                "id",
                payTarget.farmer_id,
              )
              .single();

          if (farmerError) throw farmerError;

          const previousBalance =
            Number(
              farmerRow?.previous_balance ?? 0,
            );

          const previousPaid =
            Math.max(
              0,
              Number(
                farmerRow?.previous_balance_paid ??
                  0,
              ),
            );

          const openingDue =
            previousBalance > 0
              ? Math.max(
                  0,
                  previousBalance -
                    previousPaid,
                )
              : 0;

          const paymentApplied =
            Math.min(
              enteredAmount,
              openingDue,
            );

          const openingOverpayment =
            Math.max(
              0,
              enteredAmount -
                paymentApplied,
            );

          // Keep the recorded previous balance untouched. The full amount
          // received is recorded as settled; anything above the balance
          // stays as available advance.
          void openingOverpayment;
          const newPreviousBalancePaid =
            previousBalance < 0
              ? previousPaid
              : previousPaid + enteredAmount;

          const { error: updateFarmerError } =
            await (supabase.from("farmers") as any)
              .update({
                previous_balance_paid:
                  Math.round(newPreviousBalancePaid * 100) / 100,
                previous_balance_date:
                  payDate,
              })
              .eq(
                "id",
                payTarget.farmer_id,
              );

          if (updateFarmerError) {
            throw updateFarmerError;
          }
        }
      }

      /*
       * -------------------------------------------------------
       * 3. SACK PAYMENT
       * -------------------------------------------------------
       */
      else if (payTarget.source === "sack") {
        if (cashAppliedToBill > 0) {
          const insSack = await db
            .from("sack_payments")
            .insert({
              farmer_id:
                payTarget.farmer_id,
              payment_date:
                payDate,
              sacks_paid:
                Math.round(
                  cashAppliedToBill /
                    SACK_RATE,
                ),
              rate_per_sack:
                SACK_RATE,
              amount:
                cashAppliedToBill,
              method:
                payMethod || null,
              notes:
                payNotes ||
                "Sack charges payment",
            } as any);

          if (insSack.error) {
            throw insSack.error;
          }
        }
      }

      /*
       * -------------------------------------------------------
       * 4. NORMAL RECEIVABLE
       * -------------------------------------------------------
       */
      else {
        const table =
          payTarget.source === "godown"
            ? "warehouse_lots"
            : payTarget.source === "warehouse"
              ? "warehousing"
              : payTarget.source === "sorting" ||
                  payTarget.source === "grading"
                ? "sorting"
                : "purchases";

        const paidField =
          payTarget.source === "warehouse" ||
          payTarget.source === "godown"
            ? "amount_received"
            : "amount_paid";

        const upd = await db
          .from(table)
          .update({
            [paidField]: newPaid,
            pending_amount: newPending,
            payment_status: newStatus,
          } as any)
          .eq("id", payTarget.id);

        if (upd.error) {
          throw upd.error;
        }
      }

      /*
       * -------------------------------------------------------
       * 5. SAVE OVERPAYMENT AS NEGATIVE previous_balance
       * -------------------------------------------------------
       *
       * Only normal receivables reach this block. If the farmer
       * overpays a ₹1200 bill with ₹1500, ₹300 becomes credit.
       *
       * Existing credit is carried forward as well:
       *   old credit -₹200 + new overpayment ₹300 = -₹500
       */
      if (
        overpayment > 0 &&
        (payTarget.farm_id ||
          payTarget.farmer_id) &&
        payTarget.source !== "previous_balance"
      ) {
        if (payTarget.farm_id) {
          const {
            data: farmRow,
            error: farmError,
          } = await (supabase.from("farms") as any)
            .select("opening_balance")
            .eq(
              "id",
              payTarget.farm_id,
            )
            .single();

          if (farmError) {
            throw farmError;
          }

          const currentBalance =
            Number(
              farmRow?.opening_balance ?? 0,
            );

          const currentCredit =
            currentBalance < 0
              ? Math.abs(currentBalance)
              : 0;

          const totalCredit =
            currentCredit +
            overpayment;

          const { error: creditError } =
            await (supabase.from("farms") as any)
              .update({
                opening_balance:
                  -Math.round(
                    totalCredit * 100,
                  ) / 100,
                opening_balance_paid:
                  0,
                opening_balance_date:
                  payDate,
                opening_balance_note:
                  `Farm credit from overpayment of ₹${enteredAmount.toFixed(2)} against ${SOURCE_LABEL[payTarget.source] ?? payTarget.source}`,
              })
              .eq(
                "id",
                payTarget.farm_id,
              );

          if (creditError) {
            throw creditError;
          }
        } else {
          const {
            data: farmerRow,
            error: farmerError,
          } = await (supabase.from("farmers") as any)
            .select("previous_balance")
            .eq(
              "id",
              payTarget.farmer_id!,
            )
            .single();

          if (farmerError) {
            throw farmerError;
          }

          const currentBalance =
            Number(
              farmerRow?.previous_balance ?? 0,
            );

          const currentCredit =
            currentBalance < 0
              ? Math.abs(currentBalance)
              : 0;

          const totalCredit =
            currentCredit +
            overpayment;

          const { error: creditError } =
            await (supabase.from("farmers") as any)
              .update({
                previous_balance:
                  -Math.round(
                    totalCredit * 100,
                  ) / 100,
                previous_balance_paid:
                  0,
                previous_balance_date:
                  payDate,
                previous_balance_note:
                  `Farmer credit from overpayment of ₹${enteredAmount.toFixed(2)} against ${SOURCE_LABEL[payTarget.source] ?? payTarget.source}`,
              })
              .eq(
                "id",
                payTarget.farmer_id!,
              );

          if (creditError) {
            throw creditError;
          }
        }
      }

      /*
       * -------------------------------------------------------
       * 6. PAYMENT LEDGER
       * -------------------------------------------------------
       *
       * Store the FULL amount actually received from the farmer.
       * This is important for audit/history.
       */
      const kind =
        payTarget.source === "sorting" ||
        payTarget.source === "grading"
          ? "sorting"
          : "collection";

      const paymentNotes =
        payNotes ||
        `Payment against ${
          SOURCE_LABEL[payTarget.source] ??
          payTarget.source
        } #${
          payTarget.reference ??
          payTarget.id.slice(0, 8)
        }`;

      const extraNotes = [
        advanceUsed > 0
          ? `₹${advanceUsed.toFixed(2)} adjusted from existing advance`
          : null,
        overpayment > 0
          ? `₹${overpayment.toFixed(2)} saved as farmer credit`
          : null,
      ]
        .filter(Boolean)
        .join(" · ");

      const ins = await supabase
        .from("payments")
        .insert({
          payment_date:
            payDate,
          kind,
          direction:
            "out",
          farmer_id:
            payTarget.farmer_id,
          party_name:
            payTarget.farmer_id
              ? null
              : payTarget.party,
          amount:
            enteredAmount,
          method:
            payMethod || null,
          reference_no:
            payRef ||
            payTarget.reference ||
            null,
          notes:
            extraNotes
              ? `${paymentNotes} (${extraNotes})`
              : paymentNotes,
          created_by:
            user?.id ?? null,
        });

      if (ins.error) {
        throw ins.error;
      }
    },

    onSuccess: () => {
      play(
        "payment",
        "Payment recorded",
      );

      toast.success(
        "Payment recorded",
      );

      qc.invalidateQueries({
        queryKey: ["receivables"],
      });

      qc.invalidateQueries({
        queryKey: ["farmers"],
      });

      qc.invalidateQueries({
        queryKey: ["farms"],
      });

      qc.invalidateQueries({
        queryKey: ["payments"],
      });

      qc.invalidateQueries({
        queryKey: ["purchases"],
      });

      qc.invalidateQueries({
        queryKey: ["sorting"],
      });

      qc.invalidateQueries({
        queryKey: ["sacks"],
      });

      qc.invalidateQueries({
        queryKey: ["dashboard"],
      });

      setPayOpen(false);
      setPayTarget(null);
      setPayDraftRestored(false);

      clearLocalDraft(
        PAYMENTS_PAY_DRAFT_KEY,
      );
    },

    onError: (e: any) =>
      toast.error(
        e?.message ??
          "Could not record payment",
      ),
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
      for (const r of bulkSelected) {
        const capped = r.pending;
        const newPaid = r.paid + capped;
        if (r.source === "previous_balance") {
          if (!r.farmer_id) throw new Error("Previous balance is not linked to a farmer");

          const { data: farmerRow, error: farmerError } = await (supabase.from("farmers") as any)
            .select("previous_balance,previous_balance_paid")
            .eq("id", r.farmer_id)
            .single();

          if (farmerError) throw farmerError;

          const previousTotal = Math.max(0, Number(farmerRow?.previous_balance ?? 0));
          const previousPaid = Math.max(0, Number(farmerRow?.previous_balance_paid ?? 0));
          const openingPending = Math.max(0, previousTotal - previousPaid);
          const openingPayment = Math.min(capped, openingPending);

          const { error: updateFarmerError } = await (supabase.from("farmers") as any)
            .update({
              previous_balance_paid: previousPaid + openingPayment,
            })
            .eq("id", r.farmer_id);

          if (updateFarmerError) throw updateFarmerError;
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
        const ins = await supabase.from("payments").insert({
          payment_date: bulkDate,
          kind, direction: "out",
          farmer_id: r.farmer_id,
          party_name: r.farmer_id ? null : r.party,
          amount: capped,
          method: bulkMethod || null,
          reference_no: bulkRef || r.reference || null,
          notes: bulkNotes || `Bulk payment against ${SOURCE_LABEL[r.source] ?? r.source} #${r.reference ?? r.id.slice(0, 8)}`,
          created_by: user?.id ?? null,
        });
        if (ins.error) throw ins.error;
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
    const ledHeader = ["Section","Date","Kind","Direction","Party","Method","Reference","Amount","Notes"];
    const ledLines = ledgerRows.map((r) => [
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
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <KPI label={farmerSummary ? `${farmerSummary.name} — Receivable` : "Overall Receivable"}
          value={inr(overall.payable)} icon={IndianRupee} tone="text-brand" />
        <KPI label="Total Paid" value={inr(overall.paid)} icon={ArrowDownCircle} tone="text-emerald-600 dark:text-emerald-400" />
        <KPI label="Total Pending" value={inr(overall.pending)} icon={ArrowUpCircle} tone="text-rose-600 dark:text-rose-400" />
        <KPI label="Advance (Extra Paid)" value={inr(overall.advance)} icon={Wallet} tone="text-emerald-600 dark:text-emerald-400" />
      </div>

      {/* Module-wise breakdown */}
      <Card>
        <CardHeader><CardTitle className="text-base">Breakdown by Module</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-auto max-h-[70vh]">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left sticky top-0 z-30 backdrop-blur-md">
              <tr>
                <H>Module</H><H right>Records</H><H right>Total</H><H right>Paid</H><H right>Pending</H><H right>Advance</H>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {bySource.length === 0 && (
                <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">No receivables yet.</td></tr>
              )}
              {bySource.map((s) => (
                <tr key={s.source} className="hover:bg-muted/30">
                  <td className="px-3 py-3 font-medium">{SOURCE_LABEL[s.source] ?? s.source}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{s.count}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold">{inr(s.total)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(s.paid)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-rose-600 dark:text-rose-400">{inr(s.pending)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(s.advance)}</td>
                </tr>
              ))}
              {bySource.length > 0 && (
                <tr className="bg-muted/30 font-semibold">
                  <td className="px-3 py-3">Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{bySource.reduce((a, s) => a + s.count, 0)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{inr(bySource.reduce((a, s) => a + s.total, 0))}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(bySource.reduce((a, s) => a + s.paid, 0))}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-rose-600 dark:text-rose-400">{inr(bySource.reduce((a, s) => a + s.pending, 0))}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(bySource.reduce((a, s) => a + s.advance, 0))}</td>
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
            <Stat label="Previous Balance Pending" value={inr(farmerSummary.previousBalancePending)} tone="text-orange-600 dark:text-orange-400" />
            {farmerSummary.advanceAvailable > 0 && (
              <Stat label="Advance (Extra Paid)" value={inr(farmerSummary.advanceAvailable)} tone="text-emerald-600 dark:text-emerald-400" />
            )}
            <Stat label="Total Paid" value={inr(farmerSummary.paid)} tone="text-emerald-600 dark:text-emerald-400" />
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
              <SelectContent position="popper" className="max-h-[50vh]">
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
              <SelectContent position="popper" className="max-h-[50vh]">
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
              <SelectContent position="popper" className="max-h-[50vh]">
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
              <SelectContent position="popper" className="max-h-[50vh]">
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
        <CardContent className="p-0 overflow-auto max-h-[70vh]">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left sticky top-0 z-30 backdrop-blur-md">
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
                      disabled={r.pending <= 0 && r.advance <= 0 && !(r.source === "previous_balance" && r.pending < 0)}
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

                  <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{inr(r.paid)}</td>
                  <td className={cn(
                    "px-3 py-3 text-right tabular-nums",
                    r.advance > 0 || r.pending < 0
                      ? "font-semibold text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400",
                  )}>
                    {r.advance > 0
                      ? `-${inr(r.advance)} adv.`
                      : r.pending < 0
                        ? `-${inr(Math.abs(r.pending))} adv.`
                        : inr(r.pending)}
                  </td>
                  <td className="px-3 py-3">
                    {r.advance > 0 || (r.source === "previous_balance" && r.pending <= 0) ? (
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
                      disabled={r.pending <= 0 && r.advance <= 0 && !(r.source === "previous_balance" && r.pending < 0)}
                      onClick={() => openPay(r)}
                    >
                      Pay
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
        <CardContent className="p-0 overflow-auto max-h-[70vh]">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left sticky top-0 z-30 backdrop-blur-md">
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
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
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
                min="0.01"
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
                <SelectContent position="popper" className="max-h-[50vh]">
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
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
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
                <SelectContent position="popper" className="max-h-[50vh]">
                  <SelectItem value="collection">Collection</SelectItem>
                  <SelectItem value="sorting">Sorting</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </F>
            <F label="Direction">
              <Select value={ledgerForm.direction} onValueChange={(v) => setLF("direction", v as any)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent position="popper" className="max-h-[50vh]">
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
                <SelectContent position="popper" className="max-h-[50vh]">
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
                <SelectContent position="popper" className="max-h-[50vh]">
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
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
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
                <SelectContent position="popper" className="max-h-[50vh]">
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
