import { ItemStatus, OrderItem } from "./order.types";
import { CarrierCode } from "./shipment.types";

export interface Seller {
  id: string;
  seller_id?: string;
  name: string;
  email: string;
}

export interface PickupAddress {
  id: string;
  pickUpAdressId: string;
  seller_id: string;
  label: string;
  city: string;
  address: string;
  pincode: string;
}

export type SellerItem = OrderItem & {
  orderId: string;
  customer: string;
  /** Order date (ISO 8601) */
  createdAt?: string;
  carrier?: CarrierCode | null;
  trackingNumber?: string | null;
};

/** GET /search/orders filters; '' = no filter. Dates are YYYY-MM-DD. */
export type SellerItemFilters = {
  search: string;
  customer: string;
  product: string;
  status: ItemStatus | '';
  carrier: CarrierCode | '';
  trackingNumber: string;
  from: string;
  to: string;
};

interface sellerItemSummaryByStatus {
    status: string;
    count: number;
}

export interface sellerItemSummary {
    totalItems: number;
    byStatus: sellerItemSummaryByStatus[];
}