import { StatusBadge } from '@/components/ui/StatusBadge/StatusBadge';
import { PickupHub } from '@/components/ui/PickupHub';
import { Button } from '@/components/ui/Button/Button';
import { DataTable, type Column } from '@/components/ui/Table/DataTable';
import type { SellerItem } from '@/types/seller.types';

const sellerItemKey = (i: SellerItem) => `${i.orderId}-${i.item_id}`;

const CARRIER_NAMES: Record<string, string> = { MOCK_EXPRESS: 'Mock Express', SWIFT_POST: 'Swift Post' };
const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

type SellerItemListProps = Readonly<{
    rows: SellerItem[];
    hasFilters: boolean;
    onViewRates: (item: SellerItem) => void;
    onViewShipment: (item: SellerItem) => void;
}>;

export function SellerItemList({ rows, hasFilters, onViewRates,onViewShipment }: SellerItemListProps) {

    const handleViewShipment = (item: SellerItem) => {
        if(!item.shipment) {
            alert(" can't access shipment, right now, try again later !")
            return;
        }
        
        onViewShipment(item)
    }

    const columns: Column<SellerItem>[] = [
        { key: 'order', header: 'Order', cell: (i) => i.orderId },
        { key: 'date', header: 'Date', cell: (i) => (i.createdAt ? formatDate(i.createdAt) : '—') },
        { key: 'customer', header: 'Customer', cell: (i) => i.customer },
        { key: 'item', header: 'Item', cell: (i) => i.name },
        { key: 'status', header: 'Status', cell: (i) => <StatusBadge status={i.status} /> },
        { key: 'carrier', header: 'Carrier', cell: (i) => (i.carrier ? CARRIER_NAMES[i.carrier] ?? i.carrier : '—') },
        { key: 'tracking', header: 'Tracking no.', cell: (i) => i.trackingNumber ?? i.shipment?.trackingNumber ?? '—' },
        { key: 'hub', header: 'Pickup hub', cell: (i) => <PickupHub hub={i.pickUpAdress} /> },
        {
        key: 'actions',
        header: 'Actions',
        align: 'center',
        cell: (i) =>
        i.status?.toLowerCase() === 'pending' ? (
          <Button variant="outline" size="sm" onClick={() => onViewRates(i)}>
            Shipping rates
          </Button>
        ):
        (<Button variant="outline" size="sm" onClick={() => handleViewShipment(i)}>
            View shipment history
        </Button> )
    },
  ];

  return (
        <DataTable
            caption="Items to ship"
            columns={columns}
            rows={rows}
            getRowKey={sellerItemKey}
            minWidth={1040}
            emptyMessage={hasFilters ? 'No items match your filters.' : 'No orders yet.'}
        />
  );
}