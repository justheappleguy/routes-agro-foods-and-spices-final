// WhatsApp helpers — wa.me deep links only.
import { toast } from "sonner";

const DEFAULT_COUNTRY_CODE = "91";
const BRAND_SIGN = `Thank you.\n\nRoutes Agro Foods and Spices\n\n+91 90720 20035`;

export function normalizePhone(raw: string): string {
  if (!raw) return "";
  const digits = String(raw).replace(/[\s\-().+]/g, "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `${DEFAULT_COUNTRY_CODE}${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `${DEFAULT_COUNTRY_CODE}${digits.slice(1)}`;
  return digits;
}

export function buildWaLink(phone: string, message: string): string {
  const p = normalizePhone(phone);
  const text = encodeURIComponent(message ?? "");
  return p ? `https://wa.me/${p}?text=${text}` : `https://wa.me/?text=${text}`;
}

export function openWhatsApp(phone: string, message: string): boolean {
  const sanitized = normalizePhone(phone ?? "");
  if (!phone || !phone.trim()) { toast.error("Phone number is required"); return false; }
  if (!sanitized || sanitized.length < 10) { toast.error("Invalid phone number"); return false; }
  if (!message || !message.trim()) { toast.error("Message is empty"); return false; }
  const url = buildWaLink(sanitized, message);
  try {
    const win = window.open(url, "_blank", "noopener,noreferrer");
    if (!win || win.closed || typeof win.closed === "undefined") {
      const a = document.createElement("a");
      a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.style.display = "none";
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => toast.message("Unable to open WhatsApp. Please allow popups."), 200);
    }
    return true;
  } catch (err) {
    console.error("[WhatsApp] Failed to open:", err);
    toast.error("Unable to open WhatsApp. Please allow popups.");
    try { window.location.href = url; } catch {}
    return false;
  }
}

const statusLabel = (v?: string | null) =>
  v === "paid" ? "Paid" : v === "partial" ? "Partially Paid" : "Pending";

/** Collection Entry — receiving confirmation. */
export function collectionMessage(v: {
  order_no?: string | null;
  receipt_no?: string | null;
  farmer_name: string;
  mobile?: string | null;
  product?: string;
  bags?: string | number | null;
  raw_qty_kg: string | number;
  rate?: string | number;
  net_amount?: string | number;
  amount_paid?: string | number | null;
  pending_amount?: string | number | null;
  payment_status?: string | null;
  date: string;
  used_transportation?: boolean;
  drying_ratio?: string | number | null;
  additional_charges?: string | number | null;
  remarks?: string | null;
  status?: string | null;
}) {
  const ref = v.order_no ?? v.receipt_no ?? "—";
  return (
    `Dear ${v.farmer_name},\n\n` +
    `We have received your raw cardamom for drying.\n\n` +
    `Below are the details for your reference.\n\n` +
    `Service Type: Cardamom Drying\n\n` +
    `Reference Order Number: ${ref}\n\n` +
    `Raw Cardamom Receiving Date: ${v.date}\n\n` +
    `Bags: ${v.bags ?? "—"}\n\n` +
    `Raw Quantity (kg): ${v.raw_qty_kg}\n\n` +
    `Transportation Service: ${v.used_transportation ? "Used" : "Not Used"}\n\n` +
    BRAND_SIGN
  );
}

/** Drying & Polishing — completion notice. */
export function dryingMessage(v: {
  order_no?: string | null;
  farmer_name: string;
  product?: string;
  raw_qty_kg: string | number;
  dry_qty_kg: string | number;
  ratio: string | number;
  bags?: string | number | null;
  receiving_date?: string | null;
  drying_date?: string | null;   // kept for signature compatibility, ignored in message
  polishing_date?: string | null;
  date?: string;
}) {
  return (
    `Dear ${v.farmer_name},\n\n` +
    `Your raw cardamom has been processed and is ready for dispatch.\n\n` +
    `Please find the details below.\n\n` +
    `Service Type: Cardamom Drying\n\n` +
    `Reference Order #: ${v.order_no ?? "—"}\n\n` +
    `Raw Quantity (kg): ${v.raw_qty_kg}\n\n` +
    `Final Dry Quantity (kg): ${v.dry_qty_kg}\n\n` +
    `Drying Ratio (Raw : Dry): ${v.ratio}\n\n` +
    `Total No of Bags: ${v.bags ?? "—"}\n\n` +
    `Receiving Date: ${v.receiving_date ?? "—"}\n\n` +
    BRAND_SIGN
  );
}


