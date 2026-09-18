/* Routes Agro — immutable opening + live current balance accounting. */

export type OpeningFarmLike = {
  opening_balance?: number | string | null;
  opening_balance_original?: number | null;
};

export type AdvanceAllocationInput = {
  id: string; date: string; created_at?: string | null;
  total: number; paid: number; pending: number; persistedAdvance?: number;
};

export type AdvanceAllocationRow = {
  id: string; autoAdvanceApplied: number; effectiveAdvanceAdjusted: number;
  effectivePaid: number; effectivePending: number;
};

export type AdvanceAllocationResult = {
  rows: AdvanceAllocationRow[];
  totalPersistedAdvance: number; totalVirtualAdvance: number; remainingAdvance: number;
};

export type PaymentAllocation = {
  advanceUsed: number; cashApplied: number; overpayment: number; totalApplied: number;
  newPaid: number; newPending: number; status: "pending" | "partial" | "paid";
};

export const money = (value: number | null | undefined): number =>
  Math.round((Number(value ?? 0) || 0) * 100) / 100;

export function historicalOpeningBalance({
  farmerPreviousOriginal, farmerPreviousFallback, farms,
}: {
  farmerPreviousOriginal?: number | null; farmerPreviousFallback?: number | null;
  farms?: OpeningFarmLike[] | null;
}): number {
  const explicitFarms = farms ?? [];
  if (explicitFarms.length > 0) {
    return money(explicitFarms.reduce((sum, farm) => {
      const value = farm.opening_balance_original != null
        ? Number(farm.opening_balance_original)
        : Number(farm.opening_balance ?? 0);
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0));
  }
  if (farmerPreviousOriginal != null) return money(farmerPreviousOriginal);
  return money(farmerPreviousFallback ?? 0);
}

export function allocateOpeningAdvance(rows: AdvanceAllocationInput[], openingCredit: number): AdvanceAllocationResult {
  const ordered = [...rows].sort((a,b) => {
    const d = String(a.date ?? "").localeCompare(String(b.date ?? ""));
    return d || String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
  });
  const initial = Math.max(0, money(openingCredit));
  const totalPersistedAdvance = money(ordered.reduce((s,r) => s + Math.max(0,money(r.persistedAdvance ?? 0)),0));
  let remaining = Math.max(0, money(initial - totalPersistedAdvance));
  const allocated = ordered.map((r) => {
    const total = Math.max(0,money(r.total));
    const paid = Math.min(total,Math.max(0,money(r.paid)));
    const pending = Math.max(0,money(r.pending ?? total-paid));
    const persisted = Math.min(total,Math.max(0,money(r.persistedAdvance ?? 0)));
    const virtual = Math.min(remaining,pending);
    remaining = Math.max(0,money(remaining-virtual));
    return {
      id:r.id, autoAdvanceApplied:money(virtual),
      effectiveAdvanceAdjusted:money(persisted+virtual),
      effectivePaid:money(Math.min(total,paid+virtual)),
      effectivePending:money(Math.max(0,total-paid-virtual)),
    };
  });
  const totalVirtualAdvance=money(allocated.reduce((s,r)=>s+r.autoAdvanceApplied,0));
  return {rows:allocated,totalPersistedAdvance,totalVirtualAdvance,remainingAdvance:money(remaining)};
}

export function allocatePayment({ total, paid, enteredAmount, availableAdvance, useAdvance=true }: {
  total:number; paid:number; enteredAmount:number; availableAdvance:number; useAdvance?:boolean;
}): PaymentAllocation {
  const billTotal=Math.max(0,money(total));
  const alreadyPaid=Math.min(billTotal,Math.max(0,money(paid)));
  const entered=Math.max(0,money(enteredAmount));
  const pendingBefore=Math.max(0,money(billTotal-alreadyPaid));
  const advanceUsed=useAdvance?Math.min(Math.max(0,money(availableAdvance)),pendingBefore):0;
  const cashApplied=Math.min(entered,Math.max(0,money(pendingBefore-advanceUsed)));
  const overpayment=Math.max(0,money(entered-cashApplied));
  const totalApplied=Math.min(pendingBefore,money(advanceUsed+cashApplied));
  const newPaid=Math.min(billTotal,money(alreadyPaid+totalApplied));
  const newPending=Math.max(0,money(billTotal-newPaid));
  return {advanceUsed:money(advanceUsed),cashApplied:money(cashApplied),overpayment:money(overpayment),
    totalApplied:money(totalApplied),newPaid:money(newPaid),newPending:money(newPending),
    status:newPending<=0.005?"paid":newPaid>0?"partial":"pending"};
}

export function calculateCurrentBalance(opening:number,grossDues:number,outgoingCash:number):number {
  return money(money(opening)+money(grossDues)-money(outgoingCash));
}
