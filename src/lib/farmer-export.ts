// Farmer Export — printable single-farmer collection statement.
// Formats: Excel (.xlsx), PDF (A4 portrait) and JPEG (high-res, WhatsApp friendly).
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import html2canvas from "html2canvas";

export const COMPANY_NAME = "Routes Agro Foods and Spices";

export type FarmerExportRow = {
  date: string;          // already formatted for display
  raw_qty_kg: number;
  dry_qty_kg: number;
  drying_ratio: number;
  amount: number;
};

export type FarmerExportData = {
  farmer_name: string;
  rows: FarmerExportRow[];
};

const n2 = (v: number) => (Number.isFinite(v) ? v : 0).toFixed(2);

export function farmerExportTotals(rows: FarmerExportRow[]) {
  const raw = rows.reduce((s, r) => s + (r.raw_qty_kg || 0), 0);
  const dry = rows.reduce((s, r) => s + (r.dry_qty_kg || 0), 0);
  const amount = rows.reduce((s, r) => s + (r.amount || 0), 0);
  const ratios = rows.map((r) => r.drying_ratio).filter((r) => !!r && Number.isFinite(r));
  const avgRatio = ratios.length ? ratios.reduce((s, r) => s + r, 0) / ratios.length : 0;
  return { raw, dry, amount, avgRatio };
}

const fileBase = (name: string) =>
  `${name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "farmer"}-collections-${new Date()
    .toISOString()
    .slice(0, 10)}`;

const HEAD = ["Date", "Raw Qty (kg)", "Dry Qty (kg)", "Drying Ratio", "Amount (₹)"];

/* ---------------------------------- Excel --------------------------------- */
export function exportFarmerExcel(data: FarmerExportData) {
  const t = farmerExportTotals(data.rows);
  const aoa: (string | number)[][] = [
    [COMPANY_NAME],
    [`Farmer: ${data.farmer_name}`],
    [],
    HEAD,
    ...data.rows.map((r) => [r.date, Number(n2(r.raw_qty_kg)), Number(n2(r.dry_qty_kg)), Number(n2(r.drying_ratio)), Number(n2(r.amount))]),
    ["Total", Number(n2(t.raw)), Number(n2(t.dry)), Number(n2(t.avgRatio)), Number(n2(t.amount))],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Collections");
  XLSX.writeFile(wb, `${fileBase(data.farmer_name)}.xlsx`);
}

/* ----------------------------------- PDF ---------------------------------- */
export function exportFarmerPdf(data: FarmerExportData) {
  const t = farmerExportTotals(data.rows);
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(COMPANY_NAME, width / 2, 48, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text(`Farmer: ${data.farmer_name}`, 40, 78);
  doc.text(`Generated: ${new Date().toLocaleDateString("en-IN")}`, width - 40, 78, { align: "right" });

  autoTable(doc, {
    startY: 96,
    head: [HEAD],
    body: data.rows.map((r) => [r.date, n2(r.raw_qty_kg), n2(r.dry_qty_kg), n2(r.drying_ratio), n2(r.amount)]),
    foot: [["Total", n2(t.raw), n2(t.dry), n2(t.avgRatio), n2(t.amount)]],
    styles: { fontSize: 10, cellPadding: 6 },
    headStyles: { fillColor: [31, 41, 55], textColor: 255 },
    footStyles: { fillColor: [243, 244, 246], textColor: 20, fontStyle: "bold" },
    columnStyles: {
      1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" },
    },
    margin: { left: 40, right: 40 },
  });

  doc.save(`${fileBase(data.farmer_name)}.pdf`);
}

/* ----------------------------------- JPEG --------------------------------- */
function buildHtml(data: FarmerExportData) {
  const t = farmerExportTotals(data.rows);
  const el = document.createElement("div");
  el.style.cssText =
    "position:fixed;left:-10000px;top:0;width:800px;padding:40px;background:#ffffff;color:#111827;font-family:Helvetica,Arial,sans-serif;";
  el.innerHTML = `
    <div style="text-align:center;font-size:22px;font-weight:700;letter-spacing:0.5px;">${COMPANY_NAME}</div>
    <div style="display:flex;justify-content:space-between;margin-top:18px;font-size:13px;">
      <div><strong>Farmer:</strong> ${data.farmer_name}</div>
      <div>${new Date().toLocaleDateString("en-IN")}</div>
    </div>
    <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:13px;">
      <thead>
        <tr style="background:#1f2937;color:#ffffff;">
          ${HEAD.map((h, i) => `<th style="padding:8px;text-align:${i === 0 ? "left" : "right"};">${h}</th>`).join("")}
        </tr>
      </thead>
      <tbody>
        ${data.rows
          .map(
            (r, i) => `<tr style="background:${i % 2 ? "#f9fafb" : "#ffffff"};">
              <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${r.date}</td>
              <td style="padding:8px;text-align:right;border-bottom:1px solid #e5e7eb;">${n2(r.raw_qty_kg)}</td>
              <td style="padding:8px;text-align:right;border-bottom:1px solid #e5e7eb;">${n2(r.dry_qty_kg)}</td>
              <td style="padding:8px;text-align:right;border-bottom:1px solid #e5e7eb;">${n2(r.drying_ratio)}</td>
              <td style="padding:8px;text-align:right;border-bottom:1px solid #e5e7eb;">${n2(r.amount)}</td>
            </tr>`,
          )
          .join("")}
      </tbody>
      <tfoot>
        <tr style="background:#f3f4f6;font-weight:700;">
          <td style="padding:8px;">Total</td>
          <td style="padding:8px;text-align:right;">${n2(t.raw)}</td>
          <td style="padding:8px;text-align:right;">${n2(t.dry)}</td>
          <td style="padding:8px;text-align:right;">${n2(t.avgRatio)}</td>
          <td style="padding:8px;text-align:right;">${n2(t.amount)}</td>
        </tr>
      </tfoot>
    </table>
  `;
  return el;
}

export async function exportFarmerJpeg(data: FarmerExportData) {
  const el = buildHtml(data);
  document.body.appendChild(el);
  try {
    const canvas = await html2canvas(el, { scale: 2, backgroundColor: "#ffffff" });
    const url = canvas.toDataURL("image/jpeg", 0.95);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${fileBase(data.farmer_name)}.jpg`;
    a.click();
  } finally {
    document.body.removeChild(el);
  }
}
