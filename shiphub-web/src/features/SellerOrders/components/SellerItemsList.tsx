import { StatusBadge } from '@/components/ui/StatusBadge/StatusBadge';
import { PickupHub } from '@/components/ui/PickupHub';
import { Button } from '@/components/ui/Button/Button';
import { DataTable, type Column } from '@/components/ui/Table/DataTable';
import type { SellerItem } from '@/types/seller.types';

export const sellerItemKey = (i: SellerItem) => `${i.orderId}-${i.item_id}`;

type SellerItemListProps = Readonly<{
    rows: SellerItem[];
    hasFilters: boolean;
    pendingKey: string | null;
    onMarkAsShipped: (item: SellerItem) => void;
}>;

export function SellerItemList({ rows, hasFilters, pendingKey, onMarkAsShipped }: SellerItemListProps) {
    const columns: Column<SellerItem>[] = [
        { key: 'order', header: 'Order', cell: (i) => i.orderId },
        { key: 'customer', header: 'Customer', cell: (i) => i.customer },
        { key: 'item', header: 'Item', cell: (i) => i.name },
        { key: 'status', header: 'Status', cell: (i) => <StatusBadge status={i.status} /> },
        { key: 'hub', header: 'Pickup hub', cell: (i) => <PickupHub hub={i.pickUpAdress} /> },
        {
        key: 'actions',
        header: 'Actions',
        align: 'center',
        cell: (i) =>
            i.status !== 'Shipped' && (
            <Button
                variant="outline"
                size="sm"
                loading={pendingKey === sellerItemKey(i)}
                loadingText="Updating…"
                onClick={() => onMarkAsShipped(i)}
            >
                Mark as shipped
            </Button>
            ),
    },
  ];

  return (
        <DataTable
        caption="Items to ship"
        columns={columns}
        rows={rows}
        getRowKey={sellerItemKey}
        minWidth={760}
        emptyMessage={hasFilters ? 'No items match your filters.' : 'No orders yet.'}
        />
  );
}