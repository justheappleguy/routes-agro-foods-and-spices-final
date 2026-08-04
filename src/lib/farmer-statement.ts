// Farmer payment statement — Excel / PDF / JPEG export used by the Payments page.
// Includes previous (opening) balance, period activity and the total balance due.
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export const COMPANY_NAME = "Routes Agro Foods and Spices";

export type StatementRow = {
  date: string;          // formatted for display
  source: string;        // Collection / Sorting / Grading / Godown / Sack Charges
  farm: string;
  reference: string;
  total: number;
  paid: number;
  pending: number;
  status: string;
};

export type StatementData = {
  farmer_name: string;
  mobile?: string | null;
  period_label: string;
  filters?: string[];
  opening_balance: number;   // previous / old balance carried forward
  rows: StatementRow[];
};

const n2 = (v: number) => (Number.isFinite(v) ? v : 0).toFixed(2);

export function statementTotals(d: StatementData) {
  const billed = d.rows.reduce((s, r) => s + (r.total || 0), 0);
  const paid = d.rows.reduce((s, r) => s + (r.paid || 0), 0);
  const pending = d.rows.reduce((s, r) => s + (r.pending || 0), 0);
  return { billed, paid, pending, closing: d.opening_balance + pending };
}

const fileBase = (name: string) =>
  `${name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "farmer"}-statement-${new Date()
    .toISOString()
    .slice(0, 10)}`;

const HEAD = ["Date", "Source", "Farm", "Reference", "Total (₹)", "Paid (₹)", "Pending (₹)", "Status"];

function summaryLines(d: StatementData) {
  const t = statementTotals(d);
  return [
    ["Previous / Old Balance", n2(d.opening_balance)],
    ["Total Billed (this statement)", n2(t.billed)],
    ["Total Paid", n2(t.paid)],
    ["Pending (this statement)", n2(t.pending)],
    ["Total Balance Due", n2(t.closing)],
  ];
}

