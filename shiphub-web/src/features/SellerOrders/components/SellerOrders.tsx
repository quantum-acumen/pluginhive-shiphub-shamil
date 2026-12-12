import { useMemo, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { AsyncState } from '@/components/ui/AsyncState/AsyncState';
import { Pagination } from '@/components/ui/Button/Pagination';
import { fetchSellerItems } from '@/api/sellerOrderItems';
import type { SellerItem } from '@/types/seller.types';
import { SellerItemList } from './SellerItemsList'
import { SellerOrdersToolbar } from './SellerOrderToolbar';
import { ItemStatus } from '@/types';
import { ShippingRatesModal } from '@/components/modals/ShippingRate/ShippingRateModal';
import styles from './SellerOrders.module.css';
import { useLiveSellerItems } from '@/hooks/useLiveSellerItems';
import { ShipmentHistoryModal } from '@/components/modals/ShipmentHistory/ShipmentHistoryModal';

export function SellerOrders() {
  const { accessToken } = useAuth();

  const [status, setStatus] = useState<ItemStatus | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [rateItem, setRateItem] = useState<SellerItem | null>(null);
  const [statusOverrides, setStatusOverrides] = useState<Record<string, ItemStatus>>({});
  const [historyItem, setHistoryItem] = useState<SellerItem | null>(null);

  const debouncedSearch = useDebouncedValue(search, 400);

  // back to page 1 when filters change (same pattern as Orders, no extra request)
  const filterKey = `${status}|${debouncedSearch}`;
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (prevFilterKey !== filterKey) {
    setPrevFilterKey(filterKey);
    setPage(1);
  }

  const itemsQuery = useAsync(fetchSellerItems, {
        auto: [{ status, searchQuery: debouncedSearch, page, limit }, accessToken!],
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

  const hasFilters = Boolean(search || status);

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

        <SellerOrdersToolbar
            search={search}
            status={status}
            onSearchChange={setSearch}
            onStatusChange={setStatus}
        />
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