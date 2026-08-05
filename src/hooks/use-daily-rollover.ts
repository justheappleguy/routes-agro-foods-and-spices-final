import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Current calendar day in India, as YYYY-MM-DD. */
export function istDateKey(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Milliseconds until the next 12:00 AM IST. */
export function msUntilIstMidnight(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const nextIstMidnightUtc = Date.UTC(
    ist.getUTCFullYear(),
    ist.getUTCMonth(),
    ist.getUTCDate() + 1,
    0, 0, 0, 0,
  ) - IST_OFFSET_MS;
  return Math.max(1000, nextIstMidnightUtc - now.getTime());
}

/**
 * Rolls the application over to the next day at 12:00 AM IST: every cached
 * query is refetched so day-based figures (storage days, live charges,
 * "today" dashboards) recalculate without a manual reload. Also re-checks on
 * tab focus, so a device that was asleep across midnight catches up instantly.
 */
export function useDailyRollover() {
  const qc = useQueryClient();

  useEffect(() => {
    let currentDay = istDateKey();
    let timer: number | undefined;

    const rollover = () => {
      currentDay = istDateKey();
      qc.invalidateQueries();
      schedule();
    };

    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(rollover, msUntilIstMidnight());
    };

    const onFocus = () => {
      if (istDateKey() !== currentDay) rollover();
    };

    schedule();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [qc]);
}
