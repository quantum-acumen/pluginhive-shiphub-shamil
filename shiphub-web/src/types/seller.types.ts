import { OrderItem } from "./order.types";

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
};

interface sellerItemSummaryByStatus {
    status: string;
    count: number;
}

export interface sellerItemSummary {
    totalItems: number;
    byStatus: sellerItemSummaryByStatus[];
}