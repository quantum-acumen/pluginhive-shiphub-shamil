import { logger } from '../lib/logger.js';

/**
 * Tracking event contract v1 (see docs/contracts/tracking-events-v1.md).
 * Produced by shiphub-api; every field below is what the API publishes.
 */
export const TRACKING_EVENT_VERSION = 1;
export const TRACKING_EVENT_TYPE = 'SHIPMENT.TRACKING_UPDATED';

// Carrier statuses unchanged, plus ShipHub's own BOOKED confirmation.
const ALLOWED_STATUSES = new Set([
    'BOOKED',
    'LABEL_CREATED',
    'PICKED_UP',
    'IN_TRANSIT',
    'AT_TRANSIT_HUB',
    'AT_DESTINATION_HUB',
    'OUT_FOR_DELIVERY',
    'DELIVERY_ATTEMPT_FAILED',
    'RETURN_INITIATED',
    'DELIVERED',
    'RETURNED',
    'CANCELLED',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isText = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Validates a raw SQS message body and returns a flat, normalized event:
 * { eventId, correlationId, carrierCode, data: { shipmentId, ... } }
 */
export function validateTrackingEventV1(message) {
    if (
        !message ||
        message.version !== TRACKING_EVENT_VERSION ||
        message.type !== TRACKING_EVENT_TYPE
    ) {
        logger.warn('Unsupported tracking message', {
            event: 'tracking.event.unsupported',
            outcome: 'rejected',
            version: message?.version,
            type: message?.type,
        });
        throw new Error('Unsupported tracking event contract');
    }

    const { event } = message;

    if (!isText(message.carrierCode)) {
        throw new Error('carrierCode is required');
    }

    if (!event || !isText(event.eventId) || !isText(event.reference)) {
        throw new Error('eventId and reference are required');
    }

    if (!isText(event.shipmentId) || !isText(event.itemId)) {
        throw new Error('shipmentId and itemId are required');
    }

    if (!UUID.test(event.shipmentId)) {
        throw new Error('shipmentId must be a UUID');
    }

    const status = String(event.status ?? '').toUpperCase();

    if (!ALLOWED_STATUSES.has(status)) {
        throw new Error(`Unsupported tracking status: ${event.status}`);
    }

    if (!isText(event.occurredAt) || !Number.isFinite(Date.parse(event.occurredAt))) {
        throw new Error('Invalid occurredAt timestamp');
    }

    return {
        eventId: event.eventId,
        correlationId: isText(message.correlationId) ? message.correlationId : null,
        carrierCode: message.carrierCode.toUpperCase(),
        data: {
            shipmentId: event.shipmentId,
            shipmentReference: event.reference,
            itemId: event.itemId,
            carrierCode: message.carrierCode.toUpperCase(),
            trackingNumber: event.trackingNumber ?? null,
            status,
            carrierStatus: status,
            description: event.description ?? null,
            location: event.location ?? null,
            occurredAt: event.occurredAt,
        },
    };
}
