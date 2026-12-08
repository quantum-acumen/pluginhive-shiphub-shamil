import type { OrderStatus, Priority } from '@/types/order.types';
import { TextField } from '../../../components/ui/Field/TextField';
import { SelectField, type Option } from '../../../components/ui/Field/SelectField';
import styles from './OrdersToolbar.module.css';

const STATUS_OPTIONS: Option<OrderStatus>[] = (['Pending', 'Processing', 'Shipped', 'Delivered'] as const).map(
  (s) => ({ value: s, label: s }),
);

const PRIORITY_OPTIONS: Option<Priority>[] = [
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
];

interface Props {
  search: string;
  status: OrderStatus | '';
  priority: Priority | '';
  onSearchChange: (value: string) => void;
  onStatusChange: (value: OrderStatus | '') => void;
  onPriorityChange: (value: Priority | '') => void;
}

export function OrdersToolbar({
  search, status, priority, onSearchChange, onStatusChange, onPriorityChange,
}: Readonly<Props>) {
  return (
    <div className={styles.toolbar} role="search">
      <TextField
        type="search"
        label="Search orders"
        hideLabel
        className={styles.search}
        placeholder="Search by customer or product"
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
      <SelectField
        label="Filter by priority"
        hideLabel
        className={styles.filter}
        emptyLabel="All priorities"
        value={priority}
        options={PRIORITY_OPTIONS}
        onChange={onPriorityChange}
      />
    </div>
  );
}