// Requests after the first page may be shorter than the requested range.
export async function allRows<T = any>(query: (from: number, to: number) => any): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await query(rows.length, rows.length + 999);
    if (error) throw error;
    if (!data?.length) return rows;
    rows.push(...data);
  }
}

export function uniqueFarmerNames(farmers: { id: string; name: string }[]) {
  const names = new Map<string, string | null>();
  for (const farmer of farmers) {
    const key = farmer.name.trim().toLowerCase();
    names.set(key, names.has(key) ? null : farmer.id);
  }
  return names;
}

export const cents = (amount: number) => Math.round(amount * 100);
export function validCash(amount: number) {
  return Number.isSafeInteger(cents(amount)) && amount >= 0 &&
    Math.abs(amount - cents(amount) / 100) < 0.0000001;
}

export function paymentExcess(row: {posting_detail?: any; notes?: string | null; reference_no?: string | null; amount: number}) {
  if (row.posting_detail) return Number(row.posting_detail.excess ?? 0);
  const memo = row.notes ?? "";
  if (memo.startsWith("[Manual journal] ")) return 0;
  const marker = "ROUTES_FARMER_SUMMARY_PAYMENT_V1:";
  let value = 0;
  if (memo.includes(marker)) {
    try { value = Number(JSON.parse(memo.slice(memo.indexOf(marker)+marker.length)).advanceAmount); }
    catch { return 0; }
  } else if (row.reference_no?.trim().toLowerCase() !== "opening balance" && !/payment against previous balance/i.test(memo)) {
    value = Number(memo.match(/₹([0-9]+[.][0-9]{2}) added to farmer Current Balance as advance[)]$/)?.[1] ?? 0);
  }
  return validCash(value) && value<=Number(row.amount) ? value : 0;
}
