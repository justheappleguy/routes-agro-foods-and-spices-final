import type {
  ActiveFestival,
  FestivalCalendarRow,
  FestivalSetting,
} from "./types";

/** Local (device timezone) ISO date — the app treats "today" as local. */
export function todayIso(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resolves the festival date for a given year:
 *   1. a stored calendar row (synced or manually overridden)
 *   2. a fixed Gregorian month/day defined on the setting
 */
export function resolveFestivalDate(
  setting: FestivalSetting,
  calendar: FestivalCalendarRow[],
  year: number,
): string | null {
  const row = calendar.find(
    (item) => item.festival_key === setting.festival_key && item.year === year,
  );

  if (row?.festival_date) return row.festival_date.slice(0, 10);

  if (setting.fixed_month && setting.fixed_day) {
    return `${year}-${String(setting.fixed_month).padStart(2, "0")}-${String(
      setting.fixed_day,
    ).padStart(2, "0")}`;
  }

  return null;
}

export function festivalWindow(
  setting: FestivalSetting,
  festivalDate: string,
): { startDate: string; endDate: string } {
  return {
    startDate:
      setting.start_date_override?.slice(0, 10) ??
      addDaysIso(festivalDate, -Math.abs(setting.start_offset_days ?? 0)),
    endDate:
      setting.end_date_override?.slice(0, 10) ??
      addDaysIso(festivalDate, Math.abs(setting.end_offset_days ?? 0)),
  };
}

/**
 * Every celebration active on `today`, highest priority first.
 * The first gets the right corner, the second the left corner.
 */
export function resolveActiveFestivals(
  settings: FestivalSetting[],
  calendar: FestivalCalendarRow[],
  today = todayIso(),
): ActiveFestival[] {
  const year = Number(today.slice(0, 4));
  const candidateYears = [year - 1, year, year + 1];
  const found: Omit<ActiveFestival, "side">[] = [];

  for (const setting of settings) {
    if (!setting.is_enabled) continue;

    for (const candidateYear of candidateYears) {
      const date = resolveFestivalDate(setting, calendar, candidateYear);
      if (!date) continue;

      const { startDate, endDate } = festivalWindow(setting, date);
      if (today < startDate || today > endDate) continue;

      found.push({
        key: setting.festival_key,
        name: setting.festival_name,
        greeting: setting.greeting,
        effect: setting.effect_type ?? "particles",
        intensity: setting.intensity ?? "medium",
        priority: setting.priority ?? 50,
        date,
        startDate,
        endDate,
      });
      break;
    }
  }

  found.sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key));

  return found.map((festival, index) => ({
    ...festival,
    side: index === 1 ? "left" : "right",
  }));
}