/** Sorting & Grading — completion & billing. */
export function sortingMessage(v: {
  order_no?: string | null;
  receipt_no?: string | null;
  customer_name: string;
  quantity_kg: string | number;
  sacks?: string | number | null;
  rate: string | number;
  amount: string | number;
  base_amount?: string | number;
  amount_paid?: string | number | null;
  pending_amount?: string | number | null;
  payment_status?: string | null;
  additional_charges?: string | number | null;
  remarks?: string | null;
  date: string;
  kind?: "sorting" | "grading";
}) {
  const isGrading = v.kind === "grading";
  const service = isGrading ? "Grading" : "Sorting";
  const extras = Number(v.additional_charges ?? 0);
  const base = v.base_amount ?? (Number(v.quantity_kg || 0) * Number(v.rate || 0)).toFixed(2);
  const ref = v.order_no ?? v.receipt_no ?? "—";
  return (
    `Dear ${v.customer_name},\n\n` +
    `We have successfully completed the colour sorting and grading of your green cardamom.\n\n` +
    `Below are your service details.\n\n` +
    `Service Type: ${service}\n\n` +
    `Reference Order #: ${ref}\n\n` +
    `Date: ${v.date}\n\n` +
    `Net Weight (kg): ${v.quantity_kg}\n\n` +
    `${service} Charge / kg: ₹${v.rate}\n\n` +
    `Total Service Charge: ₹${base}\n\n` +
    `Additional Charges: ₹${extras.toFixed(2)}\n\n` +
    `Final Amount: ₹${v.amount}\n\n` +
    `Payment Status: ${statusLabel(v.payment_status)}\n\n` +
    BRAND_SIGN
  );
}

/** Warehousing — uses Receipt # only (Entry # removed). */
export function warehouseMessage(v: {
  entry_no?: string | null;      // ignored — kept for signature compatibility
  receipt_no?: string | null;
  customer_name: string;
  commodity?: string;
  net_weight: string | number;
  num_sacks?: string | number | null;
  warehouse_in_date?: string | null;
  warehouse_out_date?: string | null;
  storage_days?: string | number | null;
  warehouse_charge?: string | number;
  total_amount?: string | number;
  amount_received?: string | number | null;
  pending_amount?: string | number | null;
  payment_status?: string | null;
  additional_charges?: string | number | null;
  remarks?: string | null;
}) {
  const extras = Number(v.additional_charges ?? 0);
  const line = (label: string, value: string | number | null | undefined) =>
    value === null || value === undefined || value === "" ? "" : `${label}: ${value}\n`;
  return (
    `Dear ${v.customer_name},\n\n` +
    `Entry Type: Warehousing\n` +
    line("Receipt #", v.receipt_no ?? "—") +
    line("Commodity", v.commodity ?? "Cardamom") +
    line("Net Weight (kg)", v.net_weight) +
    (v.num_sacks ? line("Sacks", v.num_sacks) : "") +
    (v.warehouse_in_date ? line("Warehouse In", v.warehouse_in_date) : "") +
    (v.warehouse_out_date ? line("Warehouse Out", v.warehouse_out_date) : "") +
    (v.storage_days !== undefined && v.storage_days !== null ? line("Storage Days", v.storage_days) : "") +
    (v.warehouse_charge !== undefined ? line("Storage Charge", `₹${v.warehouse_charge}`) : "") +
    (extras > 0 ? line("Additional Charges", `₹${extras.toFixed(2)}`) : "") +
    (v.total_amount !== undefined ? line("Total Amount", `₹${v.total_amount}`) : "") +
    (v.amount_received !== undefined && v.amount_received !== null ? line("Amount Received", `₹${v.amount_received}`) : "") +
    (v.pending_amount !== undefined && v.pending_amount !== null ? line("Pending Amount", `₹${v.pending_amount}`) : "") +
    (v.payment_status ? line("Payment Status", statusLabel(v.payment_status)) : "") +
    (v.remarks ? line("Remarks", v.remarks) : "") +
    `\n${BRAND_SIGN}`
  );
}

/** Payment reminder — combines pending items for a single party. */
export function paymentReminderMessage(v: {
  party_name: string;
  as_of_date: string;
  items: Array<{
    service: string;
    reference: string | null;
    date?: string | null;
    pending: number;
    total: number;
  }>;
  additional_charges?: number;
  /** Outstanding carried forward from before the selected period. */
  previous_balance?: number;
  previous_balance_label?: string;
  total_outstanding: number;
}) {
  const services = v.items
    .map((it) => {
      const ref = it.reference ? ` (Ref ${it.reference})` : "";
      const date = it.date ? ` — Date: ${it.date}` : "";
      return `• ${it.service}${ref}${date} — Pending ₹${it.pending.toFixed(2)} of ₹${it.total.toFixed(2)}`;
    })
    .join("\n");
  const prev = Number(v.previous_balance ?? 0);
  return (
    `Dear ${v.party_name},\n\n` +
    `Please find your outstanding payment details as of ${v.as_of_date}.\n\n` +
    (prev > 0
      ? `${v.previous_balance_label ?? "Previous Balance"}: ₹${prev.toFixed(2)}\n\n`
      : "") +
    `Services Used:\n${services}\n\n` +
    (v.additional_charges && v.additional_charges > 0
      ? `Additional Charges: ₹${v.additional_charges.toFixed(2)}\n\n` : "") +
    `Total Outstanding Amount: ₹${v.total_outstanding.toFixed(2)}\n\n` +
    `We kindly request you to clear the pending amount at your earliest convenience.\n\n` +
    BRAND_SIGN
  );
}


