// Payment status codes are stable database values.
// Labels can be renamed here without touching the database.
export type PaymentStatus = "paid" | "partial" | "pending";

export const PAYMENT_STATUS_OPTIONS: { value: PaymentStatus; label: string }[] = [
  { value: "paid", label: "Fully Paid" },
  { value: "partial", label: "Partially Paid" },
  { value: "pending", label: "Pending" },
];

export const paymentStatusLabel = (v: string | null | undefined): string =>
  PAYMENT_STATUS_OPTIONS.find((o) => o.value === v)?.label ?? "Pending";

export const paymentStatusTone = (v: string | null | undefined): string => {
  switch (v) {
    case "paid": return "text-emerald-600 dark:text-emerald-400";
    case "partial": return "text-amber-600 dark:text-amber-400";
    default: return "text-rose-600 dark:text-rose-400";
  }
};

/* ------------------------------------------------------------------ *
 * Previous balance can be negative: that means the farmer paid extra
 * (an advance / credit). `previous_balance_paid` doubles as "credit
 * used" for negative balances, so the same two columns describe both.
 * ------------------------------------------------------------------ */
export function previousBalanceParts(
  previousBalance: number | null | undefined,
  previousBalancePaid: number | null | undefined,
) {
  const raw = Number(previousBalance ?? 0);
  const settled = Math.max(0, Number(previousBalancePaid ?? 0));
  if (raw < 0) {
    const creditTotal = Math.abs(raw);
    return {
      isCredit: true,
      due: 0,
      paid: 0,
      creditTotal,
      creditUsed: Math.min(creditTotal, settled),
      creditAvailable: Math.max(0, creditTotal - settled),
    };
  }
  // The original previous balance is never rewritten. Anything settled
  // beyond it is money paid in excess and becomes available credit.
  const paid = Math.min(raw, settled);
  const excess = Math.max(0, settled - raw);
  return {
    isCredit: false,
    due: Math.max(0, raw - paid),
    paid,
    creditTotal: excess,
    creditUsed: 0,
    creditAvailable: excess,
  };
}

/**
 * Split a total/paid pair into the amount still pending and any advance
 * (over-payment) that should be treated as a credit.
 *
 * - pending is never negative; it is the amount still owed.
 * - advance is the extra money paid beyond what was owed.
 *
 * Use this everywhere a receivable/farmer balance is shown so overpayments
 * are surfaced as "advance" instead of negative pending.
 */
export function settleParts(
  total: number | null | undefined,
  paid: number | null | undefined,
) {
  const t = Number(total ?? 0);
  const p = Number(paid ?? 0);
  const pending = Math.max(0, t - p);
  const advance = Math.max(0, p - t);
  return { total: t, paid: p, pending, advance };
}
