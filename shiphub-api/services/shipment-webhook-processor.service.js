import { logger } from '../lib/logger.js';
import { parseTrackingMessage } from '../contracts/tracking-event.contract.js';
import {
    findShipmentByCarrierReference,
    applyCarrierWebhookEvent,
} from '../repositories/shipment.repository.js';
import { syncItemFromShipment } from './shipment-item-sync.service.js';

export async function processShipmentWebhook(message) {
    // Throws on anything outside the queue contract.
    const { carrierCode, event } = parseTrackingMessage(message);

    const shipment = await findShipmentByCarrierReference({
        carrierCode,
        reference: event.reference,
    });

    if (!shipment) {
        throw new Error(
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

    // Intentionally run this even for duplicate PostgreSQL events.
    // It allows recovery if PostgreSQL committed but MongoDB failed
    // before the SQS message was acknowledged.
    await syncItemFromShipment(result.shipment);

    logger.info('Shipment webhook processed', {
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
