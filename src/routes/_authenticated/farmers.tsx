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
import { previousBalanceParts, settleParts } from "@/lib/payment-status";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-context";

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
};

type FarmRow = {
  id?: string;
  name: string;
  location: string | null;
  transportation_fee: number | null;
  opening_balance: number | string | null;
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

  /*
   * Farm-level opening balances.
   *
   * Rule:
   * - If a farmer has one or more explicit farms, opening balances are stored
   *   and calculated per farm.
   * - If a farmer has no explicit farms, the farmer-level previous_balance
   *   remains the opening balance.
   */
  const { data: farmBalances = [] } = useQuery({
    queryKey: ["farms", "opening-balances"],
    queryFn: async () => {
      const { data, error } = await (supabase.from("farms") as any)
        .select(
          "id,farmer_id,name,location,transportation_fee,opening_balance,opening_balance_paid,opening_balance_date,opening_balance_note",
        )
        .order("name");

      if (error) throw error;

      return (data ?? []) as Array<FarmRow & { farmer_id: string }>;
    },
  });

  const { data: stats = {} } = useQuery({
    queryKey: ["farmers", "stats", farmBalances, farmers],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("purchases")
        .select("farmer_id,net_weight,raw_qty_kg,gross_amount,amount_paid,pending_amount")
        .limit(5000);
      if (error) throw error;
      const acc: Record<string, { weight: number; earned: number; pending: number; advance: number }> = {};
      for (const r of (data ?? []) as any[]) {
        if (!r.farmer_id) continue;
        const s = (acc[r.farmer_id] ??= { weight: 0, earned: 0, pending: 0, advance: 0 });
        s.weight += Number(r.raw_qty_kg ?? r.net_weight ?? 0);
        s.earned += Number(r.gross_amount ?? 0);
        const parts = settleParts(r.gross_amount, r.amount_paid);
        s.pending += parts.pending;
        s.advance += parts.advance;
      }

      /*
       * Opening balance precedence:
       *
       * 1. Farmer has explicit farms -> sum each farm's opening balance.
       * 2. Farmer has no explicit farms -> use the farmer-level opening balance.
       *
       * This prevents one farmer's single opening balance from being applied
       * to every farm when the farmer owns multiple farms.
       */
      const farmsByFarmer = new Map<string, Array<FarmRow & { farmer_id: string }>>();

      for (const farm of farmBalances) {
        const list = farmsByFarmer.get(farm.farmer_id) ?? [];
        list.push(farm);
        farmsByFarmer.set(farm.farmer_id, list);
      }

      for (const farmer of farmers) {
        const explicitFarms = farmsByFarmer.get(farmer.id) ?? [];

        let openingPending = 0;
        let openingAdvance = 0;

        if (explicitFarms.length > 0) {
          for (const farm of explicitFarms) {
            const balance = Number(
              farm.opening_balance ?? 0,
            );

            if (balance < 0) {
              /*
               * Negative opening balance is a farm credit/advance.
               */
              openingAdvance += Math.abs(balance);
            } else {
              const paid = Math.max(
                0,
                Number(
                  farm.opening_balance_paid ?? 0,
                ),
              );

              openingPending +=
                Math.max(
                  0,
                  balance -
                    Math.min(
                      balance,
                      paid,
                    ),
                );
            }
          }
        } else {
          const p = previousBalanceParts(
            farmer.previous_balance,
            farmer.previous_balance_paid,
          );

          openingPending += p.due;
          openingAdvance += p.creditAvailable;
        }

        if (openingPending === 0 && openingAdvance === 0) continue;

        const s = (acc[farmer.id] ??= {
          weight: 0,
          earned: 0,
          pending: 0,
          advance: 0,
        });

        s.pending += openingPending;
        s.advance += openingAdvance;
      }

      return acc;
    },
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


  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, f) => {
        const s = (stats as any)[f.id];
        acc.weight += Number(s?.weight ?? 0);
        acc.earned += Number(s?.earned ?? 0);
        acc.pending += Number(s?.pending ?? 0);
        acc.advance += Number(s?.advance ?? 0);
        return acc;
      },
      { weight: 0, earned: 0, pending: 0, advance: 0 },
    );
  }, [filtered, stats]);

  const exportCsv = () => {
    if (!filtered.length) { toast.error("Nothing to export"); return; }
    const header = [
      "Name", "Mobile", "WhatsApp", "Location", "District", "Default Rate/Kg",
      "Bank", "Account Number", "IFSC",
      "Farmer Previous Balance", "Farmer Previous Balance Paid", "Farmer Previous Balance Pending", "Farmer Advance",
      "Farm Opening Balance Total", "Farm Opening Balance Paid", "Farm Opening Balance Pending", "Farm Advance",
      "Total Weight (kg)", "Total Earned", "Pending Balance", "Advance Balance"
    ];
    const rows = filtered.map((f) => {
      const s = (stats as any)[f.id];
      const pb = previousBalanceParts(f.previous_balance, f.previous_balance_paid);
      const farmerFarms = farmBalances.filter((farm) => farm.farmer_id === f.id);

      const previous = Number(f.previous_balance ?? 0);
      const previousPaid = pb.isCredit ? pb.creditUsed : pb.paid;
      const previousPending = pb.isCredit ? 0 : pb.due;
      const previousAdvance = pb.isCredit ? pb.creditAvailable : 0;

      const farmOpeningTotal = farmerFarms.reduce(
        (sum, farm) => sum + parseSignedAmount(farm.opening_balance),
        0,
      );

      const farmOpeningPaid = farmerFarms.reduce(
        (sum, farm) =>
          sum +
          Math.max(
            0,
            Number(farm.opening_balance_paid ?? 0),
          ),
        0,
      );

      let farmOpeningPending = 0;
      let farmAdvance = 0;
      for (const farm of farmerFarms) {
        const balance = parseSignedAmount(farm.opening_balance);
        const paid = Math.max(0, Number(farm.opening_balance_paid ?? 0));
        if (balance < 0) {
          farmAdvance += Math.abs(balance);
        } else {
          farmOpeningPending += Math.max(0, balance - Math.min(balance, paid));
        }
      }

      return [
        f.name,
        f.mobile,
        f.whatsapp ?? "",
        f.panchayat ?? "",
        f.district ?? "",
        f.default_rate_per_kg ?? "",
        f.bank_name ?? "",
        f.account_number ?? "",
        f.ifsc_code ?? "",
        previous.toFixed(2),
        previousPaid.toFixed(2),
        previousPending.toFixed(2),
        previousAdvance.toFixed(2),
        farmOpeningTotal.toFixed(2),
        farmOpeningPaid.toFixed(2),
        farmOpeningPending.toFixed(2),
        farmAdvance.toFixed(2),
        Number(s?.weight ?? 0).toFixed(2),
        Number(s?.earned ?? 0).toFixed(2),
        Number(s?.pending ?? 0).toFixed(2),
        Number(s?.advance ?? 0).toFixed(2),
      ];
    });
    rows.push(["TOTAL", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "",
      totals.weight.toFixed(2), totals.earned.toFixed(2), totals.pending.toFixed(2), totals.advance.toFixed(2)]);
    const csv = [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `farmers-${todayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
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
      // Strip empty strings for nullable fields
      Object.keys(clean).forEach((k) => {
        if ((clean as any)[k] === "") (clean as any)[k] = null;
      });
      clean.default_rate_per_kg = clean.default_rate_per_kg === null ? null : Number(clean.default_rate_per_kg);
      clean.collection_charge = clean.collection_charge === null ? null : Number(clean.collection_charge);
      // Negative = advance / extra money paid by the farmer (a credit).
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

      // Sync farms only after the edit form has successfully loaded the current farms.
      // This prevents a failed/unfinished farm load from deleting existing farms.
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

            /*
             * Farm-level opening balance.
             *
             * Positive = amount owed.
             * Negative = farmer credit/advance.
             */
            opening_balance:
              parseSignedAmount(
                f.opening_balance,
              ),

            opening_balance_paid:
              Math.max(
                0,
                Number(f.opening_balance_paid ?? 0),
              ),

            opening_balance_date:
              f.opening_balance_date || null,

            opening_balance_note:
              f.opening_balance_note || null,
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

      // When the farmer was created from Collection Entry,
      // return the user to the Collection Entry page after saving.
      if (openedFromSorting) {
        // Put the newly created farmer into the saved Sorting form draft
        // before returning to the Sorting page.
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
    // Never write the temporary empty farm list to localStorage while the real
    // farm data is still loading. That was causing existing farms to disappear.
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

    // Restore only a fully-hydrated edit draft. Older drafts without the
    // marker are ignored so they cannot overwrite the farms loaded from DB.
    const draft = readDraft();
    if (
      draft?.mode === "edit" &&
      draft.data.id === f.id &&
      draft.data._farmsLoaded === true
    ) {
      setEditing({ ...draft.data, _farmsLoaded: true });
      setDraftRestored(true);
    } else {
      setEditing(editData);
    }

    setFormHydrated(true);
  };

  // Restore an unsaved farmer draft after refresh/tab switch/minimize.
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
      // For edit drafts, farms must be reloaded from the database by openEdit.
      // Do not restore an edit draft here because it may contain an old/empty farm list.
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
        <Button variant="outline" onClick={exportCsv}><Download className="size-4 mr-1" />Export CSV</Button>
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
        <CardContent className="p-0 overflow-auto max-h-[70vh]">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left sticky top-0 z-30 backdrop-blur-md">
              <tr>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Name</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground">Mobile</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground">WhatsApp</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground">District</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Total Weight</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Previous Balance</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Total Earned</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Pending Balance</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Advance</th>
                <th className="px-4 py-3 text-[11px] uppercase font-semibold text-muted-foreground text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && (
                <tr><td colSpan={10} className="p-8 text-center text-muted-foreground">Loading...</td></tr>
              )}
              {!isLoading && filtered.length === 0 && (
                <tr><td colSpan={10} className="p-8 text-center text-muted-foreground">No farmers found.</td></tr>
              )}
              {filtered.map((f) => (
                <tr key={f.id} className="hover:bg-muted/30">
                  <td className="px-4 py-3 font-medium">{f.name}</td>
                  <td className="px-4 py-3 tabular-nums">{f.mobile}</td>
                  <td className="px-4 py-3 text-muted-foreground">{f.whatsapp ?? "—"}</td>
                  <td className="px-4 py-3 text-muted-foreground">{f.district ?? "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{kg((stats as any)[f.id]?.weight ?? 0)}</td>
                  
                  <td className="px-4 py-3 text-right tabular-nums">
                    {(() => {
                      const farmerFarms = farmBalances.filter(
                        (farm) => farm.farmer_id === f.id,
                      );

                      if (farmerFarms.length > 0) {
                        const farmNet = farmerFarms.reduce(
                          (sum, farm) => {
                            const balance = Number(
                              farm.opening_balance ?? 0,
                            );
                            const paid = Math.max(
                              0,
                              Number(
                                farm.opening_balance_paid ?? 0,
                              ),
                            );

                            if (balance < 0) {
                              return sum + balance;
                            }

                            return (
                              sum +
                              Math.max(
                                0,
                                balance -
                                  Math.min(
                                    balance,
                                    paid,
                                  ),
                              )
                            );
                          },
                          0,
                        );

                        const farmGross = farmerFarms.reduce(
                          (sum, farm) =>
                            sum +
                            Number(
                              farm.opening_balance ?? 0,
                            ),
                          0,
                        );

                        if (farmNet < 0) {
                          return (
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              -{inr(Math.abs(farmNet))} adv.
                            </span>
                          );
                        }

                        return (
                          <span title={`Farm opening balance total: ${inr(farmGross)}`}>
                            {inr(farmNet)}
                          </span>
                        );
                      }

                      const pb = previousBalanceParts(
                        f.previous_balance,
                        f.previous_balance_paid,
                      );

                      return pb.isCredit
                        ? (
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            -{inr(pb.creditAvailable)} adv.
                          </span>
                        )
                        : inr(pb.due);
                    })()}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr((stats as any)[f.id]?.earned ?? 0)}</td>

                  <td
                    className={`px-4 py-3 text-right tabular-nums font-medium ${
                      Number((stats as any)[f.id]?.pending ?? 0) < 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : Number((stats as any)[f.id]?.pending ?? 0) > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                    }`}
                  >
                    {Number((stats as any)[f.id]?.pending ?? 0) < 0
                      ? `-${inr(Math.abs(Number((stats as any)[f.id]?.pending ?? 0)))} adv.`
                      : inr(Number((stats as any)[f.id]?.pending ?? 0))}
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
              <tfoot className="bg-muted/40 border-t border-border">
                <tr className="font-semibold">
                  <td className="px-4 py-3" colSpan={4}>Total ({filtered.length} farmers)</td>
                  <td className="px-4 py-3 text-right tabular-nums">{kg(totals.weight)}</td>
                  
                  <td className="px-4 py-3 text-right tabular-nums">
                    {inr(
                      filtered.reduce((sum, f) => {
                        const farmerFarms = farmBalances.filter(
                          (farm) => farm.farmer_id === f.id,
                        );

                        if (farmerFarms.length > 0) {
                          return (
                            sum +
                            farmerFarms.reduce(
                              (farmSum, farm) => {
                                const balance = Number(
                                  farm.opening_balance ?? 0,
                                );
                                const paid = Math.max(
                                  0,
                                  Number(
                                    farm.opening_balance_paid ?? 0,
                                  ),
                                );

                                if (balance < 0) {
                                  return farmSum + balance;
                                }

                                return (
                                  farmSum +
                                  Math.max(
                                    0,
                                    balance -
                                      Math.min(
                                        balance,
                                        paid,
                                      ),
                                  )
                                );
                              },
                              0,
                            )
                          );
                        }

                        const pb = previousBalanceParts(
                          f.previous_balance,
                          f.previous_balance_paid,
                        );

                        return (
                          sum +
                          pb.due -
                          pb.creditAvailable
                        );
                      }, 0),
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr(totals.earned)}</td>

                  <td
                    className={`px-4 py-3 text-right tabular-nums ${
                      totals.pending < 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : totals.pending > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                    }`}
                  >
                    {totals.pending < 0
                      ? `-${inr(Math.abs(totals.pending))} adv.`
                      : inr(totals.pending)}
                  </td>
                  <td className="px-4 py-3" />
                </tr>
              </tfoot>
            )}
          </table>
        </CardContent>
      </Card>

      <Dialog open={!!profileFarmer} onOpenChange={(o) => !o && setProfileFarmer(null)}>
        {profileFarmer && <FarmerProfileDialog farmer={profileFarmer} />}
      </Dialog>
    </div>
  );
}

function FarmerProfileDialog({ farmer }: { farmer: Farmer }) {
  const { data, isLoading } = useQuery({
    queryKey: ["farmer-profile", farmer.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("purchases")
        .select("id, purchase_date, net_weight, rate, final_amount, product:products(name)")
        .eq("farmer_id", farmer.id)
        .order("purchase_date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as unknown as Array<{
        id: string; purchase_date: string; net_weight: number; rate: number; final_amount: number;
        product: { name: string } | null;
      }>;
    },
  });

  const stats = useMemo(() => {
    const rows = data ?? [];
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
    return { count: rows.length, totalWeight, totalAmount, avgRate, favourite, latest: rows[0] ?? null };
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
          {Number(farmer.previous_balance ?? 0) > 0 && (
            <div><span className="text-foreground font-medium">Previous Balance:</span>{" "}
              {inr(previousBalanceParts(farmer.previous_balance, farmer.previous_balance_paid).due)}
            </div>
          )}
          {Number(farmer.previous_balance ?? 0) < 0 && (
            <div className="text-emerald-600 dark:text-emerald-400">
              <span className="font-medium">Advance (extra paid):</span>{" "}
              {inr(previousBalanceParts(farmer.previous_balance, farmer.previous_balance_paid).creditAvailable)}
            </div>
          )}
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
                  <thead className="bg-muted/40 text-left sticky top-0 z-30 backdrop-blur-md">
                    <tr>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground">Date</th>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground">Product</th>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground text-right">Weight</th>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground text-right">Rate</th>
                      <th className="px-3 py-2 text-[11px] uppercase font-semibold text-muted-foreground text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(data ?? []).slice(0, 10).map((r) => (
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

// Field component defined OUTSIDE the dialog body so re-renders don't remount
// each input (which was causing focus loss on every keystroke).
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

/**
 * Name input with a live list of already-registered farmers whose name starts
 * with what is being typed — many farmers share a name + initials, so the
 * operator can see the duplicates (with mobile + district) before saving.
 */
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

                  {parseSignedAmount(f.opening_balance) > 0 && (
                    <div className="mt-2 text-[11px] text-muted-foreground">
                      Farm pending:{" "}
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {inr(
                          Math.max(
                            0,
                            Number(
                              f.opening_balance ?? 0,
                            ) -
                              Math.min(
                                Number(
                                  f.opening_balance ?? 0,
                                ),
                                Math.max(
                                  0,
                                  Number(
                                    f.opening_balance_paid ??
                                      0,
                                  ),
                                ),
                              ),
                          ),
                        )}
                      </span>
                    </div>
                  )}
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
