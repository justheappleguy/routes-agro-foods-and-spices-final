import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Save, MessageCircle, Eye, Lock } from "lucide-react";
import { toast } from "sonner";
import { kg, fmtDate, fmtTime, todayIso } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";
import { openWhatsApp } from "@/lib/whatsapp";
import { StatusBadge, computeCollectionStatus, dispatchStateOf, dispatchDatesLabel } from "@/lib/order-status";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { ConfirmSave } from "@/components/ui/confirm-save";
const buildDryingWhatsAppMessage = ({
  farmerName,
  farmName,
  receivingDate,
  rawQty,
  dryQty,
  ratio,
}: {
  farmerName: string;
  farmName?: string | null;
  receivingDate: string;
  rawQty: string;
  dryQty: string;
  ratio: string;
}) =>
  `Dear ${farmerName},${farmName?.trim() ? `\n\nFarm Name: ${farmName.trim()}` : ""}
Receiving Date: ${receivingDate}
Raw Qty: ${rawQty}
Dry Qty: ${dryQty}
Ratio (Raw: Dry:): ${ratio}
Thank you,
Routes Agro Foods and Spices`;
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

type ScrollPositionSnapshot = {
  windowX: number;
  windowY: number;
  tableTop: number;
  tableLeft: number;
  rowId: string;
  rowTop: number | null;
};
/**
 * Returns exactly one calendar day after an HTML date value.
 *
 * Important: do NOT use new Date(isoDate) or local-time arithmetic here.
 * Date inputs are calendar dates, not timestamps. Parsing through UTC keeps
 * the result stable across India/UTC/browser timezone differences.
 *
 * Accepts:
 *   YYYY-MM-DD
 *   YYYY-MM-DDTHH:mm:ss... (defensive support for database values)
 */
const addOneDayIso = (dateValue: string | null | undefined): string => {
  if (!dateValue) return "";
  const match = String(dateValue).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return "";
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  // Reject impossible dates such as 2026-02-31.
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "";
  }
  date.setUTCDate(date.getUTCDate() + 1);
  return [
    date.getUTCFullYear().toString().padStart(4, "0"),
    (date.getUTCMonth() + 1).toString().padStart(2, "0"),
    date.getUTCDate().toString().padStart(2, "0"),
  ].join("-");
};

/**
 * Format ratios consistently for live edits, saved rows and WhatsApp messages.
 * Adding Number.EPSILON before rounding avoids values such as 6.255 being
 * displayed as 6.25 because of JavaScript floating-point representation.
 */
const formatRatio = (value: number | string | null | undefined): string => {
  if (value === null || value === undefined || value === "") return "—";
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return "—";
  return (Math.round((numericValue + Number.EPSILON) * 100) / 100).toFixed(2);
};

