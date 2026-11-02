// Farmer Export — printable single-farmer collection statement.
// Formats: Excel (.xlsx), PDF (A4 landscape) and JPEG (rendered on a raw canvas so it
// never depends on page stylesheets — html2canvas cannot parse Tailwind v4 oklch colors).
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export const COMPANY_NAME = "Routes Agro Foods and Spices";

export type FarmerExportRow = {
  date: string;          // already formatted for display
  farm: string;
  raw_qty_kg: number;
  dry_qty_kg: number;
  remaining_kg?: number;
  dispatch_status?: string;   // Dispatched / Partially Collected / In Warehouse
  dispatch_dates?: string;    // "05 Aug 2026 → 19 Aug 2026"
  drying_ratio: number;
  payment_status: string;
  amount: number;
};

export type FarmerExportData = {
  farmer_name: string;
  filters?: string[];    // human readable filter summary lines
  rows: FarmerExportRow[];
};

const n2 = (v: number) => (Number.isFinite(v) ? v : 0).toFixed(2);

export function farmerExportTotals(rows: FarmerExportRow[]) {
  const raw = rows.reduce((s, r) => s + (r.raw_qty_kg || 0), 0);
  const dry = rows.reduce((s, r) => s + (r.dry_qty_kg || 0), 0);
  const remaining = rows.reduce((s, r) => s + (r.remaining_kg ?? r.dry_qty_kg ?? 0), 0);
  const amount = rows.reduce((s, r) => s + (r.amount || 0), 0);
  const ratios = rows.map((r) => r.drying_ratio).filter((r) => !!r && Number.isFinite(r));
  const avgRatio = ratios.length ? ratios.reduce((s, r) => s + r, 0) / ratios.length : 0;
  return { raw, dry, remaining, amount, avgRatio };
}

const fileBase = (name: string) =>
  `${name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "farmer"}-collections-${new Date()
    .toISOString()
    .slice(0, 10)}`;

const HEAD = [
  "Date", "Farm", "Raw Qty (kg)", "Dry Qty (kg)", "In Warehousing (kg)",
  "Dispatch", "Drying Ratio", "Payment", "Amount (₹)",
];

