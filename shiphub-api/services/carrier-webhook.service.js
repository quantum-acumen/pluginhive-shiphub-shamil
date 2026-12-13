
import { HttpError } from '../lib/http-error.js';
import { normalizeCarrierWebhook } from '../integrations/carriers/adapters/webhook-adapter.js';
import { publishShipmentWebhook } from '../queues/shipment-webhook.queue.js';
import { buildTrackingMessage } from '../contracts/tracking-event.contract.js';
import { uploadShipmentLabel, uploadShipmentManifest } from '../utils/shipment-label.util.js';
import {
    saveShipmentLabel,
    findShipmentForLabel,
    findShipmentByCarrierReference,
    getShipmentById,
} from '../repositories/shipment.repository.js';
import { logger } from '../lib/logger.js';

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

    if (!shipment) {
        throw HttpError.notFound('Shipment not found for label webhook');
    }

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

    // 3. Store the manifest next to the label (private bucket). The label
    // is already saved, so a manifest failure must not fail the webhook.
    try {
        const full = await getShipmentById(shipment.id);

        await uploadShipmentManifest({
            shipmentId: shipment.id,
            manifest: {
                shipmentId: shipment.id,
                reference,
                carrierCode,
                trackingNumber,
                orderId: full?.orderId ?? null,
                itemId: full?.itemId ?? null,
                sellerId: full?.sellerId ?? null,
                service: full?.service ?? null,
                label: labelKey,
                generatedAt: new Date().toISOString(),
            },
        });
    } catch (error) {
        logger.error('Manifest upload failed', {
            event: 'manifest.upload.failed',
            outcome: 'failure',
            shipmentId: shipment.id,
            error,
        });
    }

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
    let message;

    try {
        const event = normalizeCarrierWebhook(carrierCode, payload);

        // Carriers only know ShipHub's reference. Resolve the shipment here so
        // every consumer gets shipmentId and itemId on the event.
        const shipment = await findShipmentByCarrierReference({
            carrierCode,
            reference: event.reference,
        });

        if (!shipment) {
            throw HttpError.notFound(
                `Shipment reference not found: ${event.reference}`
            );
        }

        message = buildTrackingMessage({
            carrierCode,
            event: {
                ...event,
                shipmentId: shipment.id,
                itemId: String(shipment.itemId),
            },
        });
    } catch (error) {
        // Bad payloads are the sender's fault: 400, not a retried 500.
        if (error instanceof HttpError) throw error;
        throw HttpError.badRequest(error.message);
    }

    logger.info('Carrier webhook accepted', {
        event: 'carrier.webhook.accepted',
        outcome: 'success',
        carrierCode,
        eventId: message.event.eventId,
        shipmentId: message.event.shipmentId,
        status: message.event.status,
    });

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

