export interface TrackingEvent {
  eventId: string;
  status: string;
  description: string | null;
  location: string | null;
  occurredAt: string;
}

export type ShipmentStatus =
  | "BOOKING_PENDING"
  | "BOOKED"
  | "PICKED_UP"
  | "IN_TRANSIT"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "FAILED"
  | "CANCELLED";

export type CarrierCode = "MOCK_EXPRESS" | "SWIFT_POST";

export interface Shipment {
  id: string;
  shipmentReference: string;
  itemId: string;

  carrier: CarrierCode;
  trackingNumber: string | null;

  status: ShipmentStatus;
  carrierStatus: string | null;

  labelUrl: string | null;

  trackingEvents: TrackingEvent[];

  createdAt: string | null;
  updatedAt: string | null;
}