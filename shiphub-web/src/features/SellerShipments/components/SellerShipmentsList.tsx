import { StatusBadge } from '@/components/ui/StatusBadge/StatusBadge';
import { Button } from '@/components/ui/Button/Button';
import { DataTable, type Column } from '@/components/ui/Table/DataTable';
import type { Shipment } from '@/types/shipment.types';

type SellerShipmentsListProps = Readonly<{
  rows: Shipment[];
  hasFilters: boolean;
  onViewHistory: (shipment: Shipment) => void;
}>;

export function SellerShipmentsList({ rows, hasFilters, onViewHistory }: SellerShipmentsListProps) {
  const columns: Column<Shipment>[] = [
    { key: 'customer', header: 'Customer', cell: (s) => s.customer ?? '—' },
    { key: 'product', header: 'Product', cell: (s) => s.itemName ?? '—' },
    { key: 'item', header: 'Item ID', cell: (s) => s.itemId },
    { key: 'tracking', header: 'Tracking number', cell: (s) => s.trackingNumber ?? '—' },
    { key: 'carrier', header: 'Carrier', cell: (s) => s.carrier },
    { key: 'status', header: 'Status', cell: (s) => <StatusBadge status={s.status} /> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'center',
      cell: (s) => (
        <Button variant="outline" size="sm" onClick={() => onViewHistory(s)}>
          View history
        </Button>
      ),
    },
  ];

  return (
    <DataTable
      caption="Shipments"
      columns={columns}
      rows={rows}
      getRowKey={(s) => s.id}
      minWidth={860}
      emptyMessage={hasFilters ? 'No shipments match your filters.' : 'No shipments yet.'}
    />
  );
}
