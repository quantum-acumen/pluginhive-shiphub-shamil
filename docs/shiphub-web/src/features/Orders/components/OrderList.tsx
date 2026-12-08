import { Link } from 'react-router-dom';
import { UNCHANGEABLE_STATUSES, type OrderSummary } from '@/types/order.types';
import { StatusBadge } from '@/components/ui/StatusBadge/StatusBadge';
import { Button } from '@/components/ui/Button/Button';
import { DataTable, type Column } from '@/components/ui/Table/DataTable';
import styles from './OrderList.module.css';

type OrderListProps = Readonly<{
  orders: OrderSummary[];
  hasFilters: boolean;
  pendingId: string | null;
  onMarkAsShipped: (orderId: string) => void;
}>;

export function OrderList({ orders, hasFilters, pendingId, onMarkAsShipped }: OrderListProps) {
  const columns: Column<OrderSummary>[] = [
    {
      key: 'id',
      header: 'Order',
      cell: (o) => <Link to={o.id} className={styles.id}>{o.id}</Link>,
    },
    { key: 'customer', header: 'Customer', cell: (o) => o.customer },
    { key: 'status', header: 'Status', cell: (o) => <StatusBadge status={o.status} /> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'center',
      cell: (o) => (
        <div className={styles.actions}>
          {!UNCHANGEABLE_STATUSES.includes(o.status) && (
            <Button
              variant="outline"
              size="sm"
              loading={pendingId === o.id}
              loadingText="Updating…"
              onClick={() => onMarkAsShipped(o.id)}
              className={styles.action}
            >
              Mark as shipped
            </Button>
          )}
          <Link to={o.id} className={styles.view}>View Items</Link>
        </div>
      ),
    },
  ];

  return (
    <DataTable
      caption="Orders"
      columns={columns}
      rows={orders}
      getRowKey={(o) => o.id}
      emptyMessage={hasFilters ? 'No orders match your filters.' : 'No orders yet.'}
    />
  );
}