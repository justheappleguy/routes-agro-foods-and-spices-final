import type { QueryClient } from "@tanstack/react-query";
import { getPaymentsSourceData, listDryingRows, listSortingData, listWarehouseEntries, listWarehouseStock, listSackLedger } from "@/lib/operations.functions";
import { getRecentCollections, listCollectionFarmers, getApprovedWarehousePurchaseIds } from "@/lib/purchase.functions";
import { listFarmers, listFarmBalances } from "@/lib/farmers.functions";

/** Warm only the route the authorized operator is about to visit. React Query
 * deduplicates in-flight calls and preserves the same cache keys as the pages.
 * Do not preload write-capable warehouse synchronization or all routes at login. */
export function prefetchRoutesPage(qc: QueryClient, path: string, userId: string) {
  const warm = <T>(queryKey: readonly unknown[], queryFn: () => Promise<T>) => {
    void qc.prefetchQuery({ queryKey, queryFn, staleTime: 30_000 });
  };
  switch (path) {
    case "/payments": warm(["payments", "source-data", userId], () => getPaymentsSourceData()); break;
    case "/farmers":
      warm(["payments", "source-data", userId], () => getPaymentsSourceData());
      warm(["farmers"], () => listFarmers());
      warm(["farms", "opening-balances"], () => listFarmBalances()); break;
    case "/purchase":
      warm(["farmers", "all"], () => listCollectionFarmers());
      warm(["purchases", "recent", 0, ""], () => getRecentCollections({data:{page:0,pageSize:50,search:""}}));
      warm(["warehouse_lots", "approved-ids"], async () => new Set<string>(await getApprovedWarehousePurchaseIds())); break;
    case "/drying": warm(["purchases", "drying"], () => listDryingRows()); break;
    case "/sorting": warm(["sorting", "recent"], () => listSortingData()); break;
    case "/warehousing": warm(["warehousing"], () => listWarehouseEntries()); break;
    case "/warehouse-stock": warm(["warehouse-stock"], () => listWarehouseStock()); break;
    case "/sacks": warm(["sacks", "ledger"], () => listSackLedger()); break;
  }
}
