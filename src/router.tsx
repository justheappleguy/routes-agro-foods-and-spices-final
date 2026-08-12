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
        gcTime: 10 * 60_000,
        refetchOnWindowFocus: false,
        // `true` (not false): fresh data is served instantly from cache, but a
        // query invalidated while unmounted (e.g. a farmer created on another
        // page) refetches as soon as the page mounts again.
        refetchOnMount: true,
        placeholderData: (prev: unknown) => prev,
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

