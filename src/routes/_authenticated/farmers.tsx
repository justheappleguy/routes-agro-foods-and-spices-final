import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Plus, Pencil, Trash2, Search, Eye, Download } from "lucide-react";
import { inr, kg, fmtDate, todayIso } from "@/lib/format";
import { previousBalanceParts } from "@/lib/payment-status";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-context";
import { SACK_RATE } from "@/lib/sack-export";
import { lotCharge, type WarehouseLot } from "@/lib/godown";
import * as XLSX from "xlsx";

export const Route = createFileRoute("/_authenticated/farmers")({
  validateSearch: (search: Record<string, unknown>) => ({
    new: search.new === true || search.new === "true" ? true : undefined,
    from:
      search.from === "collection"
        ? "collection"
        : search.from === "sorting"
          ? "sorting"
          : undefined,
  }),
  component: FarmersPage,
});

type Farmer = {
  id: string;
  name: string;
  mobile: string;
  whatsapp: string | null;
  panchayat: string | null;
  district: string | null;
  farm_location: string | null;
  address: string | null;
  bank_name: string | null;
  account_number: string | null;
  ifsc_code: string | null;
  notes: string | null;
  default_rate_per_kg: number | null;
  collection_charge: number | null;
  previous_balance: number | null;
  previous_balance_paid: number | null;
  previous_balance_date: string | null;
  previous_balance_note: string | null;
  previous_balance_original?: number | null;
};

type FarmRow = {
  id?: string;
  name: string;
  location: string | null;
  transportation_fee: number | null;
  opening_balance: number | string | null;
  opening_balance_original?: number | null;
  opening_balance_paid: number | null;
  opening_balance_date: string | null;
  opening_balance_note: string | null;
};

type FarmerDraft = Partial<Farmer> & { _farms?: FarmRow[]; _farmsLoaded?: boolean };

/** Farmers with no explicit farms are treated as a single default farm. */
export const DEFAULT_TRANSPORT_FEE = 1;

const FARMER_DRAFT_KEY = "routes-farmer-form-draft-v1";
const SORTING_DRAFT_KEY = "routes-sorting-form-draft-v1";

/*
 * Controlled number inputs need to temporarily hold values such as
 * "-" while the user is typing a negative amount.
 */
const parseSignedAmount = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;

  const raw = String(value).trim();

  if (raw === "" || raw === "-") return 0;

  const parsed = Number(raw);

  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Fetch every row in stable, 1,000-row pages so Supabase's configured
 * maximum response size cannot silently omit older farmers' transactions.
 */
