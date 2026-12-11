import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Neon does not provide Supabase Realtime channels. Refresh affected queries
 * periodically; on focus refresh only active, stale queries to avoid unnecessary work.
 */
export function useRealtimeInvalidate(
  _tables: string[],
  queryKeys: (string | number)[][],
  opts: { pollMs?: number } = {},
) {
  const qc = useQueryClient();
  const keysKey = JSON.stringify(queryKeys);
  const pollMs = Math.max(opts.pollMs ?? 30_000, 30_000);

  useEffect(() => {
    const invalidate = () => {
      if(document.visibilityState!=="visible")return;
      for (const key of queryKeys) qc.invalidateQueries({ queryKey: key });
    };
    const poll = window.setInterval(invalidate, pollMs);
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      for (const key of queryKeys) void qc.refetchQueries({ queryKey: key, type: "active", stale: true });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("focus", onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keysKey, pollMs]);
}
