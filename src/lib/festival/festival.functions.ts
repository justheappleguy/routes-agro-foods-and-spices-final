import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const FESTIVAL_ADMIN_EMAIL = "preejithmohan98@gmail.com";

const HOLIDAY_SOURCE = (year: number) =>
  `https://date.nager.at/api/v3/PublicHolidays/${year}/IN`;

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type HolidayItem = { date?: string; name?: string; localName?: string };

/**
 * Fetches the current year's Indian holiday dates from a public calendar
 * source and stores them. Rows flagged `is_manual_override` are preserved.
 *
 * Safe to call from any signed-in user (idempotent); it never deletes data,
 * and a failed fetch simply leaves the previously cached dates in place.
 */
export const syncFestivalCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { year?: number; force?: boolean } | undefined) => ({
    year: input?.year,
    force: input?.force ?? false,
  }))
  .handler(async ({ data, context }) => {
    const year = data.year ?? new Date().getUTCFullYear();
    const db = context.supabase as any;

    const { data: settings, error: settingsError } = await db
      .from("festival_settings")
      .select("festival_key, festival_name, match_aliases, fixed_month, fixed_day");

    if (settingsError) throw new Error(settingsError.message);

    const { data: existing } = await db
      .from("festival_calendar")
      .select("festival_key, is_manual_override")
      .eq("year", year);

    const overridden = new Set(
      (existing ?? [])
        .filter((row: any) => row.is_manual_override)
        .map((row: any) => row.festival_key as string),
    );

    let holidays: HolidayItem[] = [];
    let sourceOk = true;

    try {
      const response = await fetch(HOLIDAY_SOURCE(year), {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Holiday source ${response.status}`);
      holidays = (await response.json()) as HolidayItem[];
    } catch (error) {
      sourceOk = false;
      console.error("[festival-sync] holiday source unavailable:", error);
    }

    const rows: Record<string, unknown>[] = [];

    for (const setting of settings ?? []) {
      const key = setting.festival_key as string;
      if (overridden.has(key)) continue;

      const aliases: string[] = (setting.match_aliases ?? []).map(normalize);
      let matchedDate: string | null = null;

      if (sourceOk) {
        for (const holiday of holidays) {
          const names = [holiday.name, holiday.localName]
            .filter(Boolean)
            .map((value) => normalize(String(value)));

          const hit = names.some((name) =>
            aliases.some(
              (alias) =>
                alias.length > 2 &&
                (name === alias || name.includes(alias) || alias.includes(name)),
            ),
          );

          if (hit && holiday.date && /^\d{4}-\d{2}-\d{2}$/.test(holiday.date)) {
            matchedDate = holiday.date;
            break;
          }
        }
      }

      // Fixed Gregorian festivals never need the online source.
      if (!matchedDate && setting.fixed_month && setting.fixed_day) {
        matchedDate = `${year}-${String(setting.fixed_month).padStart(2, "0")}-${String(
          setting.fixed_day,
        ).padStart(2, "0")}`;
      }

      if (!matchedDate) continue;

      rows.push({
        festival_key: key,
        festival_name: setting.festival_name,
        year,
        festival_date: matchedDate,
        source: sourceOk ? "nager.date" : "fixed",
        is_manual_override: false,
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }

    if (rows.length > 0) {
      const { error } = await db
        .from("festival_calendar")
        .upsert(rows, { onConflict: "festival_key,year" });

      // Non-admin users cannot write (row level security); that is fine —
      // the cached dates keep working for them.
      if (error && !/row-level security|permission/i.test(error.message)) {
        throw new Error(error.message);
      }
    }

    return {
      year,
      sourceOk,
      synced: rows.length,
      preserved: overridden.size,
    };
  });

/** Admin-only write used by the Festival Settings page. */
export const saveFestivalDate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      festivalKey: string;
      festivalName: string;
      year: number;
      festivalDate: string;
      startDate?: string | null;
      endDate?: string | null;
    }) => input,
  )

  .handler(async ({ data, context }) => {
    const email = String(
      (context.claims as any)?.email ?? "",
    ).toLowerCase();

    if (email !== FESTIVAL_ADMIN_EMAIL) {
      throw new Error("Forbidden");
    }

    const { error } = await (context.supabase as any)
      .from("festival_calendar")
      .upsert(
        {
          festival_key: data.festivalKey,
          festival_name: data.festivalName,
          year: data.year,
          festival_date: data.festivalDate,
          source: "manual",
          is_manual_override: true,
          last_synced_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "festival_key,year" },
      );

    if (error) throw new Error(error.message);

    // Display window (start / end) lives on the festival configuration row.
    const { error: windowError } = await (context.supabase as any)
      .from("festival_settings")
      .update({
        start_date_override: data.startDate || null,
        end_date_override: data.endDate || null,
        updated_at: new Date().toISOString(),
      })
      .eq("festival_key", data.festivalKey);

    if (windowError) throw new Error(windowError.message);
    return { ok: true };

  });
