import type { ItemStatus } from '@/types/order.types';
import type { CarrierCode } from '@/types/shipment.types';
import type { SellerItemFilters } from '@/types/seller.types';
import { TextField } from '../../../components/ui/Field/TextField';
import { SelectField, type Option } from '../../../components/ui/Field/SelectField';
import styles from './SellerOrdersToolbar.module.css';

// The item statuses the server stores (constants/item-status.js).
const STATUS_OPTIONS: Option<ItemStatus>[] = (
  [
    'PENDING',
    'BOOKED',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERY_ATTEMPT_FAILED',
    'DELIVERED',
    'RETURN_INITIATED',
    'RETURNED',
    'CANCELLED',
] as const
).map((s) => ({ value: s, label: s.replaceAll('_', ' ') }));

const CARRIER_OPTIONS: Option<CarrierCode>[] = [
  { value: 'MOCK_EXPRESS', label: 'Mock Express' },
  { value: 'SWIFT_POST', label: 'Swift Post' },
];

interface Props {
    filters: SellerItemFilters;
    onChange: <K extends keyof SellerItemFilters>(key: K, value: SellerItemFilters[K]) => void;
}

export function SellerOrdersToolbar({ filters, onChange }: Readonly<Props>) {
  return (
    <div className={styles.toolbar} role="search">
        <TextField
            type="search"
            label="Search customer, item, order or tracking number"
            hideLabel
            className={styles.search}
            placeholder="Search (typos are ok)"
            value={filters.search}
            onChange={(v) => onChange('search', v)}
        />
        <TextField
            type="search"
            label="Filter by customer name"
            hideLabel
            className={styles.filter}
            placeholder="Customer"
            value={filters.customer}
            onChange={(v) => onChange('customer', v)}
        />
        <TextField
            type="search"
            label="Filter by product name"
            hideLabel
            className={styles.filter}
            placeholder="Product"
            value={filters.product}
            onChange={(v) => onChange('product', v)}
        />
        <TextField
            type="search"
            label="Filter by tracking number (starts with)"
            hideLabel
            className={styles.filter}
            placeholder="Tracking no."
            value={filters.trackingNumber}
            onChange={(v) => onChange('trackingNumber', v)}
        />
        <SelectField
            label="Filter by status"
            hideLabel
            className={styles.filter}
            emptyLabel="All statuses"
            value={filters.status}
            options={STATUS_OPTIONS}
            onChange={(v) => onChange('status', v)}
        />
        <SelectField
            label="Filter by carrier"
            hideLabel
            className={styles.filter}
            emptyLabel="All carriers"
            value={filters.carrier}
            options={CARRIER_OPTIONS}
            onChange={(v) => onChange('carrier', v)}
        />
        <TextField
            type="date"
            label="Order date from"
            className={styles.date}
            value={filters.from}
            max={filters.to || undefined}
            onChange={(v) => onChange('from', v)}
        />
        <TextField
            type="date"
            label="Order date to"
            className={styles.date}
            value={filters.to}
            min={filters.from || undefined}
            onChange={(v) => onChange('to', v)}
        />
    </div>
  );
}