async function fetchAllChunked<T = any>(
  buildQuery: (from: number, to: number) => any,
): Promise<T[]> {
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

const empty: FarmerDraft = {
  name: "", mobile: "", whatsapp: "", panchayat: "", district: "",
  farm_location: "", address: "", bank_name: "", account_number: "", ifsc_code: "", notes: "",
  default_rate_per_kg: null,
  collection_charge: null,
  previous_balance: 0,
  previous_balance_paid: 0,
  previous_balance_date: "",
  previous_balance_note: "",
  _farms: [],
  _farmsLoaded: true,
};

function FarmersPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { canWrite } = useAuth();
  const [search, setSearch] = useState("");
  const farmerSearch = Route.useSearch();
  const wantsNew = farmerSearch.new === true;
  const openedFromCollection = farmerSearch.from === "collection";
  const openedFromSorting = farmerSearch.from === "sorting";
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<FarmerDraft | null>(null);
  const [profileFarmer, setProfileFarmer] = useState<Farmer | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [formHydrated, setFormHydrated] = useState(false);

  const readDraft = (): { mode: "new" | "edit"; data: FarmerDraft } | null => {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(FARMER_DRAFT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.data || !parsed?.mode) return null;
      return parsed as { mode: "new" | "edit"; data: FarmerDraft };
    } catch {
      window.localStorage.removeItem(FARMER_DRAFT_KEY);
      return null;
    }
  };

  const writeDraft = (mode: "new" | "edit", data: FarmerDraft) => {
    if (typeof window === "undefined" || !data) return;
    try {
      window.localStorage.setItem(
        FARMER_DRAFT_KEY,
        JSON.stringify({ mode, data, savedAt: Date.now() }),
      );
    } catch {
      // Ignore storage failures; the form remains usable in memory.
    }
  };

  const clearDraft = () => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(FARMER_DRAFT_KEY);
  };

  const { data: farmers = [], isLoading } = useQuery({
    queryKey: ["farmers"],
    queryFn: async () => {
      const { data, error } = await supabase.from("farmers").select("*").order("name");
      if (error) throw error;
      return data as unknown as Farmer[];
    },
  });

  const { data: farmBalances = [] } = useQuery({
    queryKey: ["farms", "opening-balances"],
    queryFn: async () => {
      const { data, error } = await (supabase.from("farms") as any)
        .select(
          "id,farmer_id,name,location,transportation_fee,opening_balance,opening_balance_original,opening_balance_paid,opening_balance_date,opening_balance_note",
        )
        .order("name");

      if (error) throw error;

      return (data ?? []) as Array<FarmRow & { farmer_id: string }>;
    },
  });

  const { data: openingPaymentsByFarmer = {} } = useQuery({
    queryKey: ["farmers", "opening-balance-payments"],
    queryFn: async () => {
      const rows = await fetchAllChunked<any>((from, to) =>
        supabase
          .from("payments")
          .select("id,farmer_id,farm_id,amount,notes,reference_no")
          .eq("direction", "out")
          .not("farmer_id", "is", null)
          .order("id", { ascending: true })
          .range(from, to),
      );

      const totals: Record<string, number> = {};
      for (const row of rows) {
        const textValue = `${row.notes ?? ""} ${row.reference_no ?? ""}`.toLowerCase();
        if (!textValue.includes("opening balance")) continue;

        const farmerId = row.farmer_id as string | null;
        if (!farmerId) continue;

        totals[farmerId] =
          (totals[farmerId] ?? 0) + Math.max(0, Number(row.amount ?? 0));
      }

      return totals;
    },
  });

  const { data: stats = {} } = useQuery({
    queryKey: ["farmers", "balance-stats", farmBalances, farmers, openingPaymentsByFarmer],
    queryFn: async () => {
      const [purchaseRows, sortingRows, paymentRows, sackReturnRows, warehouseRows] = await Promise.all([
        fetchAllChunked<any>((from, to) =>
          supabase
            .from("purchases")
            .select("id,farmer_id,raw_qty_kg,net_weight,gross_weight,gross_amount,final_amount,total_sacks_used,dry_sacks_count,advance_adjusted_amount")
            .order("id", { ascending: true })
            .range(from, to),
        ),
        // Sorting and Grading receivables are stored together in `sorting`.
        // The Payments page associates these rows with farmers by customer_name.
        fetchAllChunked<any>((from, to) =>
          supabase
            .from("sorting")
            .select("id,customer_name,amount")
            .order("id", { ascending: true })
            .range(from, to),
        ),
        fetchAllChunked<any>((from, to) =>
          supabase
            .from("payments")
            .select("id,farmer_id,party_name,amount,direction")
            .eq("direction", "out")
            .order("id", { ascending: true })
            .range(from, to),
        ),
        fetchAllChunked<any>((from, to) =>
          (supabase as any).from("sack_returns")
            .select("id,farmer_id,sacks_returned")
            .order("id", { ascending: true })
            .range(from, to),
        ),
        fetchAllChunked<any>((from, to) =>
          (supabase as any).from("warehouse_lots")
            .select(
              "id,farmer_id,status,total_weight,rate_per_kg_per_day,approval_date,release_date,final_charge,storage_days_final"
            )
            .in("status", ["approved", "released"])
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);

      const returnedSacksByFarmer: Record<string, number> = {};
      for (const r of sackReturnRows as any[]) {
        if (!r.farmer_id) continue;
        returnedSacksByFarmer[r.farmer_id] =
          (returnedSacksByFarmer[r.farmer_id] ?? 0) +
          Math.max(0, Number(r.sacks_returned ?? 0));
      }

      const acc: Record<
        string,
        {
          weight: number;
          earned: number;
          purchaseTotal: number;
          paymentsOut: number;
          currentBalance: number;
          sackCharge: number;
          sortingGradingTotal: number;
          sackUsed: number;
          sackReturned: number;
          advanceAdjusted: number;
          warehouseCharge: number;
        }
      > = {};

      const ensureFarmer = (farmerId: string) =>
        (acc[farmerId] ??= {
          weight: 0,
          earned: 0,
          purchaseTotal: 0,
          paymentsOut: 0,
          currentBalance: 0,
          sackCharge: 0,
          sortingGradingTotal: 0,
          sackUsed: 0,
          sackReturned: 0,
          advanceAdjusted: 0,
          warehouseCharge: 0,
        });

      for (const r of purchaseRows as any[]) {
        if (!r.farmer_id) continue;
        const s = ensureFarmer(r.farmer_id);
        // Imported/legacy purchases may populate gross_weight while raw_qty_kg
        // or net_weight is empty (or zero). Use the first positive stored weight.
        s.weight +=
          Number(r.raw_qty_kg ?? 0) ||
          Number(r.net_weight ?? 0) ||
          Number(r.gross_weight ?? 0);

        const purchaseAmount = Number(r.gross_amount ?? r.final_amount ?? 0);
        s.earned += purchaseAmount;
        s.purchaseTotal += purchaseAmount;
        s.sackUsed += Math.max(
          0,
          Number(r.dry_sacks_count ?? 0),
        );
        s.advanceAdjusted += Math.max(
          0,
          Number(r.advance_adjusted_amount ?? 0),
        );
      }

      // Sorting/Grading rows do not reliably carry farmer_id in legacy data.
      // Use the same exact, trimmed, case-insensitive customer-name match as
      // the Payments page for those receivables and their associated ledger rows.
      const farmerIdByName = new Map(
        farmers.map((farmer) => [farmer.name.trim().toLowerCase(), farmer.id]),
      );

      const sortingGradingByFarmer: Record<string, number> = {};
      for (const r of sortingRows as any[]) {
        const key = String(r.customer_name ?? "").trim().toLowerCase();
        const farmerId = farmerIdByName.get(key);
        if (!farmerId) continue;
        sortingGradingByFarmer[farmerId] =
          (sortingGradingByFarmer[farmerId] ?? 0) + Number(r.amount ?? 0);
      }

      for (const r of paymentRows as any[]) {
        const farmerId =
          r.farmer_id ??
          farmerIdByName.get(String(r.party_name ?? "").trim().toLowerCase());
        if (!farmerId) continue;
        const s = ensureFarmer(farmerId);
        s.paymentsOut += Math.max(0, Number(r.amount ?? 0));
      }

      // Approved lots accrue live warehouse charges every day.
      // Released lots use their finalized stored charge.
      for (const r of warehouseRows as any[]) {
        if (!r.farmer_id) continue;

        const s = ensureFarmer(r.farmer_id);
        const lot = r as WarehouseLot;
        const isLive = lot.status === "approved";

        const charge = isLive
          ? Math.round(lotCharge(lot) * 100) / 100
          : Math.round(Number(r.final_charge ?? 0) * 100) / 100;

        s.warehouseCharge += Math.max(0, charge);
      }

      for (const farmer of farmers) {
        const s = ensureFarmer(farmer.id);

        const rawPrevious = Number(farmer.previous_balance ?? 0);
        const openingPaid = Number(openingPaymentsByFarmer[farmer.id] ?? 0);
        const originalPrevious =
          farmer.previous_balance_original != null
            ? Number(farmer.previous_balance_original)
            : rawPrevious < 0 && openingPaid > 0
              ? Math.max(0, openingPaid - Math.abs(rawPrevious))
              : rawPrevious;

      const farmOpeningTotal = farmBalances
        .filter((farm) => farm.farmer_id === farmer.id)
        .reduce((sum, farm) => {
          const original = Number(farm.opening_balance_original ?? 0);
          const current = parseSignedAmount(farm.opening_balance);

          // Use the original balance when it contains a real value.
          // Fall back to the currently saved opening balance when the
          // original value is zero but a farm opening balance exists.
          const opening = Math.abs(original) > 0.005 ? original : current;

          return sum + opening;
        }, 0);

        s.sortingGradingTotal = Number(
          sortingGradingByFarmer[farmer.id] ?? 0,
        );

        const returnedSacks = Number(
          returnedSacksByFarmer[farmer.id] ?? 0,
        );
        s.sackReturned = returnedSacks;
        s.sackCharge =
          Math.max(0, s.sackUsed - returnedSacks) * SACK_RATE;

        // Current Balance includes live/finalized warehouse charges.
        s.currentBalance =
          originalPrevious +
          farmOpeningTotal +
          s.purchaseTotal +
          s.sortingGradingTotal +
          s.sackCharge +
          s.warehouseCharge -
          s.paymentsOut;
      }

      return acc;
    },
    enabled: farmers.length > 0,
    // Recalculate the live warehouse amount while the Farmers page is open.
    // The warehouse charge therefore changes automatically as the day changes.
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return farmers;
    return farmers.filter((f) =>
      f.name.toLowerCase().includes(q) ||
      f.mobile.includes(q) ||
      (f.district ?? "").toLowerCase().includes(q) ||
      (f.farm_location ?? "").toLowerCase().includes(q),
    );
  }, [farmers, search]);

  const originalPreviousBalance = (farmer: Farmer): number => {
    const raw = Number(farmer.previous_balance ?? 0);
    if (farmer.previous_balance_original != null) {
      return Number(farmer.previous_balance_original);
    }
    const openingPaid = Number(openingPaymentsByFarmer[farmer.id] ?? 0);
    if (raw < 0 && openingPaid > 0) {
      return Math.max(0, openingPaid - Math.abs(raw));
    }
    return raw;
  };

  const farmOpeningFor = (farmerId: string): number =>
    farmBalances
      .filter((farm) => farm.farmer_id === farmerId)
      .reduce((sum, farm) => {
        const original = Number(farm.opening_balance_original ?? 0);
        const current = parseSignedAmount(farm.opening_balance);
        const opening = Math.abs(original) > 0.005 ? original : current;

        return sum + opening;
      }, 0);
  const combinedPreviousBalanceFor = (farmer: Farmer): number =>
    originalPreviousBalance(farmer) + farmOpeningFor(farmer.id);

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, f) => {
        const s = (stats as any)[f.id];
        acc.weight += Number(s?.weight ?? 0);
        acc.earned += Number(s?.earned ?? 0);
        acc.current += Number(s?.currentBalance ?? 0);
        acc.sackCharge += Number(s?.sackCharge ?? 0);
        acc.warehouseCharge += Number(s?.warehouseCharge ?? 0);
        acc.farmOpening += farmOpeningFor(f.id);
        acc.previousCombined += combinedPreviousBalanceFor(f);
        return acc;
      },
      { weight: 0, earned: 0, current: 0, sackCharge: 0, warehouseCharge: 0, farmOpening: 0, previousCombined: 0 },
    );
  }, [filtered, stats]);

  const currentBalanceFor = (farmer: Farmer): number =>
    Number((stats as any)[farmer.id]?.currentBalance ?? 0);

  const exportExcelReport = () => {
    if (!farmers.length) {
      toast.error("No farmers available to export");
      return;
    }

    const money = (value: number) => Number((Number(value) || 0).toFixed(2));
    const quantity = (value: number) => Number((Number(value) || 0).toFixed(2));

    const farmerRows = farmers.map((farmer) => {
      const s = (stats as any)[farmer.id] ?? {};
      const farms = farmBalances.filter((farm) => farm.farmer_id === farmer.id);

      const farmerPrevious = originalPreviousBalance(farmer);
      const farmOpening = farms.reduce(
        (sum, farm) =>
          sum +
          Number(
            farm.opening_balance_original ??
              parseSignedAmount(farm.opening_balance),
          ),
        0,
      );
      const combinedPrevious = farmerPrevious + farmOpening;
      const currentBalance = Number(s.currentBalance ?? 0);

      return {
        "Farmer ID": farmer.id,
        "Farmer Name": farmer.name,
        Mobile: farmer.mobile,
        WhatsApp: farmer.whatsapp ?? "",
        Location: farmer.panchayat ?? "",
        District: farmer.district ?? "",
        Address: farmer.address ?? "",
        "Default Rate/Kg": money(Number(farmer.default_rate_per_kg ?? 0)),
        "Collection Charge": money(Number(farmer.collection_charge ?? 0)),
        "Bank Name": farmer.bank_name ?? "",
        "Account Number": farmer.account_number ?? "",
        IFSC: farmer.ifsc_code ?? "",
        Notes: farmer.notes ?? "",
        "Farm Count": farms.length,
        "Farm Names": farms.length
          ? farms.map((farm) => farm.name).filter(Boolean).join(" | ")
          : "Farmer-level / Default",
        "Farmer Previous Balance": money(farmerPrevious),
        "Farm Opening Balance": money(farmOpening),
        "Combined Previous Balance": money(combinedPrevious),
        "Total Weight (kg)": quantity(s.weight),
        "Total Earned": money(s.earned),
        "Total Paid (Cash/Ledger)": money(s.paymentsOut),
        "Advance Adjusted": money(s.advanceAdjusted),
        "Total Paid (Incl. Advance)": money(
          Number(s.paymentsOut ?? 0) + Number(s.advanceAdjusted ?? 0),
        ),
        "Sacks Used": quantity(s.sackUsed),
        "Sacks Returned": quantity(s.sackReturned),
        "Billable Sacks": quantity(
          Math.max(
            0,
            Number(s.sackUsed ?? 0) - Number(s.sackReturned ?? 0),
          ),
        ),
        "Sack Charge": money(s.sackCharge),
        "Warehouse Charge": money(s.warehouseCharge),
        "Pending Balance": money(Math.max(0, currentBalance)),
        "Advance / Credit": money(Math.max(0, -currentBalance)),
        "Current Balance": money(currentBalance),
      };
    });

    const farmRows: Record<string, unknown>[] = [];

for (const farmer of farmers) {
  const s = (stats as any)[farmer.id] ?? {};

  const farms = farmBalances.filter(
    (farm) => farm.farmer_id === farmer.id,
  );

  const currentBalance = Number(
    s.currentBalance ?? 0,
  );

  if (!farms.length) {
    farmRows.push({
      "Farmer Name": farmer.name,
      Mobile: farmer.mobile,
      District: farmer.district ?? "",
      "Farm Name": "Farmer-level / Default",
      "Farm Location": farmer.farm_location ?? "",
      "Transportation Fee": "",
      "Farm Opening Date": "",
      "Farm Opening Note": "",
      "Farm Opening Original": 0,
      "Farm Opening Paid": 0,
      "Farm Opening Pending": 0,
      "Farmer Previous Balance": money(
        originalPreviousBalance(farmer),
      ),
      "Combined Previous Balance": money(
        originalPreviousBalance(farmer),
      ),
      "Total Weight (kg)": quantity(s.weight),
      "Total Earned": money(s.earned),
      "Total Paid (Cash/Ledger)": money(
        s.paymentsOut,
      ),
      "Advance Adjusted": money(
        s.advanceAdjusted,
      ),
      "Sack Charge": money(
        s.sackCharge,
      ),
      "Warehouse Charge": money(
        s.warehouseCharge,
      ),
      "Pending Balance": money(
        Math.max(0, currentBalance),
      ),
      "Current Balance": money(
        currentBalance,
      ),
    });

    continue;
  }

  for (const farm of farms) {
    const opening = Number(
      farm.opening_balance_original ??
        parseSignedAmount(farm.opening_balance),
    );

    const paid = Math.max(
      0,
      Number(farm.opening_balance_paid ?? 0),
    );

    const pending =
      opening < 0
        ? opening
        : Math.max(
            0,
            opening - Math.min(opening, paid),
          );

    farmRows.push({
      "Farmer Name": farmer.name,
      Mobile: farmer.mobile,
      District: farmer.district ?? "",
      "Farm Name": farm.name,
      "Farm Location": farm.location ?? "",
      "Transportation Fee": money(
        Number(farm.transportation_fee ?? 0),
      ),
      "Farm Opening Date":
        farm.opening_balance_date ?? "",
      "Farm Opening Note":
        farm.opening_balance_note ?? "",
      "Farm Opening Original": money(opening),
      "Farm Opening Paid": money(paid),
      "Farm Opening Pending": money(pending),
      "Farmer Previous Balance": money(
        originalPreviousBalance(farmer),
      ),
      "Combined Previous Balance": money(
        combinedPreviousBalanceFor(farmer),
      ),
      "Total Weight (kg)": quantity(s.weight),
      "Total Earned": money(s.earned),
      "Total Paid (Cash/Ledger)": money(
        s.paymentsOut,
      ),
      "Advance Adjusted": money(
        s.advanceAdjusted,
      ),
      "Sack Charge": money(
        s.sackCharge,
      ),
      "Warehouse Charge": money(
        s.warehouseCharge,
      ),
      "Pending Balance": money(
        Math.max(0, currentBalance),
      ),
      "Current Balance": money(
        currentBalance,
      ),
    });
  }
}
    const totalWeight = farmerRows.reduce(
      (sum, row) => sum + Number(row["Total Weight (kg)"] ?? 0),
      0,
    );
    const totalEarned = farmerRows.reduce(
      (sum, row) => sum + Number(row["Total Earned"] ?? 0),
      0,
    );
    const totalCashPaid = farmerRows.reduce(
      (sum, row) => sum + Number(row["Total Paid (Cash/Ledger)"] ?? 0),
      0,
    );
    const totalAdvanceAdjusted = farmerRows.reduce(
      (sum, row) => sum + Number(row["Advance Adjusted"] ?? 0),
      0,
    );
    const totalSackCharge = farmerRows.reduce(
      (sum, row) => sum + Number(row["Sack Charge"] ?? 0),
      0,
    );
    const totalWarehouseCharge = farmerRows.reduce(
      (sum, row) => sum + Number(row["Warehouse Charge"] ?? 0),
      0,
    );
    const totalPending = farmerRows.reduce(
      (sum, row) => sum + Number(row["Pending Balance"] ?? 0),
      0,
    );
    const totalCurrent = farmerRows.reduce(
      (sum, row) => sum + Number(row["Current Balance"] ?? 0),
      0,
    );
    const totalFarmerPrevious = farmerRows.reduce(
      (sum, row) => sum + Number(row["Farmer Previous Balance"] ?? 0),
      0,
    );
    const totalFarmOpening = farmerRows.reduce(
      (sum, row) => sum + Number(row["Farm Opening Balance"] ?? 0),
      0,
    );
    const totalCombinedPrevious = farmerRows.reduce(
      (sum, row) => sum + Number(row["Combined Previous Balance"] ?? 0),
      0,
    );

    const totalsRows = [
      ["Report", "Farmers Report"],
      ["Generated", new Date().toLocaleString("en-IN")],
      ["Farmers", farmers.length],
      ["Farm Records", farmRows.length],
      ["Total Weight (kg)", quantity(totalWeight)],
      ["Farmer Previous Balance", money(totalFarmerPrevious)],
      ["Farm Opening Balance", money(totalFarmOpening)],
      ["Combined Previous Balance", money(totalCombinedPrevious)],
      ["Total Earned", money(totalEarned)],
      ["Total Paid (Cash/Ledger)", money(totalCashPaid)],
      ["Advance Adjusted", money(totalAdvanceAdjusted)],
      ["Total Paid (Incl. Advance)", money(totalCashPaid + totalAdvanceAdjusted)],
      ["Sack Charge", money(totalSackCharge)],
      ["Warehouse Charge", money(totalWarehouseCharge)],
      ["Pending Balance", money(totalPending)],
      ["Current Balance", money(totalCurrent)],
    ];

    const wb = XLSX.utils.book_new();
    const summaryWs = XLSX.utils.json_to_sheet(farmerRows);
    const farmWs = XLSX.utils.json_to_sheet(farmRows);
    const totalsWs = XLSX.utils.aoa_to_sheet(totalsRows);

    summaryWs["!cols"] = [
      { wch: 38 }, { wch: 24 }, { wch: 16 }, { wch: 16 }, { wch: 18 },
      { wch: 18 }, { wch: 34 }, { wch: 14 }, { wch: 18 }, { wch: 16 },
      { wch: 18 }, { wch: 18 }, { wch: 34 }, { wch: 20 }, { wch: 20 },
      { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 22 }, { wch: 18 },
      { wch: 24 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 16 },
      { wch: 18 }, { wch: 18 }, { wch: 18 },
    ];

    farmWs["!cols"] = [
      { wch: 28 }, { wch: 16 }, { wch: 18 }, { wch: 28 }, { wch: 28 },
      { wch: 20 }, { wch: 18 }, { wch: 28 }, { wch: 16 }, { wch: 18 },
      { wch: 22 }, { wch: 20 }, { wch: 22 }, { wch: 18 }, { wch: 18 },
      { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 18 },
    ];

    totalsWs["!cols"] = [{ wch: 34 }, { wch: 24 }];

    XLSX.utils.book_append_sheet(wb, summaryWs, "Farmer Summary");
    XLSX.utils.book_append_sheet(wb, farmWs, "Farm Details");
    XLSX.utils.book_append_sheet(wb, totalsWs, "Report Totals");

    XLSX.writeFile(
      wb,
      `farmers-report-${todayIso()}.xlsx`,
      { bookType: "xlsx" },
    );

    toast.success(`Excel report ready — ${farmers.length} farmers`);
  };

  const save = useMutation({
    mutationFn: async (payload: FarmerDraft) => {
      const normalizedName = String(payload.name ?? "").trim().toLowerCase();

      if (!normalizedName) {
        throw new Error("Farmer Name is required");
      }

      const { data: duplicateFarmers, error: duplicateCheckError } =
        await supabase
          .from("farmers")
          .select("id, name")
          .ilike("name", normalizedName);

      if (duplicateCheckError) {
        throw duplicateCheckError;
      }

      const hasDuplicateName = (duplicateFarmers ?? []).some(
        (farmer) => farmer.id !== payload.id
      );

      if (hasDuplicateName) {
        throw new Error(
          `A farmer named "${String(payload.name).trim()}" already exists. Please use a different name.`,
        );
      }
      
      if (payload.default_rate_per_kg == null || Number(payload.default_rate_per_kg) < 0) {
        throw new Error("Default Rate per Kg cannot be negative");
      }
      
      const { _farms = [], _farmsLoaded = false, ...rest } = payload;
      const clean: any = { ...rest };
      
      Object.keys(clean).forEach((k) => {
        if ((clean as any)[k] === "") (clean as any)[k] = null;
      });
      
      clean.default_rate_per_kg = clean.default_rate_per_kg === null ? null : Number(clean.default_rate_per_kg);
      clean.collection_charge = clean.collection_charge === null ? null : Number(clean.collection_charge);
      clean.previous_balance = clean.previous_balance === null ? 0 : Number(clean.previous_balance ?? 0);
      clean.previous_balance_date = clean.previous_balance_date || null;
      clean.previous_balance_note = clean.previous_balance_note || null;
      
      if (clean.id) delete clean.previous_balance_paid;
      else clean.previous_balance_paid = Math.max(0, Number(clean.previous_balance_paid ?? 0));

      let farmerId = clean.id as string | undefined;
      if (farmerId) {
        const { error } = await supabase.from("farmers").update(clean).eq("id", farmerId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("farmers").insert(clean).select("id").single();
        if (error) throw error;
        farmerId = (data as { id: string }).id;
      }

      if (payload.id && payload._farmsLoaded !== true) {
        throw new Error("Farm data has not finished loading. Please wait a moment and try again.");
      }

      if (payload._farmsLoaded === true) {
        const named = _farms.filter((f) => f.name.trim() !== "");
        const { data: existing, error: existingError } = await supabase
          .from("farms")
          .select("id")
          .eq("farmer_id", farmerId!);
        if (existingError) throw existingError;

        const keepIds = new Set(named.filter((f) => f.id).map((f) => f.id as string));
        const removed = (existing ?? [])
          .map((r: { id: string }) => r.id)
          .filter((id) => !keepIds.has(id));

        if (removed.length) {
          const { error } = await supabase.from("farms").delete().in("id", removed);
          if (error) throw error;
        }

        for (const f of named) {
          const fields: any = {
            name: f.name.trim(),
            location: f.location || null,
            transportation_fee:
              f.transportation_fee == null
                ? DEFAULT_TRANSPORT_FEE
                : Number(f.transportation_fee),
            opening_balance: parseSignedAmount(f.opening_balance),
            opening_balance_paid: Math.max(0, Number(f.opening_balance_paid ?? 0)),
            opening_balance_date: f.opening_balance_date || null,
            opening_balance_note: f.opening_balance_note || null,
          };
          if (f.id) {
            const { error } = await (supabase.from("farms") as any)
              .update(fields)
              .eq("id", f.id)
              .eq("farmer_id", farmerId!);
            if (error) throw error;
          } else {
            const { error } = await (supabase.from("farms") as any)
              .insert({ farmer_id: farmerId!, ...fields });
            if (error) throw error;
          }
        }
      }
    },
    onSuccess: (_data, savedFarmer: FarmerDraft) => {
      toast.success("Farmer saved");

      qc.invalidateQueries({ queryKey: ["farmers"] });
      qc.invalidateQueries({ queryKey: ["farms"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      setDialogOpen(false);
      setEditing(null);
      clearDraft();

      if (openedFromSorting) {
        try {
          const rawSortingDraft = window.localStorage.getItem(SORTING_DRAFT_KEY);

          if (rawSortingDraft) {
            const parsed = JSON.parse(rawSortingDraft);
            if (parsed?.form) {
              parsed.form = {
                ...parsed.form,
                customer_name: String(savedFarmer?.name ?? "").trim(),
                customer_phone:
                  String(
                    savedFarmer?.whatsapp ??
                      savedFarmer?.mobile ??
                      "",
                  ).trim(),
              };
              parsed.savedAt = Date.now();

              window.localStorage.setItem(
                SORTING_DRAFT_KEY,
                JSON.stringify(parsed),
              );
            }
          }
        } catch {
          // Keep the farmer save successful even if local draft storage fails.
        }

        navigate({ to: "/sorting", replace: true });
        return;
      }

      if (openedFromCollection) {
        navigate({ to: "/purchase", replace: true });
      }
    },
    onError: (e: any) => toast.error(e.message ?? "Save failed"),
  });

  // Persist unsaved form changes so minimizing, refreshing, or switching pages does not lose work.
  useEffect(() => {
    if (!dialogOpen || !editing || !formHydrated) return;
    const mode: "new" | "edit" = editing.id ? "edit" : "new";
    writeDraft(mode, { ...editing, _farmsLoaded: true });
  }, [dialogOpen, editing, formHydrated]);

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("farmers").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Farmer deleted");
      qc.invalidateQueries({ queryKey: ["farmers"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: any) => toast.error(e.message ?? "Delete failed"),
  });

  const openNew = () => {
    setFormHydrated(true);
    setEditing({ ...empty, _farms: [], _farmsLoaded: true });
    setDialogOpen(true);
    setDraftRestored(false);
  };

  const openEdit = async (f: Farmer) => {
    setFormHydrated(false);
    setEditing({ ...f, _farms: [], _farmsLoaded: false });
    setDialogOpen(true);
    setDraftRestored(false);

    const { data, error } = await (supabase.from("farms") as any)
      .select(
        "id,name,location,transportation_fee,opening_balance,opening_balance_paid,opening_balance_date,opening_balance_note",
      )
      .eq("farmer_id", f.id)
      .order("name");

    if (error) {
      setFormHydrated(false);
      toast.error(`Could not load farms: ${error.message}`);
      return;
    }

    const editData: FarmerDraft = {
      ...f,
      _farms: (data ?? []) as FarmRow[],
      _farmsLoaded: true,
    };

    // Disabled draft restoration for Edit mode to prevent silently overwriting DB data with stale local changes.
    setEditing(editData);
    setFormHydrated(true);
  };

  useEffect(() => {
    const draft = readDraft();

    if (draft?.data) {
      if (draft.mode === "new") {
        setFormHydrated(true);
        setEditing({ ...draft.data, _farmsLoaded: true });
        setDialogOpen(true);
        setDraftRestored(true);
        return;
      }
    }

    if (wantsNew) {
      openNew();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsNew]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Farmers</h1>
          <p className="text-sm text-muted-foreground mt-1">{farmers.length} registered farmers</p>
        </div>
        <div className="flex items-center gap-2">
        <Button variant="outline" onClick={exportExcelReport}><Download className="size-4 mr-1" />Export Excel</Button>
        {canWrite && (
          <Dialog
            open={dialogOpen}
            onOpenChange={(open) => {
              setDialogOpen(open);
              if (!open) {
                clearDraft();
                setEditing(null);
              }
            }}
          >
            <DialogTrigger asChild>
              <Button
                onClick={() => {
                  clearDraft();
                  openNew();
                }}
              >
                <Plus className="size-4 mr-1" />Add Farmer
              </Button>
            </DialogTrigger>
            <FarmerFormDialog
              existing={farmers}
              value={editing ?? empty}
              onChange={setEditing}
              onSubmit={() => {
                if (!editing) return;
                if (editing.id && editing._farmsLoaded !== true) {
                  toast.error("Please wait for the farmer's farms to finish loading.");
                  return;
                }
                save.mutate(editing);
              }}
              busy={save.isPending}
              draftRestored={draftRestored}
            />
          </Dialog>
        )}
        </div>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="relative max-w-md">
            <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Search by name, phone, location, or district..." className="pl-9"
              value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-auto max-h-[75vh]">
          <table className="w-full text-sm relative">
            <thead className="bg-muted text-left sticky top-0 z-20 shadow-sm">
              <tr>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Name</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Mobile</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground">District</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Farm / Opening</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Total Weight</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Previous Balance</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Total Earned</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Sack Charge</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Warehouse Charge</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Current Balance</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && (
                <tr><td colSpan={11} className="p-8 text-center text-muted-foreground">Loading...</td></tr>
              )}
              {!isLoading && filtered.length === 0 && (
                <tr><td colSpan={11} className="p-8 text-center text-muted-foreground">No farmers found.</td></tr>
              )}
              {filtered.map((f) => (
                <tr key={f.id} className="hover:bg-muted/30">
                  <td className="px-4 py-3 font-medium">{f.name}</td>
                  <td className="px-4 py-3 tabular-nums">{f.mobile}</td>
                  <td className="px-4 py-3 text-muted-foreground">{f.district ?? "—"}</td>
                  <td className="px-4 py-3 align-top">
                    {(() => {
                      const farms = farmBalances.filter((farm) => farm.farmer_id === f.id);
                      if (!farms.length) return <span className="text-muted-foreground">—</span>;
                      return (
                        <div className="min-w-[170px] space-y-1">
                          {farms.map((farm) => {
                            const originalAmount = Number(farm.opening_balance_original ?? 0);
const currentAmount = parseSignedAmount(farm.opening_balance);

const amount =
  Math.abs(originalAmount) > 0.005
    ? originalAmount
    : currentAmount;

const amountClass =
  amount < 0
    ? "text-emerald-600 dark:text-emerald-400"
    : amount > 0
      ? "text-rose-600 dark:text-rose-400"
      : "text-muted-foreground";
                            return (
                              <div key={farm.id} className="flex items-center justify-between gap-3">
                                <span className="truncate font-medium" title={farm.name}>{farm.name}</span>
                                <span className={`shrink-0 tabular-nums text-xs ${amountClass}`}>{amount < 0 ? `-${inr(Math.abs(amount))} adv.` : inr(amount)}</span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{kg((stats as any)[f.id]?.weight ?? 0)}</td>
                  <td
                    className={`px-4 py-3 text-right tabular-nums font-medium ${
                      originalPreviousBalance(f) < 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : originalPreviousBalance(f) > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                    }`}
                  >
                    {combinedPreviousBalanceFor(f) < 0
                      ? `-${inr(Math.abs(combinedPreviousBalanceFor(f)))} adv.`
                      : inr(combinedPreviousBalanceFor(f))}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr((stats as any)[f.id]?.earned ?? 0)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr((stats as any)[f.id]?.sackCharge ?? 0)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr((stats as any)[f.id]?.warehouseCharge ?? 0)}</td>
                  <td
                    className={`px-4 py-3 text-right tabular-nums font-medium ${
                      currentBalanceFor(f) < 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : currentBalanceFor(f) > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                    }`}
                  >
                    {currentBalanceFor(f) < 0
                      ? `-${inr(Math.abs(currentBalanceFor(f)))} adv.`
                      : inr(currentBalanceFor(f))}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" onClick={() => setProfileFarmer(f)}>
                        <Eye className="size-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => openEdit(f)}>
                        <Pencil className="size-4" />
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="ghost" size="icon" className="text-destructive"><Trash2 className="size-4" /></Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete {f.name}?</AlertDialogTitle>
                            <AlertDialogDescription>This cannot be undone. Farmers with existing purchases cannot be deleted.</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => del.mutate(f.id)}>Delete</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            {!isLoading && filtered.length > 0 && (
              <tfoot className="sticky bottom-0 z-20 bg-muted border-t border-border shadow-[0_-1px_3px_rgba(0,0,0,0.05)]">
                <tr className="font-semibold">
                  <td className="px-4 py-3" colSpan={3}>Total ({filtered.length} farmers)</td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr(totals.farmOpening)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{kg(totals.weight)}</td>
                  <td
                    className={`px-4 py-3 text-right tabular-nums ${
                      totals.previousCombined < 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : totals.previousCombined > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                    }`}
                  >
                    {totals.previousCombined < 0
                      ? `-${inr(Math.abs(totals.previousCombined))} adv.`
                      : inr(totals.previousCombined)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr(totals.earned)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr(totals.sackCharge)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr(totals.warehouseCharge)}</td>
                  <td
                    className={`px-4 py-3 text-right tabular-nums ${
                      totals.current < 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : totals.current > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                    }`}
                  >
                    {totals.current < 0
                      ? `-${inr(Math.abs(totals.current))} adv.`
                      : inr(totals.current)}
                  </td>
                  <td className="px-4 py-3" />
                </tr>
              </tfoot>
            )}
          </table>
        </CardContent>
      </Card>

      <Dialog open={!!profileFarmer} onOpenChange={(o) => !o && setProfileFarmer(null)}>
        {profileFarmer && <FarmerProfileDialog farmer={profileFarmer} farmBalances={farmBalances} warehouseCharge={Number((stats as any)[profileFarmer.id]?.warehouseCharge ?? 0)} />}
      </Dialog>
    </div>
  );
}

function FarmerProfileDialog({
  farmer,
  farmBalances,
  warehouseCharge,
}: {
  farmer: Farmer;
  farmBalances: Array<FarmRow & { farmer_id: string }>;
  warehouseCharge: number;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ["farmer-profile", farmer.id],
    queryFn: async () => {
      const [purchaseRes, returnRes] = await Promise.all([
        supabase
          .from("purchases")
          .select("id, purchase_date, net_weight, rate, final_amount, total_sacks_used, dry_sacks_count, product:products(name)")
          .eq("farmer_id", farmer.id)
          .order("purchase_date", { ascending: false })
          .order("created_at", { ascending: false }),
        (supabase as any).from("sack_returns")
          .select("sacks_returned")
          .eq("farmer_id", farmer.id),
      ]);
      if (purchaseRes.error) throw purchaseRes.error;
      if (returnRes.error) throw returnRes.error;
      return {
        purchases: (purchaseRes.data ?? []) as unknown as Array<{
          id: string; purchase_date: string; net_weight: number; rate: number; final_amount: number;
          total_sacks_used: number | null; dry_sacks_count: number | null;
          product: { name: string } | null;
        }>,
        sacksReturned: (returnRes.data ?? []).reduce((sum: number, r: any) =>
          sum + Math.max(0, Number(r.sacks_returned ?? 0)), 0),
      };
    },
  });

  const stats = useMemo(() => {
    const rows = data?.purchases ?? [];
    const totalWeight = rows.reduce((s, r) => s + Number(r.net_weight), 0);
    const totalAmount = rows.reduce((s, r) => s + Number(r.final_amount), 0);
    const avgRate = totalWeight > 0 ? totalAmount / totalWeight : 0;
    const byProduct = new Map<string, { weight: number; count: number }>();
    for (const r of rows) {
      const name = r.product?.name ?? "—";
      const cur = byProduct.get(name) ?? { weight: 0, count: 0 };
      cur.weight += Number(r.net_weight);
      cur.count += 1;
      byProduct.set(name, cur);
    }
    let favourite: string | null = null;
    let favWeight = -1;
    for (const [name, v] of byProduct) {
      if (v.weight > favWeight) { favourite = name; favWeight = v.weight; }
    }
    const sackUsed = rows.reduce(
  (s, r) => s + Math.max(0, Number(r.dry_sacks_count ?? 0)),
  0,
);
    const sackCharge = Math.max(0, sackUsed - Number(data?.sacksReturned ?? 0)) * SACK_RATE;
    return { count: rows.length, totalWeight, totalAmount, avgRate, favourite, latest: rows[0] ?? null, sackUsed, sacksReturned: Number(data?.sacksReturned ?? 0), sackCharge };
  }, [data]);

  const Stat = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
    <div className="rounded-lg border border-border bg-muted/20 p-3">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground font-semibold">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );

  return (
    <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{farmer.name}</DialogTitle>
      </DialogHeader>

      <div className="space-y-5">
        <div className="text-sm text-muted-foreground grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-1">
          <div><span className="text-foreground font-medium">Mobile:</span> {farmer.mobile}</div>
          {farmer.whatsapp && <div><span className="text-foreground font-medium">WhatsApp:</span> {farmer.whatsapp}</div>}
          {farmer.panchayat && <div><span className="text-foreground font-medium">Location:</span> {farmer.panchayat}</div>}
          {farmer.district && <div><span className="text-foreground font-medium">District:</span> {farmer.district}</div>}
          {farmer.farm_location && <div className="col-span-2"><span className="text-foreground font-medium">Farm Location:</span> {farmer.farm_location}</div>}
          <div><span className="text-foreground font-medium">Previous Balance:</span>{" "}{inr(Number(farmer.previous_balance ?? 0))}</div>
          {farmBalances.filter((farm) => farm.farmer_id === farmer.id).map((farm) => {
            const originalAmount = Number(farm.opening_balance_original ?? 0);
const currentAmount = parseSignedAmount(farm.opening_balance);

const amount =
  Math.abs(originalAmount) > 0.005
    ? originalAmount
    : currentAmount;
            return (
              <div key={farm.id} className="col-span-2">
                <span className="text-foreground font-medium">{farm.name} Opening Balance:</span>{" "}
                {amount < 0 ? `-${inr(Math.abs(amount))} adv.` : inr(amount)}
              </div>
            );
          })}
          {farmer.previous_balance_date && (
            <div><span className="text-foreground font-medium">Balance Date:</span> {fmtDate(farmer.previous_balance_date)}</div>
          )}
        </div>

        {isLoading ? (
          <div className="p-8 text-center text-muted-foreground text-sm">Loading purchases...</div>
        ) : stats.count === 0 ? (
          <div className="p-8 text-center text-muted-foreground text-sm border border-dashed border-border rounded-lg">
            No purchases recorded for this farmer yet.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Stat label="Total Purchases" value={String(stats.count)} />
              <Stat label="Total Weight" value={kg(stats.totalWeight)} />
              <Stat label="Total Earned" value={inr(stats.totalAmount)} />
              <Stat label="Sack Charge" value={inr(stats.sackCharge)} sub={`${stats.sackUsed} used · ${stats.sacksReturned} returned · ${Math.max(0, stats.sackUsed - stats.sacksReturned)} billable @ ${inr(SACK_RATE)}`} />
              <Stat label="Warehouse Charge" value={inr(warehouseCharge)} sub="Live daily charge from approved warehouse lots" />
                            <Stat label="Average Rate" value={`${inr(stats.avgRate)}/kg`} />
              <Stat label="Favourite Product" value={stats.favourite ?? "—"} />
              {stats.latest && (
                <Stat
                  label="Latest Purchase"
                  value={inr(stats.latest.final_amount)}
                  sub={`${fmtDate(stats.latest.purchase_date)} · ${stats.latest.product?.name ?? "—"} · ${kg(stats.latest.net_weight)}`}
                />
              )}
            </div>

            <div>
              <div className="text-xs uppercase font-semibold text-muted-foreground mb-2">Recent purchases</div>
              <div className="border border-border rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-left">
                    <tr>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground">Date</th>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground">Product</th>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground text-right">Weight</th>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground text-right">Rate</th>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(data?.purchases ?? []).slice(0, 10).map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2">{fmtDate(r.purchase_date)}</td>
                        <td className="px-3 py-2">{r.product?.name ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{kg(r.net_weight)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.rate)}</td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold">{inr(r.final_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </DialogContent>
  );
}

function FarmerField({
  label, name, type = "text", required = false, value, onChange,
}: {
  label: string;
  name: keyof Farmer;
  type?: string;
  required?: boolean;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={name as string}>
        {label}{required && <span className="text-destructive"> *</span>}
      </Label>
      <Input
        id={name as string}
        type={type}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function FarmerNameField({
  value, onChange, existing, currentId,
}: {
  value: string;
  onChange: (v: string) => void;
  existing: Farmer[];
  currentId?: string;
}) {
  const [focused, setFocused] = useState(false);
  const matches = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (q.length < 2) return [];
    return existing.filter((f) => f.id !== currentId && f.name.toLowerCase().includes(q)).slice(0, 6);
  }, [value, existing, currentId]);

  return (
    <div className="space-y-1.5 relative">
      <Label htmlFor="name">Farmer Name<span className="text-destructive"> *</span></Label>
      <Input id="name" required autoComplete="off" value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 150)}
        onChange={(e) => onChange(e.target.value)} />
      {focused && matches.length > 0 && (
        <div className="absolute z-50 left-0 right-0 top-full mt-1 rounded-xl border border-border bg-popover shadow-lg overflow-hidden">
          <div className="px-3 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/50">
            Existing farmers with a similar name
          </div>
          {matches.map((f) => (
            <div key={f.id} className="px-3 py-2 text-sm flex items-center justify-between gap-3">
              <span className="font-medium">{f.name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {f.mobile}{f.district ? ` · ${f.district}` : ""}
              </span>
            </div>
          ))}
          <div className="px-3 py-1.5 text-[11px] text-muted-foreground border-t border-border">
            Add an initial or village to keep this farmer distinguishable.
          </div>
        </div>
      )}
    </div>
  );
}

function FarmerFormDialog({
  value, onChange, onSubmit, busy, existing = [], draftRestored = false,
}: {
  existing?: Farmer[];
  value: FarmerDraft;
  onChange: (v: FarmerDraft) => void;
  onSubmit: () => void;
  busy: boolean;
  draftRestored?: boolean;
}) {
  const set = (k: keyof Farmer, v: string) => onChange({ ...value, [k]: v });
  const farms = value._farms ?? [];
  const setFarms = (rows: FarmRow[]) => onChange({ ...value, _farms: rows });
  const v = (k: keyof Farmer) => ((value as any)[k] ?? "") as string;

  return (
    <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{value.id ? "Edit Farmer" : "Add Farmer"}</DialogTitle>
        {draftRestored && (
          <p className="text-xs text-muted-foreground">
            Draft restored automatically.
          </p>
        )}
      </DialogHeader>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FarmerNameField value={v("name")} onChange={(x) => set("name", x)} existing={existing} currentId={value.id} />
          <FarmerField label="Mobile" name="mobile" required value={v("mobile")} onChange={(x) => set("mobile", x)} />
          <FarmerField label="WhatsApp Number" name="whatsapp" value={v("whatsapp")} onChange={(x) => set("whatsapp", x)} />
          <FarmerField
            label="Location"
            name="panchayat"
            value={v("panchayat")}
            onChange={(x) => set("panchayat", x)}
          />
          <FarmerField
            label="District"
            name="district"
            value={v("district")}
            onChange={(x) => set("district", x)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Address</Label>
          <Textarea rows={2} value={value.address ?? ""} onChange={(e) => set("address", e.target.value)} />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <FarmerField label="Bank Name" name="bank_name" value={v("bank_name")} onChange={(x) => set("bank_name", x)} />
          <FarmerField label="Account Number" name="account_number" value={v("account_number")} onChange={(x) => set("account_number", x)} />
          <FarmerField label="IFSC Code" name="ifsc_code" value={v("ifsc_code")} onChange={(x) => set("ifsc_code", x)} />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label>Default Rate per Kg (₹)<span className="text-destructive"> *</span></Label>
            <Input type="number" step="0.01" min="0" required value={value.default_rate_per_kg ?? 0}
              aria-invalid={value.default_rate_per_kg == null || Number(value.default_rate_per_kg) < 0}
              className={value.default_rate_per_kg == null || Number(value.default_rate_per_kg) < 0 ? "border-destructive" : ""}
              onChange={(e) => onChange({ ...value, default_rate_per_kg: e.target.value === "" ? null : Number(e.target.value) })} />
            <p className="text-[11px] text-muted-foreground">Required. Auto-fills the rate in Collection Entry.</p>
          </div>
        </div>

        {farms.length === 0 ? (
          <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
            <div>
              <Label>Previous Balance</Label>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                This farmer has no explicit farms, so this opening balance applies
                to the farmer's default farm/account.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-3">
              <div className="space-y-1.5">
                <Label>Previous Balance (₹)</Label>
                <Input
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 1200 or -300"
                  value={value.previous_balance ?? ""}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      previous_balance:
                        e.target.value as unknown as number,

                    })
                  }
                />

                <p className="text-[11px] text-muted-foreground">
                  Positive = amount the farmer owes.
                  Negative = farmer advance/credit.
                </p>

                {parseSignedAmount(value.previous_balance) < 0 && (
                  <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    Advance / extra money:{" "}
                    -{inr(
                      Math.abs(parseSignedAmount(value.previous_balance)),
                    )}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label>Balance Date</Label>
                <Input
                  type="date"
                  value={value.previous_balance_date ?? ""}
                  onChange={(e) =>
                    set(
                      "previous_balance_date",
                      e.target.value,
                    )
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label>Balance Note</Label>
                <Input
                  value={value.previous_balance_note ?? ""}
                  onChange={(e) =>
                    set(
                      "previous_balance_note",
                      e.target.value,
                    )
                  }
                  placeholder="Old register / opening balance"
                />
              </div>
            </div>

            {Number(value.previous_balance_paid ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground">
                Already paid against previous balance:{" "}
                {inr(
                  Number(
                    value.previous_balance_paid ?? 0,
                  ),
                )}
              </p>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
            <div className="text-sm font-semibold">
              Farm-wise opening balances enabled
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              This farmer has one or more farms. The farmer-level opening
              balance above is not used for those farms. Set the opening
              balance separately inside each farm below.
            </p>

            {parseSignedAmount(value.previous_balance) !== 0 && (
              <p className="mt-2 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                Existing farmer-level balance:{" "}
                {parseSignedAmount(value.previous_balance) < 0
                  ? `-${inr(
                      Math.abs(
                        Number(
                          value.previous_balance ?? 0,
                        ),
                      ),
                    )} adv.`
                  : inr(
                      Number(
                        value.previous_balance ?? 0,
                      ),
                    )}
                . Clear or migrate this old balance if it should no
                longer apply at farmer level.
              </p>
            )}
          </div>
        )}

        <div className="space-y-2 rounded-xl border border-border/60 p-3">
          <div className="flex items-center justify-between">
            <div>
              <Label>Farms</Label>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                For farmers with one or multiple farms, enter each farm's own opening balance
                here. Each farm can have a different balance, payment history, date and note.
                Leave the list empty to use the farmer-level opening balance above.
              </p>
            </div>
            <Button type="button" variant="outline" size="sm"
              onClick={() =>
                setFarms([
                  ...farms,
                  {
                    name: "",
                    location: "",
                    transportation_fee: DEFAULT_TRANSPORT_FEE,
                    opening_balance: 0,
                    opening_balance_paid: 0,
                    opening_balance_date: "",
                    opening_balance_note: "",
                  },
                ])
              }>
              <Plus className="size-3.5 mr-1" />Add Farm
            </Button>
          </div>
          <div className="space-y-2">
            {farms.map((f, i) => (
              <div
                key={i}
                className="rounded-xl border border-border/50 bg-background/20 p-3 space-y-3"
              >
                <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_130px_auto] gap-2 items-center">
                  <Input
                    placeholder="Farm name"
                    value={f.name}
                    onChange={(e) =>
                      setFarms(
                        farms.map((x, j) =>
                          j === i
                            ? { ...x, name: e.target.value }
                            : x,
                        ),
                      )
                    }
                  />

                  <Input
                    placeholder="Location"
                    value={f.location ?? ""}
                    onChange={(e) =>
                      setFarms(
                        farms.map((x, j) =>
                          j === i
                            ? { ...x, location: e.target.value }
                            : x,
                        ),
                      )
                    }
                  />

                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="₹ / kg"
                    value={f.transportation_fee ?? ""}
                    onChange={(e) =>
                      setFarms(
                        farms.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                transportation_fee:
                                  e.target.value === ""
                                    ? null
                                    : Number(e.target.value),
                              }
                            : x,
                        ),
                      )
                    }
                  />

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-destructive"
                    onClick={() =>
                      setFarms(
                        farms.filter((_, j) => j !== i),
                      )
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>

                <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <div>
                      <div className="text-sm font-semibold">
                        Opening Balance — {f.name || `Farm ${i + 1}`}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Separate opening balance for this farm.
                        Positive = amount owed; negative = farmer advance.
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <Label>Opening Balance (₹)</Label>
                      <Input
                        type="text"
                        inputMode="decimal"
                        placeholder="e.g. 1200 or -300"
                        value={f.opening_balance ?? ""}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) =>
                          setFarms(
                            farms.map((x, j) =>
                              j === i
                                ? {
                                    ...x,
                                    opening_balance:
                                      e.target.value,
                                  }
                                : x,
                            ),
                          )
                        }
                      />

                      <div className="text-[11px] text-muted-foreground">
                        Enter a positive amount if the farmer owes the company.
                        Enter a negative amount for an advance/credit.
                      </div>

                      {parseSignedAmount(f.opening_balance) < 0 && (
                        <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          Advance / credit:{" "}
                          -{inr(
                            Math.abs(parseSignedAmount(f.opening_balance)),
                          )}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label>Opening Balance Paid (₹)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={f.opening_balance_paid ?? 0}
                        onChange={(e) =>
                          setFarms(
                            farms.map((x, j) =>
                              j === i
                                ? {
                                    ...x,
                                    opening_balance_paid:
                                      e.target.value === ""
                                        ? 0
                                        : Math.max(
                                            0,
                                            Number(
                                              e.target.value,
                                            ),
                                          ),
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label>Opening Balance Date</Label>
                      <Input
                        type="date"
                        value={f.opening_balance_date ?? ""}
                        onChange={(e) =>
                          setFarms(
                            farms.map((x, j) =>
                              j === i
                                ? {
                                    ...x,
                                    opening_balance_date:
                                      e.target.value,
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                    </div>
                  </div>

                  <div className="mt-3">
                    <Label>Opening Balance Note</Label>
                    <Input
                      value={f.opening_balance_note ?? ""}
                      placeholder="Farm-wise old register / opening balance"
                      onChange={(e) =>
                        setFarms(
                          farms.map((x, j) =>
                            j === i
                              ? {
                                  ...x,
                                  opening_balance_note:
                                    e.target.value,
                                }
                              : x,
                          ),
                        )
                      }
                    />
                  </div>

                </div>
              </div>
            ))}
          </div>
        </div>


        <div className="space-y-1.5">
          <Label>Notes</Label>
          <Textarea rows={2} value={value.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </div>
        <DialogFooter className="gap-2">
          {draftRestored && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                if (typeof window !== "undefined") {
                  window.localStorage.removeItem(FARMER_DRAFT_KEY);
                }
                if (value.id) {
                  onChange({ ...value, _farms: value._farms ?? [] });
                } else {
                  onChange({ ...empty, _farms: [] });
                }
              }}
            >
              Discard Draft
            </Button>
          )}
          <Button type="submit" disabled={busy || !value._farmsLoaded}>
            {busy ? "Saving..." : "Save Farmer"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}