/* ---------------------------------- Excel --------------------------------- */
export function exportFarmerExcel(data: FarmerExportData) {
  const t = farmerExportTotals(data.rows);
  const aoa: (string | number)[][] = [
    [COMPANY_NAME],
    [`Farmer: ${data.farmer_name}`],
    ...(data.filters?.length ? data.filters.map((f) => [f]) : []),
    [],
    HEAD,
    ...data.rows.map((r) => [
      r.date, r.farm,
      Number(n2(r.raw_qty_kg)), Number(n2(r.dry_qty_kg)), Number(n2(r.remaining_kg ?? r.dry_qty_kg)),
      r.dispatch_status ?? "—",
      Number(n2(r.drying_ratio)), r.payment_status, Number(n2(r.amount)),
    ]),
    ["Total", "", Number(n2(t.raw)), Number(n2(t.dry)), Number(n2(t.remaining)), "", Number(n2(t.avgRatio)), "", Number(n2(t.amount))],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 16 }, { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 20 }, { wch: 14 }, { wch: 16 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Collections");
  XLSX.writeFile(wb, `${fileBase(data.farmer_name)}.xlsx`);
}

/* ----------------------------------- PDF ---------------------------------- */
export function exportFarmerPdf(data: FarmerExportData) {
  const t = farmerExportTotals(data.rows);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth();

  // Compact report header: reduce vertical gaps without changing report content.
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(COMPANY_NAME, width / 2, 34, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text(`Farmer: ${data.farmer_name}`, 40, 51);
  doc.text(`Generated: ${new Date().toLocaleDateString("en-IN")}`, width - 40, 51, { align: "right" });

  let startY = 66;
  if (data.filters?.length) {
    doc.setFontSize(8);
    data.filters.forEach((f, i) => doc.text(f, 40, 63 + i * 9));
    startY = 69 + data.filters.length * 9;
    doc.setFontSize(10);
  }

  autoTable(doc, {
    startY,
    head: [HEAD],
    body: data.rows.map((r) => [
      r.date, r.farm, n2(r.raw_qty_kg), n2(r.dry_qty_kg), n2(r.remaining_kg ?? r.dry_qty_kg),
      r.dispatch_status ?? "—", n2(r.drying_ratio), r.payment_status, n2(r.amount),
    ]),
    foot: [["Total", "", n2(t.raw), n2(t.dry), n2(t.remaining), "", n2(t.avgRatio), "", n2(t.amount)]],
    // Tighter row spacing; keep all typography, values, columns and styling otherwise intact.
    styles: { fontSize: 7.5, cellPadding: 1.5, overflow: "linebreak" },
    headStyles: { fillColor: [31, 41, 55], textColor: 255 },
    footStyles: { fillColor: [243, 244, 246], textColor: 20, fontStyle: "bold" },
    // Use content-sized columns and center the compact table instead of
    // stretching short text columns across the full landscape page.
    tableWidth: "wrap",
    columnStyles: {
      0: { cellWidth: 58 },
      1: { cellWidth: 52 },
      2: { cellWidth: 62, halign: "right" },
      3: { cellWidth: 60, halign: "right" },
      4: { cellWidth: 78, halign: "right" },
      5: { cellWidth: 76 },
      6: { cellWidth: 58, halign: "right" },
      7: { cellWidth: 56 },
      8: { cellWidth: 68, halign: "right" },
    },
    margin: { left: (width - 568) / 2, right: (width - 568) / 2 },
  });

  doc.save(`${fileBase(data.farmer_name)}.pdf`);
}

/* ----------------------------------- JPEG --------------------------------- */
export async function exportFarmerJpeg(data: FarmerExportData) {
  const t = farmerExportTotals(data.rows);
  const scale = 2;
  // Crop the JPEG canvas to the compact table width plus small side margins.
  const W = 812;
  const pad = 32;
  // Compact row height reduces the vertical space used by every record.
  const rowH = 21;
  // Compact header: only a small gap separates the title, details, filters and table.
  const headerH = 62 + (data.filters?.length ?? 0) * 11;
  // Keep a small bottom margin instead of adding large padding on both sides.
  const H = headerH + rowH * (data.rows.length + 2) + 14;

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
  ctx.font = "bold 24px Helvetica, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(COMPANY_NAME, W / 2, 28);

  ctx.textAlign = "left";
  ctx.font = "13px Helvetica, Arial, sans-serif";
  ctx.fillText(`Farmer: ${data.farmer_name}`, pad, 46);
  ctx.textAlign = "right";
  ctx.fillText(new Date().toLocaleDateString("en-IN"), W - pad, 46);

  ctx.textAlign = "left";
  ctx.font = "11px Helvetica, Arial, sans-serif";
  ctx.fillStyle = "#4b5563";
  (data.filters ?? []).forEach((f, i) => ctx.fillText(f, pad, 59 + i * 11));

  // Column layout
  const cols = [
    { label: HEAD[0], w: 78, align: "left" as const },
    { label: HEAD[1], w: 62, align: "left" as const },
    { label: HEAD[2], w: 88, align: "right" as const },
    { label: HEAD[3], w: 82, align: "right" as const },
    { label: HEAD[4], w: 108, align: "right" as const },
    { label: HEAD[5], w: 94, align: "left" as const },
    { label: HEAD[6], w: 76, align: "right" as const },
    { label: HEAD[7], w: 72, align: "left" as const },
    { label: HEAD[8], w: 88, align: "right" as const },
  ];
  const tableW = cols.reduce((s, c) => s + c.w, 0);
  const x0 = (W - tableW) / 2;
  let y = headerH;

  const drawRow = (values: string[], opts: { bg?: string; bold?: boolean; color?: string }) => {
    if (opts.bg) { ctx.fillStyle = opts.bg; ctx.fillRect(x0, y, tableW, rowH); }
    ctx.fillStyle = opts.color ?? "#111827";
    ctx.font = `${opts.bold ? "bold " : ""}10px Helvetica, Arial, sans-serif`;
    let x = x0;
    cols.forEach((c, i) => {
      // Clip each cell so a long value (farm name, dispatch dates) can never
      // bleed into the neighbouring column — that was hiding the Amount total.
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, c.w, rowH);
      ctx.clip();
      ctx.textAlign = c.align;
      const tx = c.align === "right" ? x + c.w - 6 : x + 6;
      ctx.fillText(values[i] ?? "", tx, y + rowH / 2, c.w - 12);
      ctx.restore();
      x += c.w;
    });
    y += rowH;
  };

  drawRow(cols.map((c) => c.label), { bg: "#1f2937", bold: true, color: "#ffffff" });
  data.rows.forEach((r, i) => {
    drawRow(
      [
        r.date, r.farm, n2(r.raw_qty_kg), n2(r.dry_qty_kg), n2(r.remaining_kg ?? r.dry_qty_kg),
        r.dispatch_status ?? "—", n2(r.drying_ratio), r.payment_status, n2(r.amount),
      ],
      { bg: i % 2 ? "#f9fafb" : "#ffffff" },
    );
  });
  drawRow(["Total", "", n2(t.raw), n2(t.dry), n2(t.remaining), "", n2(t.avgRatio), "", n2(t.amount)], { bg: "#f3f4f6", bold: true });

  ctx.strokeStyle = "#e5e7eb";
  ctx.lineWidth = 1;
  ctx.strokeRect(x0, headerH, tableW, y - headerH);

  const url = canvas.toDataURL("image/jpeg", 0.95);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${fileBase(data.farmer_name)}.jpg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