/* ---------------------------------- Excel --------------------------------- */
export function exportStatementExcel(d: StatementData) {
  const t = statementTotals(d);
  const aoa: (string | number)[][] = [
    [COMPANY_NAME],
    ["Farmer Payment Statement"],
    [`Farmer: ${d.farmer_name}${d.mobile ? ` (${d.mobile})` : ""}`],
    [`Period: ${d.period_label}`],
    ...(d.filters?.length ? d.filters.map((f) => [f]) : []),
    [],
    HEAD,
    ...d.rows.map((r) => [
      r.date, r.source, r.farm, r.reference,
      Number(n2(r.total)), Number(n2(r.paid)), Number(n2(r.pending)), r.status,
    ]),
    ["Total", "", "", "", Number(n2(t.billed)), Number(n2(t.paid)), Number(n2(t.pending)), ""],
    [],
    ...summaryLines(d).map(([k, v]) => [k, Number(v)]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 16 }, { wch: 16 }, { wch: 20 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Statement");
  XLSX.writeFile(wb, `${fileBase(d.farmer_name)}.xlsx`);
}

/* ----------------------------------- PDF ---------------------------------- */
export function exportStatementPdf(d: StatementData) {
  const t = statementTotals(d);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(COMPANY_NAME, width / 2, 40, { align: "center" });
  doc.setFontSize(11);
  doc.text("Farmer Payment Statement", width / 2, 58, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(`Farmer: ${d.farmer_name}${d.mobile ? ` · ${d.mobile}` : ""}`, 40, 80);
  doc.text(`Period: ${d.period_label}`, 40, 94);
  doc.text(`Generated: ${new Date().toLocaleDateString("en-IN")}`, width - 40, 80, { align: "right" });

  let startY = 110;
  if (d.filters?.length) {
    doc.setFontSize(9);
    d.filters.forEach((f, i) => doc.text(f, 40, 108 + i * 12));
    startY = 112 + d.filters.length * 12;
    doc.setFontSize(10);
  }

  autoTable(doc, {
    startY,
    head: [HEAD],
    body: d.rows.map((r) => [
      r.date, r.source, r.farm, r.reference, n2(r.total), n2(r.paid), n2(r.pending), r.status,
    ]),
    foot: [["Total", "", "", "", n2(t.billed), n2(t.paid), n2(t.pending), ""]],
    styles: { fontSize: 9, cellPadding: 4 },
    headStyles: { fillColor: [31, 41, 55], textColor: 255 },
    footStyles: { fillColor: [243, 244, 246], textColor: 20, fontStyle: "bold" },
    columnStyles: { 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } },
    margin: { left: 40, right: 40 },
  });

  const afterY = (doc as any).lastAutoTable?.finalY ?? startY;
  autoTable(doc, {
    startY: afterY + 16,
    body: summaryLines(d),
    theme: "plain",
    styles: { fontSize: 10, cellPadding: 3 },
    columnStyles: { 0: { cellWidth: 220, fontStyle: "bold" }, 1: { halign: "right" } },
    margin: { left: 40, right: 40 },
  });

  doc.save(`${fileBase(d.farmer_name)}.pdf`);
}

/* ----------------------------------- JPEG --------------------------------- */
export async function exportStatementJpeg(d: StatementData) {
  const t = statementTotals(d);
  const scale = 2;
  const W = 1180;
  const pad = 40;
  const rowH = 30;
  const headerH = 140 + (d.filters?.length ?? 0) * 20;
  const summary = summaryLines(d);
  const H = headerH + rowH * (d.rows.length + 2) + 40 + summary.length * 24 + pad;

  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not supported in this browser");
  ctx.scale(scale, scale);

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "#111827";
  ctx.textBaseline = "middle";
  ctx.font = "bold 26px Helvetica, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(COMPANY_NAME, W / 2, 44);
  ctx.font = "15px Helvetica, Arial, sans-serif";
  ctx.fillText("Farmer Payment Statement", W / 2, 70);

  ctx.textAlign = "left";
  ctx.font = "14px Helvetica, Arial, sans-serif";
  ctx.fillText(`Farmer: ${d.farmer_name}${d.mobile ? ` · ${d.mobile}` : ""}`, pad, 100);
  ctx.fillText(`Period: ${d.period_label}`, pad, 120);
  ctx.textAlign = "right";
  ctx.fillText(new Date().toLocaleDateString("en-IN"), W - pad, 100);

  ctx.textAlign = "left";
  ctx.font = "12px Helvetica, Arial, sans-serif";
  ctx.fillStyle = "#4b5563";
  (d.filters ?? []).forEach((f, i) => ctx.fillText(f, pad, 140 + i * 20));

  const cols = [
    { label: HEAD[0], w: 110, align: "left" as const },
    { label: HEAD[1], w: 130, align: "left" as const },
    { label: HEAD[2], w: 160, align: "left" as const },
    { label: HEAD[3], w: 150, align: "left" as const },
    { label: HEAD[4], w: 130, align: "right" as const },
    { label: HEAD[5], w: 130, align: "right" as const },
    { label: HEAD[6], w: 130, align: "right" as const },
    { label: HEAD[7], w: 120, align: "left" as const },
  ];
  const tableW = cols.reduce((s, c) => s + c.w, 0);
  const x0 = (W - tableW) / 2;
  let y = headerH;

  const drawRow = (values: string[], opts: { bg?: string; bold?: boolean; color?: string }) => {
    if (opts.bg) { ctx.fillStyle = opts.bg; ctx.fillRect(x0, y, tableW, rowH); }
    ctx.fillStyle = opts.color ?? "#111827";
    ctx.font = `${opts.bold ? "bold " : ""}13px Helvetica, Arial, sans-serif`;
    let x = x0;
    cols.forEach((c, i) => {
      ctx.textAlign = c.align;
      const tx = c.align === "right" ? x + c.w - 10 : x + 10;
      ctx.fillText(values[i] ?? "", tx, y + rowH / 2);
      x += c.w;
    });
    y += rowH;
  };

  drawRow(cols.map((c) => c.label), { bg: "#1f2937", bold: true, color: "#ffffff" });
  d.rows.forEach((r, i) => {
    drawRow(
      [r.date, r.source, r.farm, r.reference, n2(r.total), n2(r.paid), n2(r.pending), r.status],
      { bg: i % 2 ? "#f9fafb" : "#ffffff" },
    );
  });
  drawRow(["Total", "", "", "", n2(t.billed), n2(t.paid), n2(t.pending), ""], { bg: "#f3f4f6", bold: true });

  ctx.strokeStyle = "#e5e7eb";
  ctx.lineWidth = 1;
  ctx.strokeRect(x0, headerH, tableW, y - headerH);

  y += 24;
  summary.forEach(([k, v], i) => {
    const last = i === summary.length - 1;
    ctx.font = `${last ? "bold " : ""}14px Helvetica, Arial, sans-serif`;
    ctx.fillStyle = last ? "#b91c1c" : "#111827";
    ctx.textAlign = "left";
    ctx.fillText(k, x0, y);
    ctx.textAlign = "right";
    ctx.fillText(`₹ ${v}`, x0 + tableW, y);
    y += 24;
  });

  const url = canvas.toDataURL("image/jpeg", 0.95);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${fileBase(d.farmer_name)}.jpg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
