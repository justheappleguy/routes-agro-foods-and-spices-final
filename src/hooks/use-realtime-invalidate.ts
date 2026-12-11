import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Neon does not provide Supabase Realtime channels. Refresh affected queries
 * periodically and immediately when the operator returns to the browser tab.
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
    const onFocus = () => invalidate();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("focus", onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keysKey, pollMs]);
}
