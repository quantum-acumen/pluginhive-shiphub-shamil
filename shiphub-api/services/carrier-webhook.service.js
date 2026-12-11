import { HttpError } from '../lib/http-error.js';

import {
    findShipmentByCarrierReference,
    applyCarrierWebhookEvent,
} from '../repositories/shipment.repository.js';

import {
    syncOrderItemShipmentStatus,
} from '../repositories/order.repository.js';
import { normalizeCarrierWebhook } from '../integrations/carriers/adapters/webhook-adapter.js';

const STATUS_MAP = {
    LABEL_CREATED: 'BOOKED',
    BOOKED: 'BOOKED',

    PICKED_UP: 'IN_TRANSIT',
    IN_TRANSIT: 'IN_TRANSIT',
    ARRIVED_AT_FACILITY: 'IN_TRANSIT',
    DEPARTED_FACILITY: 'IN_TRANSIT',

    OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
    DELIVERED: 'DELIVERED',
    CANCELLED: 'CANCELLED',
};

export async function handleCarrierWebhook({
    carrierCode,
    payload,
}) {

    const normalizedEvent = normalizeCarrierWebhook(carrierCode, payload)


    // 1. Validate the required normalizedEvent fields.
    if (
        typeof normalizedEvent.event_id !== 'string' ||
        typeof normalizedEvent.reference !== 'string' ||
        typeof normalizedEvent.current_status !== 'string' ||
        typeof normalizedEvent.occurred_at !== 'string'
    ) {
        throw HttpError.badRequest('Invalid carrier webhook payload');
    }

    if (!Number.isFinite(Date.parse(normalizedEvent.occurred_at))) {
        throw HttpError.badRequest('Invalid event timestamp');
    }

    const status = STATUS_MAP[normalizedEvent.status.toUpperCase()];

    if (!status) {
        throw HttpError.badRequest(
            `Unsupported carrier status: ${normalizedEvent.status}`
        );
    }

    // 2. Find the shipment by our reference and the authenticated carrier.
    const shipment = await findShipmentByCarrierReference({
        carrierCode,
        reference: normalizedEvent.reference,
    });

    if (!shipment) {
        // Return an error so the carrier can retry if its webhook
        // arrived before ShipHub finished saving its booking response.
        throw HttpError.notFound('Shipment reference not found');
    }

    // 3. Verify that the carrier's IDs match, if already recorded.
    if (
        shipment.trackingNumber &&
        normalizedEvent.trackingNumber &&
        shipment.trackingNumber !== normalizedEvent.trackingNumber
    ) {
        throw HttpError.badRequest('Tracking number does not match shipment');
    }


    // 4. Save the event and update ShipHub's shipment status.
    const result = await applyCarrierWebhookEvent({
        shipmentId: shipment.id,
        event: normalizedEvent,
        status,
    });

    if (!result) {
        throw HttpError.notFound('Shipment not found');
    }

    const updatedShipment = result.shipment;

    // 5. Synchronize the MongoDB order item.
    // Do this even for duplicate webhooks: a previous MongoDB write
    // may have failed after the PostgreSQL event was saved.
    await syncOrderItemShipmentStatus({
        orderId: updatedShipment.orderId,
        itemId: updatedShipment.itemId,
        sellerId: updatedShipment.sellerId,
        shipmentStatus: updatedShipment.status,
    });

    return {
        received: true,
        duplicate: result.duplicate,
        shipmentId: updatedShipment.id,
    };
}