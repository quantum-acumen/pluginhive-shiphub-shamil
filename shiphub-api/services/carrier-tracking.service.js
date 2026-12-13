import { ADAPTERS } from '../integrations/carriers/index.js';
import { HttpError } from '../lib/http-error.js';
import { mapShipmentStatusToItemStatus } from '../constants/item-status.js';
import { logger } from '../lib/logger.js';

import {
    getShipmentById,
    findShipmentByIdForSeller,
    updateShipmentTracking,
} from '../repositories/shipment.repository.js';

import { syncItemFromShipment } from './shipment-item-sync.service.js';
import { trackingCache } from './tracking-cache.service.js';

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function refreshFromCarrier(shipment) {
    const adapter = ADAPTERS[shipment.carrierCode];

    if (!adapter) {
        throw HttpError.badRequest('Carrier adapter not configured');
    }

    if (!shipment.trackingNumber) {
        throw HttpError.conflict('Shipment has no tracking number yet');
    }

    const tracking = await adapter.getTracking(shipment.trackingNumber);

    const updated = await updateShipmentTracking({
        shipmentId: shipment.id,
        carrierStatus: tracking.carrierStatus,
        events: tracking.events,
    });

    // Keep the order item in step with what the carrier just told us.
    try {
        await syncItemFromShipment(updated);
    } catch (error) {
        logger.error('Item sync after tracking refresh failed', {
            event: 'item.sync.failed',
            outcome: 'failure',
            shipmentId: shipment.id,
            error,
        });
    }

    return updated;
}

/**
 * Tracking for one shipment.
 * sellerId = null -> admin (any seller's shipment).
 * refresh = true  -> pull the latest from the carrier first.
 */
export async function getShipmentTracking({
    shipmentId,
    sellerId = null,
    refresh = false,
}) {
    if (!UUID_PATTERN.test(String(shipmentId ?? ''))) {
        throw HttpError.badRequest('shipmentId must be a valid UUID');
    }

    // 1. Cache first (skipped when the caller asks for a fresh carrier pull).
    if (!refresh) {
        const cached = await trackingCache.get(shipmentId);

        // Same rule as the database lookup: a seller only sees their own shipment.
        if (cached && (sellerId === null || String(cached.sellerId) === String(sellerId))) {
            return {
                ...cached,
                itemStatus: mapShipmentStatusToItemStatus(cached.status),
            };
        }
    }

    // 2. Database (also the fallback when Redis is off or down).
    let shipment = sellerId === null
        ? await getShipmentById(shipmentId)
        : await findShipmentByIdForSeller({
            shipmentId,
            sellerId: String(sellerId),
        });

    if (!shipment) {
        throw HttpError.notFound('Shipment not found');
    }

    if (refresh) {
        // updateShipmentTracking clears the cache entry itself.
        shipment = (await refreshFromCarrier(shipment)) ?? shipment;
    } else {
        await trackingCache.set(shipmentId, shipment);
    }

    return {
        ...shipment,
        itemStatus: mapShipmentStatusToItemStatus(shipment.status),
    };
}
