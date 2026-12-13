import { ItemStatus } from "./order.types";

export type CarrierCode = 'MOCK_EXPRESS' | 'SWIFT_POST';

export type CarrierRate = {
  quoteId: string;
  carrier: CarrierCode;
  carrierName: string;
  service: string;
  serviceName: string | null;
  pricePaise: number;
  currency: string;
  minDays: number | null;
  maxDays: number | null;
  expiresAt: string;
};

export type CarrierRateResult = {
  carrier: CarrierCode;
  status: 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'CIRCUIT_OPEN';
  responseTimeMs: number | null;
  rates: CarrierRate[];
  error: { code: string; message: string; retryable: boolean } | null;
};

export type ShippingRateSearch = {
//   searchId: string;
  itemId: string;
  results: CarrierRateResult[];
  totalQuotes: number;
  successfulCarriers: number;
  failedCarriers: number;
  completedAt: string;
};

export type ShippingLabel = {
  id: string;
  shipmentId: string;
  itemId: ItemStatus;
  carrierName: string;
  trackingNumber: string;
  labelUrl: string | null;
  service: string;
  pricePaise: number;
  currency: string;
  status: ItemStatus;
};