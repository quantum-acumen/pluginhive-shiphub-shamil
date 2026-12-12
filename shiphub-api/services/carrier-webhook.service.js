
import { HttpError } from '../lib/http-error.js';
import { normalizeCarrierWebhook } from '../integrations/carriers/adapters/webhook-adapter.js';
import { publishShipmentWebhook } from '../queues/shipment-webhook.queue.js';
import { uploadShipmentLabel } from '../utils/shipment-label.util.js';
import { saveShipmentLabel, findShipmentForLabel } from '../repositories/shipment.repository.js';

const SUPPORTED_STATUSES = new Set([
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
    'ARRIVED_AT_FACILITY',
]);

async function handleLabelCreatedWebhook({
    carrierCode,
    payload,
}) {
    const {
        event_id: eventId,
        event_type: eventType,
        reference,
        tracking_number: trackingNumber,
        label,
    } = payload;

    if (
        eventType !== 'SHIPMENT_LABEL_CREATED' ||
        typeof eventId !== 'string' ||
        !eventId.trim() ||
        typeof reference !== 'string' ||
        !reference.trim() ||
        typeof trackingNumber !== 'string' ||
        !trackingNumber.trim() ||
        label?.content_type !== 'image/svg+xml' ||
        typeof label?.content !== 'string' ||
        !label.content.trim()
    ) {
        throw HttpError.badRequest(
            'Invalid shipment label webhook payload'
        );
    }

    // Basic SVG validation.
    if (!label.content.trimStart().startsWith('<svg')) {
        throw HttpError.badRequest('Invalid SVG label content');
    }


    const shipment = await findShipmentForLabel ({
        reference,
        carrierCode,
        trackingNumber,
    })

    // 1. Upload to private S3.
    const labelKey = await uploadShipmentLabel({
        shipmentId: shipment.id,
        svg: label.content,
    });

    // 2. Save S3 object key in existing shipment record
    // .
    const updatedSshipment = await saveShipmentLabel({
        shipmentId: shipment.id,
        labelKey,
    });

    return {
        received: true,
        uploaded: true,
        shipmentId: updatedSshipment.id,
        labelKey: updatedSshipment.label_url,
    };
}

async function handleTrackingWebhook({
    carrierCode,
    payload,
}) {
    const event = normalizeCarrierWebhook(
        carrierCode,
        payload
    );

    if (
        typeof event.eventId !== 'string' ||
        !event.eventId.trim() ||
        typeof event.reference !== 'string' ||
        !event.reference.trim() ||
        typeof event.status !== 'string' ||
        typeof event.occurredAt !== 'string'
    ) {
        throw HttpError.badRequest(
            'Invalid carrier webhook payload'
        );
    }

    if (!Number.isFinite(Date.parse(event.occurredAt))) {
        throw HttpError.badRequest(
            'Invalid event timestamp'
        );
    }

    event.status = event.status.toUpperCase();

    if (!SUPPORTED_STATUSES.has(event.status)) {
        throw HttpError.badRequest(
            `Unsupported carrier status: ${event.status}`
        );
    }

    const message = {
        version: 1,
        type: 'SHIPMENT.TRACKING_UPDATED',
        carrierCode,
        receivedAt: new Date().toISOString(),
        event,
    };

    const result = await publishShipmentWebhook(message);

    return {
        received: true,
        queued: true,
        messageId: result.messageId,
    };
}

export async function handleCarrierWebhook({
    carrierCode,
    payload,
}) {
    if (payload?.event_type?.toUpperCase() === 'SHIPMENT_LABEL_CREATED') {
        return handleLabelCreatedWebhook({
            carrierCode,
            payload,
        });
    }

    return handleTrackingWebhook({
        carrierCode,
        payload,
    });
}
