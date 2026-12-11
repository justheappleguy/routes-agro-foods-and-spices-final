/** Monetary calculations shared by the UI and server. All allocation math uses paise. */
export const paise = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const MODULES = ["collection", "warehouse", "grading", "sorting", "previous_balance"] as const;
export type PaymentModule = typeof MODULES[number];
export function moduleFor(source: string): PaymentModule | undefined {
  if (source === "godown") return "warehouse";
  if (source === "drying") return "collection";
  return MODULES.find(m => m === source);
}
export type AllocationBill = { id: string; source: string; date?: string | null; total: number; paid: number };
export function modulePlan<T extends AllocationBill>(rows: T[], selected: PaymentModule[], amount: number, cutoff: string) {
  const eligible = rows.map(row => ({ row, module: moduleFor(row.source), due: Math.max(0, paise(row.total) - Math.max(0, paise(row.paid))) }))
    .filter(r => r.module && r.due > 0 && (!r.row.date || String(r.row.date).slice(0, 10) <= cutoff));
  const totals = MODULES.map(module => ({ module, due: eligible.filter(r => r.module === module).reduce((sum, r) => sum + r.due, 0) }));
  // Largest outstanding module first; Collection wins ties. Oldest bill first within a module.
  const order = [...totals].sort((a, b) => b.due - a.due || MODULES.indexOf(a.module) - MODULES.indexOf(b.module));
  const chosen = order.filter(m => !selected.length || selected.includes(m.module));
  let remaining = Math.max(0, paise(amount));
  const allocations: { row: T; amount: number }[] = [];
  for (const {module} of chosen) {
    const bills = eligible.filter(r => r.module === module).sort((a,b) => String(a.row.date ?? "").localeCompare(String(b.row.date ?? "")) || String(a.row.id).localeCompare(String(b.row.id)));
    for (const bill of bills) {
      const take = Math.min(remaining, bill.due);
      if (take > 0) allocations.push({row:bill.row, amount:take/100});
      remaining -= take;
    }
  }
  return { totals: totals.map(t => ({module:t.module,due:t.due/100})), allocations, remaining: remaining/100, selectedDue: chosen.reduce((s,m)=>s+m.due,0)/100 };
}

type Opening = { original?: unknown; current?: unknown; used?: unknown };
/** Only a currently negative opening balance is credit. Original is a cap, not a fresh grant.
 * A legacy used counter and persisted offsets may overlap; reserve both until reconciled.
 */
export function openingCredit(position: Opening): number {
  const current = Math.max(0, -paise(position.current));
  const original = position.original == null ? current : Math.max(0, -paise(position.original));
  return Math.min(current, Math.max(0, original - Math.max(0, paise(position.used))));
}
export type LedgerEvidence = { direction?: unknown; farmer_id?: unknown; payment_date?: unknown; amount?: unknown; notes?: unknown; reference_no?: unknown; farm_id?: unknown };
function allocationEvidence(row: LedgerEvidence) {
  if (row.direction !== "out" || !row.farmer_id) return null;
  const notes = String(row.notes ?? "");
  const marker = ["ROUTES_PAYMENT_ALLOCATION_V1:", "ROUTES_FARMER_SUMMARY_PAYMENT_V1:"].find(m => notes.includes(m));
  if (!marker) return null;
  try {
    const data = JSON.parse(notes.slice(notes.indexOf(marker) + marker.length).trim());
    if (!Array.isArray(data.allocations) || String(data.farmer_id) !== String(row.farmer_id)) return null;
    return data as {allocations: {source?: string; id?: string; farmer_id?: string; farm_id?: string; amount?: number}[]; advanceAmount?: number; mode?: string};
  } catch { return null; }
}
export function verifiedSurplus(row: LedgerEvidence, cutoff: string): number {
  if (!row.payment_date || String(row.payment_date).slice(0,10) > cutoff) return 0;
  const data = allocationEvidence(row);
  if (!data || !["farmer_summary", "single"].includes(String(data.mode))) return 0;
  if (data.allocations.some(a => !a.id || !moduleFor(String(a.source)) || paise(a.amount) <= 0 || String(a.farmer_id ?? row.farmer_id) !== String(row.farmer_id))) return 0;
  const used = data.allocations.reduce((s,a)=>s+paise(a.amount),0);
  const extra = Math.max(0,paise(data.advanceAmount));
  return used + extra === paise(row.amount) ? extra : 0;
}
export function unusedAdvance(positions: Opening[], persisted: unknown, evidence: LedgerEvidence[], cutoff: string): number {
  const opening = positions.reduce((s,p)=>s+openingCredit(p),0);
  const extra = evidence.reduce((s,r)=>s+verifiedSurplus(r,cutoff),0);
  return Math.max(0, opening + extra - Math.max(0,paise(persisted)))/100;
}
/** Ignore ordinary notes; only matching allocations or exact legacy reference count. */
export function farmerOpeningPayment(row: LedgerEvidence): number {
  if (row.direction !== "out" || !row.farmer_id) return 0;
  const data = allocationEvidence(row);
  if (data) return Math.min(Math.max(0,paise(row.amount)),data.allocations.reduce((sum,a)=>sum+(a.source === "previous_balance" && !a.farm_id && !String(a.id).startsWith("opening-farm-") && String(a.farmer_id ?? row.farmer_id)===String(row.farmer_id) ? Math.max(0,paise(a.amount)) : 0),0))/100;
  if (String(row.notes ?? "").includes("ROUTES_PAYMENT_ALLOCATION_V1:") || String(row.notes ?? "").includes("ROUTES_FARMER_SUMMARY_PAYMENT_V1:")) return 0;
  return !row.farm_id && String(row.reference_no ?? "").trim().toLowerCase() === "opening balance" ? Math.max(0,paise(row.amount))/100 : 0;
}
