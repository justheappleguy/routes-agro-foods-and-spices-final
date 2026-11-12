// Sack Summary exports — Excel / PDF / Print.
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { COMPANY_NAME } from "@/lib/farmer-export";

export const SACK_RATE = 40;

export type SackSummaryRow = {
  farmer_id: string;
  farmer_name: string;
  total_sacks: number;
  own_sacks: number;
  routes_sacks_used: number;
  sack_cost: number;
  returned: number;
  balance: number;
  paid_sacks: number;
  amount_due: number;
  /** Money owed back to the farmer for sacks returned after they were billed. */
  refund_due?: number;
};

const HEAD = [
  "Farmer", "Total Sacks", "Farmer Own Sacks", "Routes Sacks Used", "Rate / Sack (₹)",
  "Total Sack Cost (₹)", "Returned", "Balance", "Billed Sacks", "Amount Due (₹)",
];

const body = (rows: SackSummaryRow[]) =>
  rows.map((r) => [
    r.farmer_name, r.total_sacks, r.own_sacks, r.routes_sacks_used, SACK_RATE,
    Number(r.sack_cost.toFixed(2)), r.returned, r.balance, r.paid_sacks, Number(r.amount_due.toFixed(2)),
  ]);

const totalsRow = (rows: SackSummaryRow[]) => {
  const s = (k: keyof SackSummaryRow) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  return ["Total", s("total_sacks"), s("own_sacks"), s("routes_sacks_used"), SACK_RATE,
    Number(s("sack_cost").toFixed(2)), s("returned"), s("balance"), s("paid_sacks"), Number(s("amount_due").toFixed(2))];
};

const stamp = () => new Date().toISOString().slice(0, 10);

export function exportSackExcel(rows: SackSummaryRow[]) {
  const aoa: (string | number)[][] = [
    [COMPANY_NAME], ["Sack Summary"], [`Generated: ${new Date().toLocaleDateString("en-IN")}`], [],
    HEAD, ...body(rows), totalsRow(rows),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 24 }, { wch: 13 }, { wch: 16 }, { wch: 16 }, { wch: 12 }, { wch: 18 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sack Summary");
  XLSX.writeFile(wb, `sack-summary-${stamp()}.xlsx`);
}

export function exportSackPdf(rows: SackSummaryRow[]) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(COMPANY_NAME, width / 2, 44, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text("Sack Summary", 40, 72);
  doc.text(`Generated: ${new Date().toLocaleDateString("en-IN")}`, width - 40, 72, { align: "right" });

  autoTable(doc, {
    startY: 88,
    head: [HEAD],
    body: body(rows).map((r) => r.map(String)),
    foot: [totalsRow(rows).map(String)],
    styles: { fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [31, 41, 55], textColor: 255 },
    footStyles: { fillColor: [243, 244, 246], textColor: 20, fontStyle: "bold" },
    columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" }, 7: { halign: "right" }, 8: { halign: "right" }, 9: { halign: "right" } },
    margin: { left: 40, right: 40 },
  });
  doc.save(`sack-summary-${stamp()}.pdf`);
}