function DryingPage() {
  const qc = useQueryClient();
  const { isAdmin, canWrite } = useAuth();
  const [editing, setEditing] = useState<Row | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [draftRestored, setDraftRestored] = useState(false);

  // Keep the edited row in the same list slot and at the same screen position
  // while its inline editor collapses and React Query refreshes the table.
  const tableViewportRef = useRef<HTMLDivElement | null>(null);
  const rowElementsRef = useRef(new Map<string, HTMLTableRowElement>());
  const pendingRowPositionRef = useRef<{ id: string; top: number } | null>(null);
  const pendingSaveScrollRef = useRef<ScrollPositionSnapshot | null>(null);

  // A save must not cause the edited row to jump because a refreshed server
  // response arrives in a slightly different order. Keep the pre-save order for
  // this mounted table; newly arrived rows are appended in server order.
  const [preservedRowOrder, setPreservedRowOrder] = useState<string[] | null>(null);

  const captureSaveScrollPosition = (rowId: string) => {
    if (typeof window === "undefined") return;
    const viewport = tableViewportRef.current;
    const row = rowElementsRef.current.get(rowId);
    pendingSaveScrollRef.current = {
      windowX: window.scrollX,
      windowY: window.scrollY,
      tableTop: viewport?.scrollTop ?? 0,
      tableLeft: viewport?.scrollLeft ?? 0,
      rowId,
      rowTop: row ? row.getBoundingClientRect().top : null,
    };
  };

  const restoreSaveScrollPosition = () => {
    const snapshot = pendingSaveScrollRef.current;
    if (!snapshot || typeof window === "undefined") return;

    window.scrollTo({ left: snapshot.windowX, top: snapshot.windowY, behavior: "auto" });
    const viewport = tableViewportRef.current;
    if (viewport) {
      viewport.scrollTop = snapshot.tableTop;
      viewport.scrollLeft = snapshot.tableLeft;
    }

    // Restoring fixed scroll offsets alone is not enough when a row collapses
    // or its surrounding DOM is re-rendered. Re-anchor the actual saved row.
    if (snapshot.rowTop !== null) {
      const row = rowElementsRef.current.get(snapshot.rowId);
      if (row) {
        const delta = row.getBoundingClientRect().top - snapshot.rowTop;
        if (Math.abs(delta) > 0.5) {
          let remainingDelta = delta;

          if (viewport) {
            const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
            const nextTableTop = Math.max(0, Math.min(maxScrollTop, snapshot.tableTop + delta));
            const tableAdjustment = nextTableTop - snapshot.tableTop;
            viewport.scrollTop = nextTableTop;
            remainingDelta -= tableAdjustment;
          }

          if (Math.abs(remainingDelta) > 0.5) {
            window.scrollTo({
              left: snapshot.windowX,
              top: Math.max(0, snapshot.windowY + remainingDelta),
              behavior: "auto",
            });
          }
        }
      }
    }
  };

  const scheduleSaveScrollRestore = () => {
    if (typeof window === "undefined" || !pendingSaveScrollRef.current) return;
    const restoreOnNextPaint = () => {
      restoreSaveScrollPosition();
      window.requestAnimationFrame(() => {
        restoreSaveScrollPosition();
        window.requestAnimationFrame(() => {
          restoreSaveScrollPosition();
          pendingSaveScrollRef.current = null;
        });
      });
    };
    restoreOnNextPaint();
  };

  const preserveRowPosition = (rowId: string) => {
    const rowElement = rowElementsRef.current.get(rowId);
    if (!rowElement) return;

    pendingRowPositionRef.current = {
      id: rowId,
      top: rowElement.getBoundingClientRect().top,
    };
  };

  useLayoutEffect(() => {
    const pending = pendingRowPositionRef.current;
    if (!pending || pending.id !== editing?.id) return;

    const viewport = tableViewportRef.current;
    const rowElement = rowElementsRef.current.get(pending.id);
    if (viewport && rowElement) {
      const currentTop = rowElement.getBoundingClientRect().top;
      const difference = currentTop - pending.top;
      if (Math.abs(difference) > 0.5) {
        viewport.scrollTop += difference;
      }
    }

    pendingRowPositionRef.current = null;
  }, [editing?.id]);

  // When Save closes the inline editor, restore the exact position the user
  // was viewing. The same restoration is repeated after the refreshed rows
  // have rendered (see the mutation success handler below).
  useLayoutEffect(() => {
    if (editing) return;
    restoreSaveScrollPosition();
  }, [editing?.id]);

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
      // Supabase/PostgREST responses are capped. Fetch all records in batches
      // so older collections remain available, not just the newest 200.
      const batchSize = 1000;
      const allRows: Row[] = [];

      for (let from = 0; ; from += batchSize) {
        const to = from + batchSize - 1;
        const { data, error } = await db.from("purchases")
          .select("id, order_no, receipt_no, purchase_date, raw_qty_kg, bags, sacks_count, dryer_no, drying_date, drying_time, polishing_date, polishing_time, dry_qty_kg, dry_sacks_count, total_sacks_used, drying_ratio, dispatch_status, collection_status, dispatched_qty_kg, dispatch_date, updated_at, farm_name_snapshot, farm:farms(name), farmer:farmers(name,mobile)")
          .order("purchase_date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to);

        if (error) throw error;
        const batch = (data ?? []) as unknown as Row[];
        allRows.push(...batch);
        if (batch.length < batchSize) break;
      }

      return allRows;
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
  const orderedRows = useMemo(() => {
    if (!preservedRowOrder?.length) return rows;

    const rank = new Map<string, number>(preservedRowOrder.map((id, index) => [id, index] as const));
    return [...rows].sort((a, b) => {
      const aRank = rank.get(a.id);
      const bRank = rank.get(b.id);
      if (aRank !== undefined && bRank !== undefined) return aRank - bRank;
      if (aRank !== undefined) return -1;
      if (bRank !== undefined) return 1;
      return 0; // Keep the server order among rows added after the snapshot.
    });
  }, [rows, preservedRowOrder]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return orderedRows;
    return orderedRows.filter((r) => {
      const searchableValues = [
        r.farmer?.name,
        r.farmer?.mobile,
        r.farm_name_snapshot,
        r.farm?.name,
        r.order_no,
        r.receipt_no,
        r.dryer_no,
      ];
      return searchableValues.some((value) =>
        String(value ?? "").trim().toLowerCase().includes(s),
      );
    });
  }, [orderedRows, q]);

  // Display records in manageable pages while searching the full loaded dataset.
  const pageSize = 100;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleRows = useMemo(
    () => filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize),
    [filtered, currentPage, pageSize],
  );

  useEffect(() => {
    setPage(0);
  }, [q]);

  useEffect(() => {
    if (page !== currentPage) setPage(currentPage);
  }, [page, currentPage]);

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
    preserveRowPosition(r.id);
    setEditing(r);
    resetFormFromEditing(r);
  };
  const resetFormFromEditing = (row: Row) => {
    const defaultDryingDate = row.drying_date ?? row.purchase_date ?? "";
    const defaultPolishingDate = row.polishing_date ?? (defaultDryingDate ? addOneDayIso(defaultDryingDate) : "");
    setForm({
      raw_qty_kg: row.raw_qty_kg?.toString() ?? "",
      sacks_count: row.sacks_count?.toString() ?? "",
      dryer_no: row.dryer_no ?? "",
      drying_date: defaultDryingDate,
      drying_time: row.drying_time ?? "",
      polishing_date: defaultPolishingDate,
      polishing_time: row.polishing_time ?? "",
      dry_qty_kg: row.dry_qty_kg?.toString() ?? "",
      dry_sacks_count: row.dry_sacks_count?.toString() ?? "",
      raw_bags: (row.bags ?? row.sacks_count)?.toString() ?? "",
    });
  };
  const handleDryingDateChange = (value: string) => {
    const nextPolishingDate = addOneDayIso(value);
    setForm((current) => ({
      ...current,
      drying_date: value,
      polishing_date: nextPolishingDate,
    }));
  };
  const handlePolishingDateChange = (value: string) => {
    setForm((current) => ({
      ...current,
      polishing_date: value,
    }));
  };
  const save = useMutation({
    mutationFn: async () => {
      if (!editing) return;
      if (!form.drying_date) throw new Error("Drying Date is required");
      if (!form.polishing_date) throw new Error("Polishing Date is required");
      const dryQty = Number(form.dry_qty_kg);
      if (!Number.isFinite(dryQty) || dryQty <= 0) throw new Error("Dry Quantity (kg) is required");
      const drySacks = Number(form.dry_sacks_count);
      if (!Number.isFinite(drySacks) || drySacks < 0) throw new Error("Total Number of Sacks Used cannot be negative");

      // Capture the actual row anchor and its original list order before Save.
      // This applies to both Save and Save & Send.
      captureSaveScrollPosition(editing.id);
      setPreservedRowOrder(rows.map((row) => row.id));

      const payload = {
        raw_qty_kg: form.raw_qty_kg ? Number(form.raw_qty_kg) : null,
        sacks_count: form.sacks_count ? Number(form.sacks_count) : null,
        dryer_no: form.dryer_no || null,
        drying_date: form.drying_date || null,
        drying_time: form.drying_time || null,
        polishing_date: form.polishing_date || null,
        polishing_time: form.polishing_time || null,
        dry_qty_kg: dryQty,
        dry_sacks_count: drySacks,
        total_sacks_used: drySacks,
        drying_ratio: dryingRatio,
        collection_status: "process_completed",
      };
      const { error } = await db.from("purchases").update(payload).eq("id", editing.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Drying record saved");
      clearDryingDraft();
      setEditing(null);
      setForm({ ...emptyForm });
      setDraftRestored(false);

      // Wait for the existing dependent queries to refresh, then restore the
      // saved scroll offsets once the updated table has been rendered.
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["purchases"] }),
        qc.invalidateQueries({ queryKey: ["dashboard"] }),
        qc.invalidateQueries({ queryKey: ["sacks"] }),
      ]);
      scheduleSaveScrollRestore();
    },
    onError: (e: any) => {
      pendingSaveScrollRef.current = null;
      setPreservedRowOrder(null);
      toast.error(e.message);
    },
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
    // Restore the draft values and preserve the existing editable polishing date.
    // When a draft has no polishing date, default it to one day after drying.
    const restoredDryingDate = draft.form.drying_date || row.drying_date || row.purchase_date || "";
    // Restore the draft values exactly as saved. When the draft has no
    // polishing date, retain the existing one-day-after-drying default.
    const restoredForm = {
      ...draft.form,
      drying_date: restoredDryingDate,
      polishing_date: draft.form.polishing_date || (restoredDryingDate ? addOneDayIso(restoredDryingDate) : ""),
    };
    setForm(restoredForm);
    setDraftRestored(true);
  }, [rows, isLoading, editing, isAdmin]);
  // The selected collection is edited directly in its table row.
  // Clicking Complete/Edit enables the process fields for that row only.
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
      className={`px-3 py-3 text-[11px] uppercase font-semibold text-muted-foreground whitespace-nowrap bg-muted border-b border-border shadow-sm ${
        right ? "text-right" : ""
      } ${sticky ? "z-50" : "z-40"}`}
      style={{
        position: "sticky",
        top: 0,
        left: sticky ? stickyLeft : undefined,
        width: sticky ? stickyWidth : undefined,
        minWidth: sticky ? stickyWidth : undefined,
        maxWidth: sticky ? stickyWidth : undefined,
        ...(sticky ? { boxShadow: "2px 0 8px rgba(0,0,0,0.08)" } : {})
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
      {editing && draftRestored && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/20 bg-brand/5 px-4 py-3 text-xs text-muted-foreground">
          <span>Draft restored automatically. The selected row is now editable inline.</span>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() => {
              clearDryingDraft();
              setDraftRestored(false);
              resetFormFromEditing(editing);
            }}
          >
            Discard Draft
          </Button>
        </div>
      )}
      <Card>
        <CardContent className="p-0">
          <div
            ref={tableViewportRef}
            className="w-full max-w-full overflow-auto overscroll-x-contain touch-auto max-h-[70vh]"
            style={{ overflowAnchor: "none", WebkitOverflowScrolling: "touch" }}
          >
          <table className="w-full min-w-[1250px] text-xs relative border-collapse [&_th]:border [&_td]:border [&_th]:border-border [&_td]:border-border [&_th]:px-1.5 [&_td]:px-1.5 [&_th]:py-2 [&_td]:py-2 [&_th]:align-middle [&_td]:align-middle">
            <thead className="text-left sticky top-0 z-40 shadow-sm">
              <tr className="bg-muted">
                <H>Order #</H>
                <H sticky stickyLeft="0px" stickyWidth="96px">Date</H>
                <H>Farmer</H>
                <H right sticky stickyLeft="96px" stickyWidth="90px">Raw Qty</H>
                <H right>Bags (Raw)</H><H>Dryer No.</H>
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
              {visibleRows.map((r) => {
                const dispatched = dispatchStateOf(r) === "dispatched";
                const remaining = Math.max(0, Number(r.dry_qty_kg ?? 0) - Number(r.dispatched_qty_kg ?? 0));
                const collectionStatus = computeCollectionStatus(r);
                  const isEditing = editing?.id === r.id;
                const displayedStatus = collectionStatus === "partially_dispatched"
                  ? "partially_dispatched"
                  : godownPurchaseIds?.has(r.id) && remaining > 0
                    ? "in_godown"
                    : collectionStatus === "in_process" && r.dry_qty_kg != null
                      ? "process_completed"
                      : collectionStatus;
                return (
                  <tr
                    key={r.id}
                    ref={(element) => {
                      if (element) rowElementsRef.current.set(r.id, element);
                      else rowElementsRef.current.delete(r.id);
                    }}
                    className="group hover:bg-muted/30"
                  >
                    <td className="px-3 py-3 tabular-nums font-mono text-xs">{r.order_no ?? r.receipt_no ?? "—"}</td>
                    <td
                      className="sticky z-20 w-[96px] min-w-[96px] max-w-[96px] px-3 py-3 whitespace-nowrap bg-card/95 backdrop-blur-sm shadow-[2px_0_8px_rgba(0,0,0,0.06)]"
                      style={{ left: "0px" }}
                    >
                      <div>{fmtDate(r.purchase_date)}</div>
                      {dispatchDatesLabel(r) !== "—" && (
                        <div className="text-[10px] text-muted-foreground">collected {dispatchDatesLabel(r, " + ")}</div>
                      )}
                      {r.updated_at && <div className="text-[10px] text-muted-foreground">edited {timeAgo(r.updated_at)}</div>}
                    </td>
                    <td className="px-1.5 py-2 font-medium break-words">
                      <div>{r.farmer?.name ?? "—"}</div>
                      {(r.farm_name_snapshot ?? r.farm?.name) && (
                        <div className="text-[11px] font-normal text-muted-foreground">
                          {r.farm_name_snapshot ?? r.farm?.name}
                        </div>
                      )}
                    </td>
                    <td
                      className="sticky z-20 w-[90px] min-w-[90px] max-w-[90px] px-3 py-3 text-right tabular-nums bg-card/95 backdrop-blur-sm shadow-[2px_0_8px_rgba(0,0,0,0.06)]"
                      style={{ left: "96px" }}
                    >
                      {r.raw_qty_kg != null ? kg(r.raw_qty_kg) : "—"}
                    </td>
                     <td className="px-3 py-3 text-right tabular-nums">
  {r.bags ?? r.sacks_count ?? "—"}
</td>
                    <td className="px-3 py-2 min-w-[120px]">
                      {isEditing ? (
                        <Input
                          value={form.dryer_no}
                          placeholder="Enter dryer no."
                          className="h-9 rounded-lg bg-background/60 tabular-nums"
                          onChange={(e) => setF("dryer_no", e.target.value)}
                          aria-label={`Dryer No. for ${r.farmer?.name ?? "collection"}`}
                        />
                      ) : (
                        <span className="tabular-nums">{r.dryer_no ?? "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 min-w-[120px]">
                      {isEditing ? (
                        <div className="flex flex-col gap-1.5">
                          <Input
                            type="date"
                            max={todayIso()}
                            required
                            value={form.drying_date}
                            onChange={(e) => handleDryingDateChange(e.target.value)}
                            aria-label={`Drying Date for ${r.farmer?.name ?? "collection"}`}
                            className={!form.drying_date ? "border-destructive" : ""}
                          />
                          <Input
                            type="time"
                            value={form.drying_time}
                            onChange={(e) => setF("drying_time", e.target.value)}
                            aria-label={`Drying Time for ${r.farmer?.name ?? "collection"}`}
                          />
                        </div>
                      ) : (
                        <span className="whitespace-nowrap">
                          {r.drying_date ? `${fmtDate(r.drying_date)}${r.drying_time ? ` · ${fmtTime(r.drying_time)}` : ""}` : "—"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 min-w-[120px]">
                      {isEditing ? (
                        <div className="flex flex-col gap-1.5">
                          <Input
                            type="date"
                            required
                            value={form.polishing_date}
                            onChange={(e) => handlePolishingDateChange(e.target.value)}
                            aria-label={`Polishing Date for ${r.farmer?.name ?? "collection"}`}
                            className={!form.polishing_date ? "border-destructive" : ""}
                          />
                          <Input
                            type="time"
                            value={form.polishing_time}
                            onChange={(e) => setF("polishing_time", e.target.value)}
                            aria-label={`Polishing Time for ${r.farmer?.name ?? "collection"}`}
                          />
                        </div>
                      ) : (
                        <span className="whitespace-nowrap">
                          {r.polishing_date ? `${fmtDate(r.polishing_date)}${r.polishing_time ? ` · ${fmtTime(r.polishing_time)}` : ""}` : "—"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 min-w-[105px]">
                      {isEditing ? (
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={form.dry_qty_kg}
                          onChange={(e) => setF("dry_qty_kg", e.target.value)}
                          aria-invalid={!form.dry_qty_kg || Number(form.dry_qty_kg) <= 0}
                          className={!form.dry_qty_kg || Number(form.dry_qty_kg) <= 0 ? "border-destructive tabular-nums" : "tabular-nums"}
                        />
                      ) : (
                        <span className="text-right tabular-nums block">{r.dry_qty_kg != null ? kg(r.dry_qty_kg) : "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 min-w-[90px]">
                      {isEditing ? (
                        <Input
                          type="number"
                          min="0"
                          required
                          value={form.dry_sacks_count}
                          onChange={(e) => setF("dry_sacks_count", e.target.value)}
                          aria-invalid={form.dry_sacks_count === "" || Number(form.dry_sacks_count) < 0}
                          className={form.dry_sacks_count === "" || Number(form.dry_sacks_count) < 0 ? "border-destructive tabular-nums" : "tabular-nums"}
                        />
                      ) : (
                        <span className="text-right tabular-nums block">{r.dry_sacks_count ?? "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 min-w-[78px] text-right tabular-nums">
                      {isEditing
                        ? formatRatio(dryingRatio)
                        : formatRatio(r.drying_ratio)}
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge status={displayedStatus} kind="collection" />
                      {displayedStatus === "partially_dispatched" && (
                        <div className="text-[10px] text-muted-foreground tabular-nums mt-1">Left {kg(remaining)}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {canWrite && (
                        dispatched && !isAdmin ? (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Lock className="size-3" />Locked
                          </span>
                        ) : isEditing ? (
                          <div className="flex flex-wrap justify-end items-center gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              type="button"
                              onClick={() => {
                                clearDryingDraft();
                                setDraftRestored(false);
                                setEditing(null);
                                setForm({ ...emptyForm });
                              }}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              type="button"
                              onClick={() => {
                                const msg = buildDryingWhatsAppMessage({
                                  farmerName: r.farmer?.name ?? "",
                                  farmName: r.farm_name_snapshot ?? r.farm?.name ?? null,
                                  receivingDate: fmtDate(r.purchase_date),
                                  rawQty: Number(form.raw_qty_kg || 0).toFixed(2),
                                  dryQty: Number(form.dry_qty_kg || 0).toFixed(2),
                                  ratio: formatRatio(dryingRatio),
                                });
                                window.alert(msg);
                              }}
                            >
                              <Eye className="size-4 mr-1.5" />Preview
                            </Button>
                            <ConfirmSave
                              variant="outline"
                              disabled={save.isPending}
                              title="Save drying & send WhatsApp?"
                              description="Please confirm the drying & polishing details before saving. This will mark the collection as Process Completed and open WhatsApp."
                              trigger={<><MessageCircle className="size-4 mr-1.5" />Save & Send</>}
                              onConfirm={async () => {
                                try {
                                  await save.mutateAsync();
                                  const phone = r.farmer?.mobile ?? "";
                                  const msg = buildDryingWhatsAppMessage({
                                    farmerName: r.farmer?.name ?? "",
                                    farmName: r.farm_name_snapshot ?? r.farm?.name ?? null,
                                    receivingDate: fmtDate(r.purchase_date),
                                    rawQty: Number(form.raw_qty_kg || 0).toFixed(2),
                                    dryQty: Number(form.dry_qty_kg || 0).toFixed(2),
                                    ratio: formatRatio(dryingRatio),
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
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEdit(r)}
                            disabled={!!editing && editing.id !== r.id}
                          >
                            {r.dry_qty_kg != null ? "Edit" : "Complete"}
                          </Button>
                        )
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
            <div className="text-xs text-muted-foreground tabular-nums">
              {filtered.length === 0
                ? "No records"
                : `Showing ${currentPage * pageSize + 1}–${Math.min((currentPage + 1) * pageSize, filtered.length)} of ${filtered.length} records`}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={currentPage === 0 || isLoading}
                onClick={() => setPage(0)}
              >
                First
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={currentPage === 0 || isLoading}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                Previous
              </Button>
              <span className="px-1 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                Page {currentPage + 1} of {pageCount}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={currentPage >= pageCount - 1 || isLoading}
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
              >
                Next
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={currentPage >= pageCount - 1 || isLoading}
                onClick={() => setPage(pageCount - 1)}
              >
                Last
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

