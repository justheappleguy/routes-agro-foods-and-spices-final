import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

const HOLIDAY_SOURCE = (year: number) =>
  `https://date.nager.at/api/v3/PublicHolidays/${year}/IN`;

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

type HolidayItem = { date?: string; name?: string; localName?: string };

async function getAuthorizedDb(allowedRoles: string[] = ["admin", "owner", "staff", "accountant"]) {
  const [{ auth }, { appPool }] = await Promise.all([
    import("@/lib/auth.server"),
    import("@/lib/db.server"),
  ]);
  const session = await auth.api.getSession({ headers: getRequestHeaders() });
  if (!session) throw new Error("Unauthorized");
  const result = await appPool.query<{ role: string }>(
    "select role::text as role from public.user_roles where user_id = $1",
    [session.user.id],
  );
  const roles = result.rows.map((row) => row.role);
  if (!roles.some((role) => allowedRoles.includes(role))) throw new Error("Forbidden");
  return { appPool, session, roles };
}

/**
 * Sync public Indian holiday dates into Neon. Existing manual overrides are
 * never overwritten; a failed upstream request leaves cached dates intact.
 */
export const syncFestivalCalendar = createServerFn({ method: "POST" })
  .validator((input: { year?: number; force?: boolean } | undefined) => ({
    year: input?.year,
    force: input?.force ?? false,
  }))
  .handler(async ({ data }) => {
    const { appPool } = await getAuthorizedDb();
    const year = data.year ?? new Date().getUTCFullYear();
    const settingsResult = await appPool.query(
      "select festival_key, festival_name, match_aliases, fixed_month, fixed_day from public.festival_settings",
    );
    const existingResult = await appPool.query(
      "select festival_key, is_manual_override from public.festival_calendar where year = $1",
      [year],
    );
    const overridden = new Set(
      existingResult.rows.filter((row) => row.is_manual_override).map((row) => row.festival_key as string),
    );

    let holidays: HolidayItem[] = [];
    let sourceOk = true;
    try {
      const response = await fetch(HOLIDAY_SOURCE(year), { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`Holiday source ${response.status}`);
      holidays = (await response.json()) as HolidayItem[];
    } catch (error) {
      sourceOk = false;
      console.error("[festival-sync] holiday source unavailable:", error);
    }

    let synced = 0;
    for (const setting of settingsResult.rows) {
      const key = String(setting.festival_key);
      if (overridden.has(key)) continue;
      const aliases: string[] = (setting.match_aliases ?? []).map((value: string) => normalize(value));
      let matchedDate: string | null = null;
      if (sourceOk) {
        for (const holiday of holidays) {
          const names = [holiday.name, holiday.localName].filter(Boolean).map((value) => normalize(String(value)));
          const hit = names.some((name) => aliases.some((alias) =>
            alias.length > 2 && (name === alias || name.includes(alias) || alias.includes(name)),
          ));
          if (hit && holiday.date && /^\d{4}-\d{2}-\d{2}$/.test(holiday.date)) {
            matchedDate = holiday.date;
            break;
          }
        }
      }
      if (!matchedDate && setting.fixed_month && setting.fixed_day) {
        matchedDate = `${year}-${String(setting.fixed_month).padStart(2, "0")}-${String(setting.fixed_day).padStart(2, "0")}`;
      }
      if (!matchedDate) continue;

      await appPool.query(
        `insert into public.festival_calendar
          (festival_key, festival_name, year, festival_date, source, is_manual_override, last_synced_at, updated_at)
         values ($1,$2,$3,$4,$5,false,now(),now())
         on conflict (festival_key, year) do update set
          festival_name = excluded.festival_name,
          festival_date = excluded.festival_date,
          source = excluded.source,
          is_manual_override = false,
          last_synced_at = now(),
          updated_at = now()
         where public.festival_calendar.is_manual_override = false`,
        [key, setting.festival_name, year, matchedDate, sourceOk ? "nager.date" : "fixed"],
      );
      synced++;
    }
    return { year, sourceOk, synced, preserved: overridden.size };
  });

/** Admin-only manual festival date override. */
export const saveFestivalDate = createServerFn({ method: "POST" })
  .validator((input: {
    festivalKey: string;
    festivalName: string;
    year: number;
    festivalDate: string;
  }) => input)
  .handler(async ({ data }) => {
    const { appPool } = await getAuthorizedDb(["admin", "owner"]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.festivalDate)) {
      throw new Error("Invalid festival date");
    }
    await appPool.query(
      `insert into public.festival_calendar
        (festival_key, festival_name, year, festival_date, source, is_manual_override, last_synced_at, updated_at)
       values ($1,$2,$3,$4,'manual',true,now(),now())
       on conflict (festival_key, year) do update set
        festival_name = excluded.festival_name,
        festival_date = excluded.festival_date,
        source = 'manual',
        is_manual_override = true,
        last_synced_at = now(),
        updated_at = now()`,
      [data.festivalKey, data.festivalName, data.year, data.festivalDate],
    );
    return { ok: true };
  });


/** Load festival settings and the surrounding calendar years from Neon. */
export const getFestivalContextData = createServerFn({ method: "GET" })
  .handler(async () => {
    const { appPool } = await getAuthorizedDb();
    const year = new Date().getFullYear();
    const [settingsResult, calendarResult] = await Promise.all([
      appPool.query(
        "select * from public.festival_settings where is_enabled = true order by festival_name",
      ),
      appPool.query(
        "select * from public.festival_calendar where year = any($1::int[]) order by festival_date",
        [[year - 1, year, year + 1]],
      ),
    ]);
    return {
      settings: settingsResult.rows,
      calendar: calendarResult.rows,
    };
  });

