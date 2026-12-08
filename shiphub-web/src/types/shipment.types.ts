export interface Shipment {
  id: string;
  orderId: string;
  carrier: string;
  trackingNumber: string;
  createdAt: string;
}

export type NewShipment = Pick<Shipment, 'carrier' | 'trackingNumber'>;
