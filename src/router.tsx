import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // Keep data fresh for 30s to avoid flicker & duplicate fetches when
        // navigating between pages that share queries.
        staleTime: 30_000,
        // Keep results in memory much longer so revisiting a page renders
        // instantly from cache while any refetch happens in the background.
        gcTime: 30 * 60_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        // `true` (not false): fresh data is served instantly from cache, but a
        // query invalidated while unmounted (e.g. a farmer created on another
        // page) refetches as soon as the page mounts again.
        refetchOnMount: true,
        // Do not reuse data from a different farmer/filter while its query loads.
        retry: 1,
      },
      mutations: { retry: 0 },

    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 30_000,
  });

  return router;
};

