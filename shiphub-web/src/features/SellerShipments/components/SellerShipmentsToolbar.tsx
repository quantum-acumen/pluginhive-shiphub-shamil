import type { CarrierCode, ShipmentStatus } from '@/types/shipment.types';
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

const CARRIER_OPTIONS: Option<CarrierCode>[] = [
  { value: 'MOCK_EXPRESS', label: 'Mock Express' },
  { value: 'SWIFT_POST', label: 'Swift Post' },
];

interface Props {
  search: string;
  status: ShipmentStatus | '';
  carrier: CarrierCode | '';
  customer: string;
  product: string;
  onSearchChange: (value: string) => void;
  onCustomerChange: (value: string) => void;
  onProductChange: (value: string) => void;
  onStatusChange: (value: ShipmentStatus | '') => void;
  onCarrierChange: (value: CarrierCode | '') => void;
}

export function SellerShipmentsToolbar({
  search,
  status,
  carrier,
  customer,
  product,
  onSearchChange,
  onCustomerChange,
  onProductChange,
  onStatusChange,
  onCarrierChange,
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
      <TextField
        type="search"
        label="Filter by customer name"
        hideLabel
        className={styles.filter}
        placeholder="Customer"
        value={customer}
        onChange={onCustomerChange}
      />
      <TextField
        type="search"
        label="Filter by product name"
        hideLabel
        className={styles.filter}
        placeholder="Product"
        value={product}
        onChange={onProductChange}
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
        label="Filter by carrier"
        hideLabel
        className={styles.filter}
        emptyLabel="All carriers"
        value={carrier}
        options={CARRIER_OPTIONS}
        onChange={onCarrierChange}
      />
    </div>
  );
}
