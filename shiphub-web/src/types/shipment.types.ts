export interface TrackingEvent {
  eventId: string;
  status: string;
  description: string | null;
  location: string | null;
  occurredAt: string;
}

// Mirrors the carrier status once tracking starts; BOOKING, BOOKED,
// UNKNOWN and FAILED are ShipHub's own booking states.
export type ShipmentStatus =
  | "BOOKING"
  | "BOOKED"
  | "UNKNOWN"
  | "FAILED"
  | "LABEL_CREATED"
  | "PICKED_UP"
  | "IN_TRANSIT"
  | "AT_TRANSIT_HUB"
  | "AT_DESTINATION_HUB"
  | "OUT_FOR_DELIVERY"
  | "DELIVERY_ATTEMPT_FAILED"
  | "RETURN_INITIATED"
  | "RETURNED"
  | "DELIVERED"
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

  // From the order, on the seller shipments list only (needs search).
  customer?: string | null;
  itemName?: string | null;

  trackingEvents?: TrackingEvent[];

  createdAt: string | null;
  updatedAt: string | null;
}

export interface ShipmentTracking {
  shipmentId: string;
  shipmentReference: string;
  itemId: string;
  carrier: CarrierCode;
  carrierName: string | null;
  trackingNumber: string | null;
  status: ShipmentStatus;
  carrierStatus: string | null;
  itemStatus: string | null;
  events: TrackingEvent[];
  lastTrackedAt: string | null;
}
