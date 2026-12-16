import type { ShipmentStatus } from '@/types/shipment.types';
import { TextField } from '@/components/ui/Field/TextField';
import { SelectField, type Option } from '@/components/ui/Field/SelectField';
import styles from './SellerShipmentsToolbar.module.css';

const STATUS_OPTIONS: Option<ShipmentStatus>[] = (
  [
    'BOOKING',
    'BOOKED',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'DELIVERY_ATTEMPT_FAILED',
    'RETURNED',
    'CANCELLED',
    'FAILED',
    'UNKNOWN',
  ] as const
).map((s) => ({ value: s, label: s }));

interface Props {
  search: string;
  status: ShipmentStatus | '';
  onSearchChange: (value: string) => void;
  onStatusChange: (value: ShipmentStatus | '') => void;
}

export function SellerShipmentsToolbar({
  search,
  status,
  onSearchChange,
  onStatusChange,
}: Readonly<Props>) {
  return (
    <div className={styles.toolbar} role="search">
      <TextField
        type="search"
        label="Search tracking number, item or order"
        hideLabel
        className={styles.search}
        placeholder="Tracking no., item or order"
        value={search}
        onChange={onSearchChange}
      />
      <SelectField
        label="Filter by status"
        hideLabel
        className={styles.filter}
        emptyLabel="All statuses"
        value={status}
        options={STATUS_OPTIONS}
        onChange={onStatusChange}
      />
    </div>
  );
}
