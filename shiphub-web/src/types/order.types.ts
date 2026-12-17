import type { PickupAddress, Seller } from './seller.types';
import { Shipment } from './shipment.types';

export const ITEM_STATUSES = [
    'BOOKING',
    'BOOKED',
    'UNKNOWN',
    'FAILED',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
    'PENDING',
    'DELIVERY_ATTEMPT_FAILED',
    'RETURN_INITIATED',
    'RETURNED',
] as const;

export const ORDER_STATUSES = [
  'Pending',
  'Processing',
  'Partially Shipped',
  'Shipped',
  'Partially Delivered',
  'Delivered',
  'Cancelled',
] as const;

export const UNCHANGEABLE_STATUSES: readonly OrderStatus[] = [
  'Shipped',
  'Delivered',
  'Cancelled',
] as const;

export type ItemStatus = (typeof ITEM_STATUSES)[number];
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type UnchangeableStatus = (typeof UNCHANGEABLE_STATUSES)[number];
export type Priority = 'low' | 'normal' | 'high';

export type StatusCounts = Record<OrderStatus, number>;

export interface OrderItem {
  item_id: string;
  name: string;
  type: string;
  sellerId: string;
  status: ItemStatus;
  pickUpAdress: PickupAddress;
  seller?: Seller;

  shipment?: Shipment | null;
}

export interface Order {
  id: string;
  customer: string;
  status: OrderStatus;
  priority: Priority;
  channel: string;
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
  note?: string;
}

export type NewOrderItem = {
  item_id: string;
};

export type NewOrder = Pick<Order, 'customer' | 'priority' | 'note'> & {
  items: NewOrderItem[];
  idempotencyKey: string;
};

export type OrderSummary = Pick<Order, 'id' | 'customer' | 'status' | 'priority'>;
