import { useMemo, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { AsyncState } from '@/components/ui/AsyncState/AsyncState';
import { Pagination } from '@/components/ui/Button/Pagination';
import { fetchSellerItems } from '@/api/sellerOrderItems';
import type { SellerItem, SellerItemFilters } from '@/types/seller.types';
import { SellerItemList } from './SellerItemsList'
import { SellerOrdersToolbar } from './SellerOrderToolbar';
import { ItemStatus } from '@/types';
import { ShippingRatesModal } from '@/components/modals/ShippingRate/ShippingRateModal';
import styles from './SellerOrders.module.css';
import { useLiveSellerItems } from '@/hooks/useLiveSellerItems';
import { ShipmentHistoryModal } from '@/components/modals/ShipmentHistory/ShipmentHistoryModal';

const EMPTY_FILTERS: SellerItemFilters = {
  search: '', customer: '', product: '', status: '', carrier: '', trackingNumber: '', from: '', to: '',
};

export function SellerOrders() {
  const { accessToken } = useAuth();

  const [filters, setFilters] = useState<SellerItemFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [rateItem, setRateItem] = useState<SellerItem | null>(null);
  const [statusOverrides, setStatusOverrides] = useState<Record<string, ItemStatus>>({});
  const [historyItem, setHistoryItem] = useState<SellerItem | null>(null);

  // Typed fields wait for a pause; selects and dates apply at once.
  const debouncedSearch = useDebouncedValue(filters.search, 400);
  const debouncedCustomer = useDebouncedValue(filters.customer, 400);
  const debouncedProduct = useDebouncedValue(filters.product, 400);
  const debouncedTracking = useDebouncedValue(filters.trackingNumber, 400);
  const query: SellerItemFilters = {
    ...filters,
    search: debouncedSearch,
    customer: debouncedCustomer,
    product: debouncedProduct,
    trackingNumber: debouncedTracking,
  };
  const { status } = filters;

  const setFilter = <K extends keyof SellerItemFilters>(key: K, value: SellerItemFilters[K]) =>
    setFilters((prev) => ({ ...prev, [key]: value }));

  // back to page 1 when filters change (same pattern as Orders, no extra request)
  const filterKey = JSON.stringify(query);
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (prevFilterKey !== filterKey) {
    setPrevFilterKey(filterKey);
    setPage(1);
  }

  const itemsQuery = useAsync(fetchSellerItems, {
        auto: [{ ...query, page, limit }, accessToken!],
  });

  const result = itemsQuery.data;

  const itemsWithOverrides = useMemo(
        () =>
            (result?.data ?? []).map((item) => ({
            ...item,
            ...(statusOverrides[item.item_id] && {
                status: statusOverrides[item.item_id],
            }),
            })),
        [result?.data, statusOverrides]
    );

  const rows = useLiveSellerItems(itemsWithOverrides, status);

  const hasFilters = Object.values(filters).some(Boolean);

  const handleLimitChange = (next: number) => {
    setLimit(next);
    setPage(1);
  };

  const handleItemPurchased = (itemId: string, nextStatus: ItemStatus) => {
    setStatusOverrides((prev) => ({
        ...prev,
        [itemId]: nextStatus,
    }));
    };

  return (
    <section className={styles.page}>
    <header className={styles.header}>
        <h1 className={styles.title}>My orders</h1>

        <SellerOrdersToolbar filters={filters} onChange={setFilter} />
    </header>

      {/* {shipMutation.error && (
        <p className={styles.error} role="alert">
          Couldn’t update the item: {shipMutation.error.message}
        </p>
      )} */}

    <AsyncState
        what="orders"
        loading={itemsQuery.loading && !result}
        error={itemsQuery.error}
        onRetry={itemsQuery.refetch}
    >
        <div
            className={itemsQuery.loading ? styles.refreshing : undefined}
            aria-busy={itemsQuery.loading}
        >
            <SellerItemList
                rows={rows}
                hasFilters={hasFilters}
                onViewRates={setRateItem}
                onViewShipment={setHistoryItem}
            />
        </div>

        {result && rows.length > 0 && (
            <Pagination
            pagination={result}
            count={rows.length}
            loading={itemsQuery.loading}
            handlePageChange={setPage}
            handleLimitChange={handleLimitChange}
            />
        )}

        {rateItem && (
            <ShippingRatesModal
                item={rateItem}
                onClose={() => setRateItem(null)}
    //   onPurchased: (item_id: string, status: ItemStatus) => void;      // parent refetches the list
                onPurchased={handleItemPurchased} // 
            />
        )}

        {historyItem && (
            <ShipmentHistoryModal
                item={historyItem}
                onClose={() => setHistoryItem(null)}
            />
        )}
    </AsyncState>
    </section>
  );
}