import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * Subscribes to Postgres changes on the given tables and invalidates the
 * provided query keys whenever a change is received. Falls back to a
 * lightweight polling refetch so the dashboard still updates if Realtime
 * is temporarily unavailable.
 */
export function useRealtimeInvalidate(
  tables: string[],
  queryKeys: (string | number)[][],
  opts: { pollMs?: number } = {},
) {
  const qc = useQueryClient();
  const tablesKey = tables.join(",");
  const keysKey = JSON.stringify(queryKeys);
  // Realtime is the primary channel; polling is only a slow safety net. A fast
  // poll re-invalidated every list on screen and made the UI blink.
  const pollMs = Math.max(opts.pollMs ?? 30_000, 30_000);


  useEffect(() => {
    const invalidate = () => {
      for (const key of queryKeys) {
        qc.invalidateQueries({ queryKey: key });
      }
    };

    const channel = supabase.channel(`rt:${tablesKey}:${Math.random().toString(36).slice(2, 8)}`);
    for (const table of tables) {
      channel.on(
        "postgres_changes" as any,
        { event: "*", schema: "public", table },
        () => invalidate(),
      );
    }
    channel.subscribe();

    const poll = window.setInterval(invalidate, pollMs);
    // Catch up immediately whenever the operator returns to the tab.
    const onFocus = () => invalidate();
    window.addEventListener("focus", onFocus);

    return () => {
      window.clearInterval(poll);
      window.removeEventListener("focus", onFocus);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tablesKey, keysKey, pollMs]);
}
