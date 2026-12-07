import type { Receivable } from "./receivable-balances";
import { cents, paymentExcess } from "./balance-data";

type Entry = { id: string; payment_date: string; amount: number; direction: string;
  farmer_id: string | null; party_name: string | null; reference_no: string | null;
  notes: string | null; posting_detail?: any; purchase_id?: string | null; sorting_id?: string | null };
type Event = { date: string; billed: number; paid: number };
export type DatedCharge = { date: string; amount: number; farmer_id: string | null; cash?: boolean };

export function periodBalance(rows: Receivable[], ledger: Entry[], start: string, end: string,
  sackEvents: DatedCharge[], godownCharges: { opening: number; closing: number }) {
  const events: Event[] = [];
  const matchedCash = new Map<Receivable,number>();
  let complete = true;
  const sources = rows.filter(r => !r.id.startsWith("advance-"));
  const add = (date:string,billed:number,paid:number) => events.push({date,billed:cents(billed),paid:cents(paid)});
  for (const p of ledger) {
    if (p.direction !== "out" || (p.posting_detail?.manual || p.notes?.startsWith("[Manual journal] "))) continue;
    let lines: {source:string; id:string; cash:number}[] | undefined = p.posting_detail?.lines;
    if (!lines && p.notes?.includes("ROUTES_FARMER_SUMMARY_PAYMENT_V1:")) {
      try {
        const old = JSON.parse(p.notes.split("ROUTES_FARMER_SUMMARY_PAYMENT_V1:").pop()!);
        lines = old.allocations.map((a:any) => ({source:a.source,id:a.id,cash:a.amount}));
      } catch { complete = false; }
    }
    const creditOnly = paymentExcess(p);
    if (lines) {
      let sackCash = 0;
      for (const l of lines) {
        if (l.source === "sack") { sackCash += Number(l.cash); continue; }
        const id = l.source === "farm_opening" ? "opening-farm-"+l.id :
          l.source === "farmer_opening" ? "opening-"+l.id : l.id;
        const row = sources.find(r => r.id===id && (r.source===l.source ||
          (r.source==="previous_balance" && ["farm_opening","farmer_opening"].includes(l.source))));
        if (row) matchedCash.set(row, (matchedCash.get(row) ?? 0) + Number(l.cash));
        else complete = false;
      }
      add(p.payment_date,0,Number(p.amount)-sackCash);
    } else {
      const ref = (p.reference_no ?? "").trim();
      const candidates = sources.filter(r => (p.purchase_id ? r.source==="collection" && r.id===p.purchase_id :
        p.sorting_id ? ["grading","sorting"].includes(r.source) && r.id===p.sorting_id :
        !!ref && ref===r.reference && (p.farmer_id ? p.farmer_id===r.farmer_id :
          (p.party_name ?? "").trim().toLowerCase()===r.party.trim().toLowerCase())));
      if (candidates.length !== 1) { complete=false; continue; }
      const row = candidates[0];
      if (row.source === "sack") continue;
      matchedCash.set(row, (matchedCash.get(row) ?? 0) + Number(p.amount)-creditOnly);
      add(p.payment_date,0,Number(p.amount));
    }
  }
  for (const r of sources) {
    if (r.source==="sack") continue;
    if (r.source!=="godown") add(r.date, r.historicalTotal ?? r.total, 0);
    // The source form allows a cash payment when the bill is entered. Later
    // journal allocations have their own dates and must be removed first.
    const embedded = cents(r.paid) - cents(r.advanceAdjusted ?? 0) - cents(matchedCash.get(r) ?? 0);
    if (embedded < -1) complete=false;
    if (embedded>0) add(r.date,0,embedded/100);
  }
  for (const e of sackEvents) add(e.date,e.cash ? 0:e.amount,e.cash ? e.amount:0);
  let opening=cents(godownCharges.opening);
  let purchases=cents(godownCharges.closing)-cents(godownCharges.opening);
  let payments=0;
  for (const e of events) {
    if (e.date<start) opening+=e.billed-e.paid;
    else if (e.date<=end) { purchases+=e.billed; payments+=e.paid; }
  }
  return { complete, opening:opening/100, purchases:purchases/100, payments:payments/100,
    pending:(purchases-payments)/100, closing:(opening+purchases-payments)/100 };
}
