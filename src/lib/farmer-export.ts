// Farmer Export — printable single-farmer collection statement.
// Formats: Excel (.xlsx), PDF (A4 portrait) and JPEG (rendered on a raw canvas so it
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

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(COMPANY_NAME, width / 2, 48, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text(`Farmer: ${data.farmer_name}`, 40, 78);
  doc.text(`Generated: ${new Date().toLocaleDateString("en-IN")}`, width - 40, 78, { align: "right" });

  let startY = 96;
  if (data.filters?.length) {
    doc.setFontSize(9);
    data.filters.forEach((f, i) => doc.text(f, 40, 94 + i * 12));
    startY = 96 + data.filters.length * 12;
    doc.setFontSize(11);
  }

  autoTable(doc, {
    startY,
    head: [HEAD],
    body: data.rows.map((r) => [
      r.date, r.farm, n2(r.raw_qty_kg), n2(r.dry_qty_kg), n2(r.remaining_kg ?? r.dry_qty_kg),
      r.dispatch_status ?? "—", n2(r.drying_ratio), r.payment_status, n2(r.amount),
    ]),
    foot: [["Total", "", n2(t.raw), n2(t.dry), n2(t.remaining), "", n2(t.avgRatio), "", n2(t.amount)]],
    styles: { fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [31, 41, 55], textColor: 255 },
    footStyles: { fillColor: [243, 244, 246], textColor: 20, fontStyle: "bold" },
    columnStyles: {
      2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" },
      6: { halign: "right" }, 8: { halign: "right" },
    },
    margin: { left: 40, right: 40 },
  });


  doc.save(`${fileBase(data.farmer_name)}.pdf`);
}

/* ----------------------------------- JPEG --------------------------------- */
export async function exportFarmerJpeg(data: FarmerExportData) {
  const t = farmerExportTotals(data.rows);
  const scale = 2;
  const W = 1340;
  const pad = 40;
  const rowH = 30;
  const headerH = 120 + (data.filters?.length ?? 0) * 20;
  const H = headerH + rowH * (data.rows.length + 2) + pad * 2;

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
  ctx.fillText(COMPANY_NAME, W / 2, 46);

  ctx.textAlign = "left";
  ctx.font = "14px Helvetica, Arial, sans-serif";
  ctx.fillText(`Farmer: ${data.farmer_name}`, pad, 82);
  ctx.textAlign = "right";
  ctx.fillText(new Date().toLocaleDateString("en-IN"), W - pad, 82);

  ctx.textAlign = "left";
  ctx.font = "12px Helvetica, Arial, sans-serif";
  ctx.fillStyle = "#4b5563";
  (data.filters ?? []).forEach((f, i) => ctx.fillText(f, pad, 104 + i * 20));

  // Column layout
  const cols = [
    { label: HEAD[0], w: 110, align: "left" as const },
    { label: HEAD[1], w: 150, align: "left" as const },
    { label: HEAD[2], w: 120, align: "right" as const },
    { label: HEAD[3], w: 120, align: "right" as const },
    { label: HEAD[4], w: 150, align: "right" as const },
    { label: HEAD[5], w: 170, align: "left" as const },
    { label: HEAD[6], w: 120, align: "right" as const },
    { label: HEAD[7], w: 150, align: "left" as const },
    { label: HEAD[8], w: 130, align: "right" as const },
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
      // Clip each cell so a long value (farm name, dispatch dates) can never
      // bleed into the neighbouring column — that was hiding the Amount total.
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, c.w, rowH);
      ctx.clip();
      ctx.textAlign = c.align;
      const tx = c.align === "right" ? x + c.w - 10 : x + 10;
      ctx.fillText(values[i] ?? "", tx, y + rowH / 2, c.w - 20);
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
