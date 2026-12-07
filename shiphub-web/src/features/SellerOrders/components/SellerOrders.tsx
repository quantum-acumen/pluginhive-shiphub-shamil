import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { AsyncState } from '@/components/ui/AsyncState/AsyncState';
import { Pagination } from '@/components/ui/Button/Pagination';
import { fetchSellerItems } from '@/api/sellerOrderItems';
import type { SellerItem } from '@/types/seller.types';
import { SellerItemList, sellerItemKey } from './SellerItemsList'
import styles from './SellerOrders.module.css';
import { SellerOrdersToolbar } from './SellerOrderToolbar';
import { ItemStatus } from '@/types';

const STATUS_OPTIONS = ['', 'Pending', 'Processing', 'Shipped'];

export function SellerOrders() {
  const { accessToken } = useAuth();

  const [status, setStatus] = useState<ItemStatus | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const debouncedSearch = useDebouncedValue(search, 400);

  // back to page 1 when filters change (same pattern as Orders, no extra request)
  const filterKey = `${status}|${debouncedSearch}`;
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (prevFilterKey !== filterKey) {
    setPrevFilterKey(filterKey);
    setPage(1);
  }

  const itemsQuery = useAsync(fetchSellerItems, {
    auto: [{ status, searchQuery: debouncedSearch, page, limit }, accessToken!!],
  });
//   const shipMutation = useAsync(markItemShipped);

  const result = itemsQuery.data;
  const rows = result?.data ?? [];
  const hasFilters = Boolean(search || status);

  const handleMarkAsShipped = async (item: SellerItem) => {
    setPendingKey(sellerItemKey(item));
    // const updated = await shipMutation.run(
    //   { orderId: item.orderId, itemId: item.item_id },
    //   accessToken!!,
    // );
    // setPendingKey(null);
    // if (updated) itemsQuery.refetch();
  };

  const handleLimitChange = (next: number) => {
    setLimit(next);
    setPage(1);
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
            pendingKey={pendingKey}
            onMarkAsShipped={handleMarkAsShipped}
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
      </AsyncState>
    </section>
  );
}