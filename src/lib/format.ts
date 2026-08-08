/**
 * Local (device timezone) ISO date — `new Date().toISOString()` is UTC and
 * returns yesterday's date in India between midnight and 05:30, which broke
 * date pickers that use it as the default value or `max`.
 */
export const todayIso = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const inr = (n: number | string | null | undefined) => {

  const v = Number(n ?? 0);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(v);
};

export const inrShort = (n: number) => {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2)}L`;
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}k`;
  return `₹${n.toFixed(0)}`;
};

export const kg = (n: number | string | null | undefined) =>
  `${Number(n ?? 0).toFixed(2)} kg`;

export const fmtDate = (d: string | Date) => {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** 12-hour AM/PM time. Accepts a Date, ISO string, or "HH:mm[:ss]" clock string. */
export const fmtTime = (t: string | Date | null | undefined) => {
  if (!t) return "";
  let date: Date;
  if (t instanceof Date) date = t;
  else if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) {
    const [h, m] = t.split(":").map(Number);
    date = new Date(); date.setHours(h, m, 0, 0);
  } else date = new Date(t);
  if (isNaN(date.getTime())) return String(t);
  return date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
};

export const fmtDateTime = (d: string | Date | null | undefined) => {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  if (isNaN(date.getTime())) return String(d);
  return `${fmtDate(date)}, ${fmtTime(date)}`;
};
