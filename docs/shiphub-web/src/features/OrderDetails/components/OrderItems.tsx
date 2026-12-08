import type { OrderItem } from '@/types';
import { StatusBadge } from '@/components/ui/StatusBadge/StatusBadge';
import { PickupHub } from '@/components/ui/PickupHub';
import { DataTable, type Column } from '@/components/ui/Table/DataTable';
import styles from './OrderItems.module.css';

const columns: Column<OrderItem>[] = [
  { key: 'name', header: 'Item', className: styles.name, cell: (i) => i.name },
  { key: 'type', header: 'Type', cell: (i) => i.type },
  { key: 'status', header: 'Status', cell: (i) => <StatusBadge status={i.status} /> },
  { key: 'seller', header: 'Seller', cell: (i) => i.seller?.name },
  { key: 'hub', header: 'Pickup hub', cell: (i) => <PickupHub hub={i.pickUpAdress} /> },
];

export function OrderItems({ items }: Readonly<{ items: OrderItem[] }>) {
  const shipped = items.filter((i) => i.status === 'Shipped').length;

  return (
    <section className={styles.section} aria-label="Order items">
      {items.length > 0 && (
        <header className={styles.header}>
          <span className={styles.progress}>{shipped} of {items.length} shipped</span>
        </header>
      )}

      <DataTable
        caption="Order items"
        columns={columns}
        rows={items}
        getRowKey={(i) => `${i.item_id}-${i.seller?.name}`}
        emptyMessage="This order has no items."
      />
    </section>
  );
}