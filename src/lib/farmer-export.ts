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
  paid?: number;
  pending?: number;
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
  const paid = rows.reduce((s,r)=>s+Number(r.paid??0),0);
  const pending = rows.reduce((s,r)=>s+Number(r.pending??0),0);
  return { raw, dry, remaining, amount, avgRatio, paid, pending };
}

const fileBase = (name: string) =>
  `${name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "farmer"}-collections-${new Date()
    .toISOString()
    .slice(0, 10)}`;

const HEAD = [
  "Date", "Farm", "Raw Qty\n(kg)", "Dry Qty\n(kg)",
  "Dispatch", "Drying\nRatio", "Payment", "Amount\n(₹)", "Paid\n(₹)", "Balance payable\n(₹)",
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
      Number(n2(r.raw_qty_kg)), Number(n2(r.dry_qty_kg)),
      [r.dispatch_status, r.dispatch_dates].filter(Boolean).join("\n") || "—",
      Number(n2(r.drying_ratio)), r.payment_status, Number(n2(r.amount)), Number(n2(r.paid??0)), Number(n2(r.pending??0)),
    ]),
    ["Total", "", Number(n2(t.raw)), Number(n2(t.dry)), "", Number(n2(t.avgRatio)), "", Number(n2(t.amount)), Number(n2(t.paid)), Number(n2(t.pending))],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Center every populated Excel cell, including the report title, headers,
  // body values and totals. The cast keeps compatibility with SheetJS typings.
  Object.keys(ws).forEach((address) => {
    if (address.startsWith("!")) return;
    const cell = ws[address] as any;
    if (cell) {
      cell.s = {
        ...(cell.s ?? {}),
        alignment: { ...(cell.s?.alignment ?? {}), horizontal: "center", vertical: "center" },
      };
    }
  });
  ws["!cols"] = [{ wch: 16 }, { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 20 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 19 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Collections");
  XLSX.writeFile(wb, `${fileBase(data.farmer_name)}.xlsx`, { cellStyles: true });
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
  doc.text(`Farmer: ${data.farmer_name}`, width / 2, 51, { align: "center" });
  doc.text(`Generated: ${new Date().toLocaleDateString("en-IN")}`, width / 2, 64, { align: "center" });

  let startY = 80;
  if (data.filters?.length) {
    doc.setFontSize(8);
    data.filters.forEach((f, i) => doc.text(f, width / 2, 75 + i * 9, { align: "center" }));
    startY = 81 + data.filters.length * 9;
    doc.setFontSize(10);
  }

  autoTable(doc, {
    startY,
    head: [HEAD],
    body: data.rows.map((r) => [
      r.date, r.farm, n2(r.raw_qty_kg), n2(r.dry_qty_kg),
      [r.dispatch_status, r.dispatch_dates].filter(Boolean).join("\n") || "—", n2(r.drying_ratio), r.payment_status, n2(r.amount), n2(r.paid??0), n2(r.pending??0),
    ]),
    foot: [["Total", "", n2(t.raw), n2(t.dry), "", n2(t.avgRatio), "", n2(t.amount), n2(t.paid), n2(t.pending)]],
    // Compact, high-contrast table: bold black data and clear borders on every cell.
    styles: {
      font: "helvetica",
      fontStyle: "bold",
      fontSize: 7.5,
      textColor: [0, 0, 0],
      cellPadding: 2,
      overflow: "linebreak",
      lineColor: [35, 42, 52],
      lineWidth: 0.45,
      valign: "middle",
      halign: "center",
    },
    headStyles: { fillColor: [31, 41, 55], textColor: [255, 255, 255], fontStyle: "bold", halign: "center" },
    footStyles: { fillColor: [243, 244, 246], textColor: [0, 0, 0], fontStyle: "bold", halign: "center", lineColor: [35, 42, 52], lineWidth: 0.45 },
    // Use content-sized columns and center the compact table instead of
    // stretching short text columns across the full landscape page.
    tableWidth: "wrap",
    columnStyles: {
      0: { cellWidth: 65 },
      1: { cellWidth: 55 },
      2: { cellWidth: 67, halign: "center" },
      3: { cellWidth: 65, halign: "center" },
      4: { cellWidth: 78, halign: "center" },
      5: { cellWidth: 62, halign: "center" },
      6: { cellWidth: 60, halign: "center" },
      7: { cellWidth: 70, halign: "center" },
      8: { cellWidth: 70 }, 9: { cellWidth: 80 },
    },
    margin: { left: (width - 672) / 2, right: (width - 672) / 2 },
  });

  doc.save(`${fileBase(data.farmer_name)}.pdf`);
}

/* ----------------------------------- JPEG --------------------------------- */
export async function exportFarmerJpeg(data: FarmerExportData) {
  const t = farmerExportTotals(data.rows);
  const scale = 2;
  // Crop the JPEG canvas to the compact table width plus small side margins.
  const W = 1040;
  const pad = 32;
  // Compact body rows with a slightly taller two-line heading row.
  const rowH = 21;
  const headRowH = 30;
  // Compact header: only a small gap separates the title, details, filters and table.
  const headerH = 75 + (data.filters?.length ?? 0) * 11;
  // Keep a small bottom margin instead of adding large padding on both sides.
  const H = headerH + headRowH + rowH * (data.rows.length + 1) + 14;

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

  ctx.textAlign = "center";
  ctx.font = "13px Helvetica, Arial, sans-serif";
  ctx.fillText(`Farmer: ${data.farmer_name}`, W / 2, 46);
  ctx.fillText(`Generated: ${new Date().toLocaleDateString("en-IN")}`, W / 2, 59);

  ctx.textAlign = "center";
  ctx.font = "11px Helvetica, Arial, sans-serif";
  ctx.fillStyle = "#4b5563";
  (data.filters ?? []).forEach((f, i) => ctx.fillText(f, W / 2, 72 + i * 11));

  // Column layout
  const cols = [
    { label: HEAD[0], w: 84, align: "center" as const },
    { label: HEAD[1], w: 70, align: "center" as const },
    { label: "Raw Qty\n(kg)", w: 95, align: "center" as const },
    { label: "Dry Qty\n(kg)", w: 90, align: "center" as const },
    { label: HEAD[4], w: 105, align: "center" as const },
    { label: "Drying\nRatio", w: 82, align: "center" as const },
    { label: HEAD[6], w: 90, align: "center" as const },
    { label: "Amount\n(₹)", w: 100, align: "center" as const },
    { label: HEAD[8], w: 90, align: "center" as const },
    { label: HEAD[9], w: 115, align: "center" as const },
  ];
  const tableW = cols.reduce((s, c) => s + c.w, 0);
  const x0 = (W - tableW) / 2;
  let y = headerH;

  const drawRow = (
    values: string[],
    opts: { bg?: string; bold?: boolean; color?: string; height?: number },
  ) => {
    const currentRowH = opts.height ?? rowH;
    if (opts.bg) {
      ctx.fillStyle = opts.bg;
      ctx.fillRect(x0, y, tableW, currentRowH);
    }
    ctx.fillStyle = opts.color ?? "#000000";
    // Keep every data value bold and black for clear readability.
    ctx.font = `${opts.bold === false ? "" : "bold "}10px Helvetica, Arial, sans-serif`;
    let x = x0;
    cols.forEach((c, i) => {
      // Clip each cell so long text never overlaps an adjacent column.
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, c.w, currentRowH);
      ctx.clip();
      ctx.textAlign = c.align;
      ctx.textBaseline = "middle";
      const tx = x + c.w / 2;
      const lines = String(values[i] ?? "").split("\n");
      if (lines.length > 1) {
        ctx.font = "bold 9px Helvetica, Arial, sans-serif";
        lines.forEach((line, lineIndex) => {
          const lineY = y + currentRowH / 2 + (lineIndex - (lines.length - 1) / 2) * 10;
          ctx.fillText(line, tx, lineY, c.w - 12);
        });
      } else {
        ctx.fillText(lines[0], tx, y + currentRowH / 2, c.w - 12);
      }
      ctx.restore();
      x += c.w;
    });

    // Draw each horizontal row boundary and every vertical column boundary.
    ctx.save();
    ctx.strokeStyle = "#26313f";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x0, y + currentRowH);
    ctx.lineTo(x0 + tableW, y + currentRowH);
    let borderX = x0;
    ctx.moveTo(borderX, y);
    ctx.lineTo(borderX, y + currentRowH);
    cols.forEach((c) => {
      borderX += c.w;
      ctx.moveTo(borderX, y);
      ctx.lineTo(borderX, y + currentRowH);
    });
    ctx.stroke();
    ctx.restore();
    y += currentRowH;
  };

  drawRow(cols.map((c) => c.label), {
    bg: "#1f2937",
    bold: true,
    color: "#ffffff",
    height: headRowH,
  });
  data.rows.forEach((r, i) => {
    drawRow(
      [
        r.date, r.farm, n2(r.raw_qty_kg), n2(r.dry_qty_kg),
        [r.dispatch_status, r.dispatch_dates].filter(Boolean).join("\n") || "—", n2(r.drying_ratio), r.payment_status, n2(r.amount), n2(r.paid??0), n2(r.pending??0),
      ],
      { bg: i % 2 ? "#f9fafb" : "#ffffff", bold: true, color: "#000000" },
    );
  });
  drawRow(["Total", "", n2(t.raw), n2(t.dry), "", n2(t.avgRatio), "", n2(t.amount), n2(t.paid), n2(t.pending)], { bg: "#f3f4f6", bold: true });

  ctx.strokeStyle = "#26313f";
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
