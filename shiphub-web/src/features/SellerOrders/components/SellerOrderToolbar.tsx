import type { ItemStatus } from '@/types/order.types';
import { TextField } from '../../../components/ui/Field/TextField';
import { SelectField, type Option } from '../../../components/ui/Field/SelectField';
import styles from './SellerOrdersToolbar.module.css';

const STATUS_OPTIONS: Option<ItemStatus>[] = (
  [
    'BOOKING',
    'DELIVERED', 
    'UNKNOWN',
    'CANCELLED', 
    'FAILED', 
    'PENDING', 
    'IN_TRANSIT',
    'BOOKED',
    'OUT_FOR_DELIVERY',
] as const
).map((s) => ({ value: s, label: s }));

interface Props {
    search: string;
    status: ItemStatus | '';
    onSearchChange: (value: string) => void;
    onStatusChange: (value: ItemStatus | '') => void;
}

export function SellerOrdersToolbar({
  search,
  status,
  onSearchChange,
  onStatusChange,
}: Readonly<Props>) {
  return (
    <div className={styles.toolbar} role="search">
        <TextField
        type="search"
        label="Search item or customer"
        hideLabel
        className={styles.search}
        placeholder="Search item or customer"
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
