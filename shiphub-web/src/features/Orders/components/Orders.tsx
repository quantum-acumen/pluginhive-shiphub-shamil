import { useState } from 'react';
import type { OrderStatus, Priority } from '../../../types';
import { fetchOrders } from '../../../api/orders';
import { useAsync } from '../../../hooks/useAsync';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { AddNewOrder } from '../../../components/modals/AddNewOrder';
import { AsyncState } from '../../../components/ui/AsyncState/AsyncState';
import { OrdersToolbar } from './OrdersToolbar';
import { StatusSummary } from '../../../components/ui/StatusSummary/StatusSummary ';
import { OrderList } from './OrderList';
import { Pagination } from '../../../components/ui/Button/Pagination/Pagination';
import { Button } from '../../../components/ui/Button/Button';
import styles from './Orders.module.css';
import { useAuth } from '@/hooks/useAuth';

export function Orders() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [priority, setPriority] = useState<Priority | ''>('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [pendingId] = useState<string | null>(null);

  const debouncedSearch = useDebouncedValue(search, 400);
  
  const { accessToken } = useAuth();

  // Go back to page 1 whenever the filters change (adjusting state during render avoids an extra request)
  const filterKey = `${status}|${priority}|${debouncedSearch}`;
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (prevFilterKey !== filterKey) {
    setPrevFilterKey(filterKey);
    setPage(1);
  }

  const ordersQuery = useAsync(fetchOrders, {
    auto: [{ status, priority, searchQuery: debouncedSearch, page, limit }, accessToken!],
  });

  const result = ordersQuery.data;
  const orders = result?.data ?? [];
  const hasFilters = Boolean(search || status || priority);

  const handleOrderCreated = () => {
    setIsModalOpen(false);
    setPage(1); // newest orders are on the first page
    ordersQuery.refetch();
  };

  const handleLimitChange = (next: number) => {
    setLimit(next);
    setPage(1);
  };

  return (
    <div className={styles.page}>
      <div className={styles.actionBar}>
        <Button onClick={() => setIsModalOpen(true)}>Add new order</Button>
      </div>

      <div className={styles.summaryBar}>
        <OrdersToolbar
          search={search}
          status={status}
          priority={priority}
          onSearchChange={setSearch}
          onStatusChange={setStatus}
          onPriorityChange={setPriority}
        />
        <StatusSummary
          totalOrders={result?.total ?? 0}
          itemCounts={result?.itemStatusCounts ?? []}
        />
      </div>

      <AsyncState
        what="orders"
        loading={ordersQuery.loading && !result}
        error={ordersQuery.error}
        onRetry={ordersQuery.refetch}
      >
        <div className={ordersQuery.loading ? styles.refreshing : undefined} aria-busy={ordersQuery.loading}>
            <OrderList
                orders={orders}
                hasFilters={hasFilters}
                pendingId={pendingId}
            />
        </div>

        {result && orders.length > 0 && (
          <Pagination
            pagination={result}
            count={orders.length}
            loading={ordersQuery.loading}
            handlePageChange={setPage}
            handleLimitChange={handleLimitChange}
          />
        )}
      </AsyncState>

      {isModalOpen && (
        <AddNewOrder
          onCreated={handleOrderCreated}
          onClose={() => setIsModalOpen(false)}
        />
      )}
    </div>
  );
}