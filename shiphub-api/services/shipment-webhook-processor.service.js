
import { logger } from '../lib/logger.js';

import {
    findShipmentByCarrierReference,
    applyCarrierWebhookEvent,
} from '../repositories/shipment.repository.js';

import {
    syncOrderItemShipmentStatus,
} from '../repositories/order.repository.js';

import {
    notifyItemUpdated,
} from './notify-api-socket.worker.service.js';

import { PermanentError } from '../lib/permanent-error.js';

/**
 * Carrier status -> ShipHub shipment status. This is the single list of
 * statuses the pipeline handles: the webhook endpoint accepts exactly these
 * keys, so nothing accepted there can fail here.
 */
export const STATUS_MAP = Object.freeze({
    LABEL_CREATED: 'BOOKED',
    BOOKED: 'BOOKED',
    PICKED_UP: 'IN_TRANSIT',
    IN_TRANSIT: 'IN_TRANSIT',
    ARRIVED_AT_FACILITY: 'IN_TRANSIT',
    DEPARTED_FACILITY: 'IN_TRANSIT',
    AT_TRANSIT_HUB: 'IN_TRANSIT',
    AT_DESTINATION_HUB: 'IN_TRANSIT',
    OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
    DELIVERY_ATTEMPT_FAILED: 'DELIVERY_ATTEMPT_FAILED',
    RETURN_INITIATED: 'RETURN_INITIATED',
    RETURNED: 'RETURNED',
    DELIVERED: 'DELIVERED',
    CANCELLED: 'CANCELLED',
});

export async function processShipmentWebhook(message) {
    // Everything below up to the lookup checks the message itself: a bad
    // message will never succeed, so these are permanent failures.
    if (!message || typeof message !== 'object') {
        throw new PermanentError('Invalid webhook message');
    }

    if (message.version !== 1) {
        throw new PermanentError('Unsupported webhook version');
    }

    if (message.type !== 'SHIPMENT.TRACKING_UPDATED') {
        throw new PermanentError('Unsupported webhook type');
    }

    const { carrierCode, event } = message;

    if (!carrierCode || typeof carrierCode !== 'string') {
        throw new PermanentError('Invalid carrier code');
    }

    if (!event || typeof event !== 'object') {
        throw new PermanentError('Invalid tracking event');
    }

    if (
        !event.eventId ||
        !event.reference ||
        !event.status ||
        !event.occurredAt
    ) {
        throw new PermanentError('Missing required tracking event fields');
    }

    if (!Number.isFinite(Date.parse(event.occurredAt))) {
        throw new PermanentError('Invalid tracking event timestamp');
    }

    const normalizedCarrierCode = carrierCode.toUpperCase();
    const normalizedCarrierStatus = event.status.toUpperCase();

    const status = STATUS_MAP[normalizedCarrierStatus];

    if (!status) {
        throw new PermanentError(
            `Unsupported carrier status: ${event.status}`
        );
    }

    const shipment = await findShipmentByCarrierReference({
        carrierCode: normalizedCarrierCode,
        reference: event.reference,
    });

    if (!shipment) {
        throw new PermanentError(
            `Shipment reference not found: ${event.reference}`
        );
    }

    // Additional validation if the carrier provides its shipment ID.
    if (
        shipment.carrierShipmentId &&
        event.carrierShipmentId &&
        shipment.carrierShipmentId !== event.carrierShipmentId
    ) {
        throw new PermanentError('Webhook carrier shipment ID mismatch');
    }

    const result = await applyCarrierWebhookEvent({
        shipmentId: shipment.id,
        carrierCode: normalizedCarrierCode,
        event,
        status,
    });

    if (!result) {
        throw new Error(`Shipment not found: ${shipment.id}`);
    }

    const updatedShipment = result.shipment;

    // Sync MongoDB even for duplicates: it allows recovery if PostgreSQL
    // committed but MongoDB failed before the SQS message was acknowledged.
    await syncOrderItemShipmentStatus({
        orderId: updatedShipment.orderId,
        itemId: updatedShipment.itemId,
        sellerId: updatedShipment.sellerId,
        shipmentStatus: updatedShipment.status,
    });

    // Notify the live view only when this event actually changed the status:
    // never for a duplicate or an older, out-of-order event.
    const notified = !result.duplicate && result.applied === true;

    if (notified) {
        await notifyItemUpdated({
            sellerId: updatedShipment.sellerId,
            orderId: updatedShipment.orderId,
            item: {
                id: updatedShipment.itemId,
                status: updatedShipment.status,
                trackingNumber: updatedShipment.trackingNumber,
            },
        });
    }

    logger.info('Shipment webhook processed', {
        shipmentId: updatedShipment.id,
        eventId: event.eventId,
        carrierCode: normalizedCarrierCode,
        status: updatedShipment.status,
        duplicate: result.duplicate,
        applied: Boolean(result.applied),
    });

    return {
        shipmentId: updatedShipment.id,
        eventId: event.eventId,
        duplicate: result.duplicate,
        applied: Boolean(result.applied),
        notified,
    };
}