/**
 * Bulk payment reminder — a single combined WhatsApp message covering every
 * selected party instead of one message per party.
 */
export function bulkPaymentReminderMessage(v: {
  as_of_date: string;
  parties: Array<{
    party_name: string;
    items: Array<{
      service: string;
      reference: string | null;
      date?: string | null;
      pending: number;
      total: number;
    }>;
    previous_balance?: number;
    total_outstanding: number;
  }>;
  grand_total: number;
}) {
  const blocks = v.parties
    .map((p, i) => {
      const lines = p.items
        .map((it) => {
          const ref = it.reference ? ` (Ref ${it.reference})` : "";
          const date = it.date ? ` — Date: ${it.date}` : "";
          return `   • ${it.service}${ref}${date} — Pending ₹${it.pending.toFixed(2)} of ₹${it.total.toFixed(2)}`;
        })
        .join("\n");
      return `${i + 1}. ${p.party_name}\n${lines}\n   Outstanding: ₹${p.total_outstanding.toFixed(2)}`;
    })
    .join("\n\n");
  return (
    `Dear Sir/Madam,\n\n` +
    `Please find the consolidated outstanding payment details as of ${v.as_of_date}.\n\n` +
    `${blocks}\n\n` +
    `Total Records: ${v.parties.reduce((s, p) => s + p.items.length, 0)}\n\n` +
    `Grand Total Outstanding: ₹${v.grand_total.toFixed(2)}\n\n` +
    `We kindly request you to clear the pending amount at your earliest convenience.\n\n` +
    BRAND_SIGN
  );
}


/** Bulk collections summary — many orders in one WhatsApp message. */
export function collectionsSummaryMessage(v: {
  recipient_name?: string | null;
  items: Array<{
    order_no: string | null;
    date: string;
    farmer: string;
    bags?: string | number | null;
    raw_qty_kg?: string | number | null;
    dry_qty_kg?: string | number | null;
    remaining_kg?: string | number | null;
    dispatched_kg?: string | number | null;
    dispatch_dates?: string | null;
    amount?: string | number | null;
    status: string;
  }>;
}) {
  const lines = v.items
    .map((it, i) => {
      const parts = [
        `${i + 1}. Order #${it.order_no ?? "—"} (${it.date})`,
        `   Farmer: ${it.farmer}`,
        it.bags ? `   Bags: ${it.bags}` : "",
        it.raw_qty_kg != null ? `   Raw Qty (kg): ${it.raw_qty_kg}` : "",
        it.dry_qty_kg != null ? `   Dry Qty (kg): ${it.dry_qty_kg}` : "",
        it.remaining_kg != null && Number(it.remaining_kg) > 0 && Number(it.remaining_kg) !== Number(it.dry_qty_kg ?? 0)
          ? `   Remaining in Godown (kg): ${it.remaining_kg}`
          : "",
        it.dispatched_kg != null ? `   Collected / Dispatched (kg): ${it.dispatched_kg}` : "",
        it.dispatch_dates && it.dispatch_dates !== "—" ? `   Collection Date(s): ${it.dispatch_dates}` : "",
        it.amount != null ? `   Amount: ₹${it.amount}` : "",
        `   Status: ${it.status}`,
      ].filter(Boolean);
      return parts.join("\n");
    })
    .join("\n\n");
  return (
    `Dear ${v.recipient_name?.trim() || "Sir/Madam"},\n\n` +
    `Please find the collection details below.\n\n` +
    `${lines}\n\n` +
    `Total Records: ${v.items.length}\n\n` +
    BRAND_SIGN
  );
}

/** Godown (warehouse) storage reminder for an automatically created record. */
export function godownReminderMessage(v: {
  farmer_name: string;
  commodity?: string;
  net_weight: string | number;
  approval_date?: string | null;
  storage_days: string | number;
  rate_per_kg_per_day: string | number;
  charge: string | number;
  released?: boolean;
  release_date?: string | null;
}) {
  const line = (label: string, value: string | number | null | undefined) =>
    value === null || value === undefined || value === "" ? "" : `${label}: ${value}\n`;
  return (
    `Dear ${v.farmer_name},\n\n` +
    `Entry Type: Godown Storage\n` +
    line("Commodity", v.commodity ?? "Cardamom") +
    line("Net Weight (kg)", v.net_weight) +
    (v.approval_date ? line("Storage Start", v.approval_date) : "") +
    (v.released && v.release_date ? line("Released On", v.release_date) : "") +
    line("Storage Days", v.storage_days) +
    line("Rate", `₹${v.rate_per_kg_per_day} per kg per day`) +
    line("Storage Charge", `₹${v.charge}`) +
    (v.released
      ? `\nYour stock has been released from our godown.\n`
      : `\nYour stock is currently in our godown and charges accrue daily.\n`) +
    `\n${BRAND_SIGN}`
  );
}
