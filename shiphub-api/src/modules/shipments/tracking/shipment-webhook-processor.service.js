import { logger } from '../../../core/observability/logger.js';
import { parseTrackingMessage } from './tracking-event.contract.js';
import {
    findShipmentByCarrierReference,
    applyCarrierWebhookEvent,
} from '../shipment.repository.js';
import { syncItemFromShipment } from '../shipment-item-sync.service.js';
import { PermanentError } from '../../../core/errors/permanent-error.js';

export async function processShipmentWebhook(message) {
    // A message outside the queue contract will never succeed: don't retry it.
    let parsed;
    try {
        parsed = parseTrackingMessage(message);
    } catch (error) {
        throw new PermanentError(error.message, { cause: error });
    }
    const { carrierCode, event } = parsed;

    const shipment = await findShipmentByCarrierReference({
        carrierCode,
        reference: event.reference,
    });

    if (!shipment) {
        throw new PermanentError(
            `Shipment reference not found: ${event.reference}`
        );
    }

    const result = await applyCarrierWebhookEvent({
        shipmentId: shipment.id,
        carrierCode,
        event,
    });

    if (!result) {
        throw new Error(`Shipment not found: ${shipment.id}`);
    }

    // Sync MongoDB even for duplicates: it allows recovery if PostgreSQL
    // committed but MongoDB failed before the SQS message was acknowledged.
    // Notify the live view only when this event actually changed the status.
    await syncItemFromShipment(result.shipment, {
        notify: !result.duplicate && result.applied,
    });

    logger.info('Shipment webhook processed', {
        event: 'shipment.webhook.processed',
        outcome: result.duplicate ? 'duplicate' : 'success',
        shipmentId: result.shipment.id,
        eventId: event.eventId,
        carrierCode,
        status: result.shipment.status,
        duplicate: result.duplicate,
    });

    return {
        shipmentId: result.shipment.id,
        eventId: event.eventId,
        duplicate: result.duplicate,
    };
}
