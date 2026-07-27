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
