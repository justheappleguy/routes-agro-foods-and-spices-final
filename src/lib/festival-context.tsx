import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { db } from "@/lib/db";
import {
  resolveActiveFestivals,
  todayIso,
} from "@/lib/festival/calendar";
import type {
  ActiveFestival,
  FestivalCalendarRow,
  FestivalSetting,
} from "@/lib/festival/types";
import { syncFestivalCalendar } from "@/lib/festival/festival.functions";

type FestivalContextValue = {
  loading: boolean;
  today: string;
  realToday: string;
  dateOverride: string | null;
  setDateOverride: (value: string | null) => void;
  settings: FestivalSetting[];
  calendar: FestivalCalendarRow[];
  active: ActiveFestival[];
  minimized: boolean;
  hidden: boolean;
  setMinimized: (value: boolean) => void;
  setHidden: (value: boolean) => void;
  refresh: () => Promise<void>;
};

const FestivalContext = createContext<FestivalContextValue | undefined>(
  undefined,
);

const MINIMIZED_KEY = "routes.festival.minimized";
const HIDDEN_KEY = "routes.festival.hidden";
const SYNC_KEY = "routes.festival.synced";
const OVERRIDE_KEY = "routes.festival.dateOverride";

export function FestivalProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<FestivalSetting[]>([]);
  const [calendar, setCalendar] = useState<FestivalCalendarRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [realToday, setRealToday] = useState(() => todayIso());
  const [dateOverride, setDateOverrideState] = useState<string | null>(null);
  const [minimized, setMinimizedState] = useState(false);
  const [hidden, setHiddenState] = useState(false);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(OVERRIDE_KEY);
      if (stored && /^\d{4}-\d{2}-\d{2}$/.test(stored)) setDateOverrideState(stored);
      setMinimizedState(sessionStorage.getItem(MINIMIZED_KEY) === "1");
      setHiddenState(sessionStorage.getItem(HIDDEN_KEY) === "1");
    } catch {
      /* storage unavailable — defaults are fine */
    }
  }, []);

  const setMinimized = useCallback((value: boolean) => {
    setMinimizedState(value);
    try {
      sessionStorage.setItem(MINIMIZED_KEY, value ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, []);

  const setHidden = useCallback((value: boolean) => {
    setHiddenState(value);
    try {
      sessionStorage.setItem(HIDDEN_KEY, value ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, []);

  const load = useCallback(async () => {
    const year = new Date().getFullYear();

    const [settingsResult, calendarResult] = await Promise.all([
      db.from("festival_settings").select("*").eq("is_enabled", true),
      db
        .from("festival_calendar")
        .select("*")
        .in("year", [year - 1, year, year + 1]),
    ]);

    if (!settingsResult.error) {
      setSettings((settingsResult.data ?? []) as FestivalSetting[]);
    }
    if (!calendarResult.error) {
      setCalendar((calendarResult.data ?? []) as FestivalCalendarRow[]);
    }

    return {
      settings: (settingsResult.data ?? []) as FestivalSetting[],
      calendar: (calendarResult.data ?? []) as FestivalCalendarRow[],
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        const result = await load();
        if (!mounted) return;

        // Yearly synchronisation: only when this year has no cached dates.
        const year = new Date().getFullYear();
        const hasYear = result.calendar.some((row) => row.year === year);
        const syncedFlag = (() => {
          try {
            return sessionStorage.getItem(SYNC_KEY) === String(year);
          } catch {
            return false;
          }
        })();

        if (!hasYear && !syncedFlag && result.settings.length > 0) {
          try {
            sessionStorage.setItem(SYNC_KEY, String(year));
          } catch {
            /* ignore */
          }
          try {
            await syncFestivalCalendar({ data: { year } });
            if (mounted) await load();
          } catch (error) {
            // Cached dates keep working; never break the app.
            console.error("[festival] calendar sync failed:", error);
          }
        }
      } catch (error) {
        console.error("[festival] unable to load celebrations:", error);
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [load]);

  // Roll over the active day without reloading the app.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = todayIso();
      setRealToday((current) => (current === next ? current : next));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const setDateOverride = useCallback((value: string | null) => {
    setDateOverrideState(value);
    try {
      if (value) sessionStorage.setItem(OVERRIDE_KEY, value);
      else sessionStorage.removeItem(OVERRIDE_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const today = dateOverride ?? realToday;

  const active = useMemo(
    () => resolveActiveFestivals(settings, calendar, today),
    [settings, calendar, today],
  );

  const value = useMemo<FestivalContextValue>(
    () => ({
      loading,
      today,
      realToday,
      dateOverride,
      setDateOverride,
      settings,
      calendar,
      active,
      minimized,
      hidden,
      setMinimized,
      setHidden,
      refresh: async () => {
        await load();
      },
    }),
    [
      loading,
      today,
      realToday,
      dateOverride,
      setDateOverride,
      settings,
      calendar,
      active,
      minimized,
      hidden,
      setMinimized,
      setHidden,
      load,
    ],
  );

  return (
    <FestivalContext.Provider value={value}>
      {children}
    </FestivalContext.Provider>
  );
}

export function useFestival(): FestivalContextValue {
  const context = useContext(FestivalContext);
  if (!context) {
    throw new Error("useFestival must be used within FestivalProvider");
  }
  return context;
}
