import { randomUUID } from 'node:crypto';

/**
 * Builds the queue event for a freshly booked shipment.
 * `shipment` is the mapped shipment (shipments/map-shipment.js).
 * `event.reference` is the ShipHub shipment reference, the same key the
 * carrier echoes back in its webhooks.
 */
export function mapShipmentToTrackingEvent({ shipment }) {
    const reference = shipment?.reference;
    const carrierCode = shipment?.carrierCode;

    if (!reference || !carrierCode) {
        throw new Error('Tracking event is missing required data');
    }

    return {
        carrierCode,
        event: {
            eventId: randomUUID(),
            reference,
            shipmentId: shipment.id,
            itemId: String(shipment.itemId),
            trackingNumber: shipment.trackingNumber ?? null,
            status: 'BOOKED',
            previousStatus: null,
            description: 'Shipment booking confirmed',
            occurredAt: new Date(shipment.bookedAt ?? Date.now()).toISOString(),
        },
    };
}
