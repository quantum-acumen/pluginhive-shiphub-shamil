import { randomUUID } from 'node:crypto';
import { CARRIER_STATUSES } from '../../carriers/index.js';
import { getCorrelationId } from '../../../core/observability/correlation-context.js';

/**
 * Contract of the message on the shipment queue. Both producers
 * (carrier webhook handler, booking confirmation) build it with
 * buildTrackingMessage() and the worker reads it with parseTrackingMessage(),
 * so the two sides cannot drift.
 *
 * {
 *   version: 1,
 *   type: 'SHIPMENT.TRACKING_UPDATED',
 *   carrierCode: 'MOCK_EXPRESS' | 'SWIFT_POST',
 *   correlationId: string,
 *   receivedAt: ISO string,
 *   event: {
 *     eventId, reference (ShipHub shipment_reference),
 *     shipmentId (UUID), itemId, trackingNumber?,
 *     status, previousStatus?, description?, occurredAt (ISO), raw?
 *   }
 * }
 *
 * status = carrier status as-is; the only extra value is the internal
 * 'BOOKED' emitted by ShipHub after a successful booking.
 */
export const TRACKING_MESSAGE_VERSION = 1;
export const TRACKING_MESSAGE_TYPE = 'SHIPMENT.TRACKING_UPDATED';

const EVENT_STATUSES = new Set([...CARRIER_STATUSES, 'BOOKED']);

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function validateEvent(event) {
    if (!event || typeof event !== 'object') {
        throw new Error('Invalid tracking event');
    }

    if (!isText(event.eventId) || !isText(event.reference)) {
        throw new Error('Tracking event requires eventId and reference');
    }

    if (!isText(event.shipmentId) || !isText(event.itemId)) {
        throw new Error('Tracking event requires shipmentId and itemId');
    }

    if (!EVENT_STATUSES.has(event.status)) {
        throw new Error(`Unsupported tracking status: ${event.status}`);
    }

    if (!isText(event.occurredAt) || !Number.isFinite(Date.parse(event.occurredAt))) {
        throw new Error('Invalid tracking event timestamp');
    }

    return event;
}

export function buildTrackingMessage({ carrierCode, event, correlationId }) {
    if (!isText(carrierCode)) {
        throw new Error('Invalid carrier code');
    }

    return {
        version: TRACKING_MESSAGE_VERSION,
        type: TRACKING_MESSAGE_TYPE,
        carrierCode: carrierCode.toUpperCase(),
        correlationId: correlationId ?? getCorrelationId() ?? randomUUID(),
        receivedAt: new Date().toISOString(),
        event: validateEvent({
            ...event,
            status: String(event?.status ?? '').toUpperCase(),
        }),
    };
}

export function parseTrackingMessage(message) {
    if (!message || typeof message !== 'object') {
        throw new Error('Invalid webhook message');
    }

    if (message.version !== TRACKING_MESSAGE_VERSION) {
        throw new Error('Unsupported webhook version');
    }

    if (message.type !== TRACKING_MESSAGE_TYPE) {
        throw new Error('Unsupported webhook type');
    }

    if (!isText(message.carrierCode)) {
        throw new Error('Invalid carrier code');
    }

    return {
        carrierCode: message.carrierCode.toUpperCase(),
        correlationId: isText(message.correlationId) ? message.correlationId : null,
        event: validateEvent(message.event),
    };
}
