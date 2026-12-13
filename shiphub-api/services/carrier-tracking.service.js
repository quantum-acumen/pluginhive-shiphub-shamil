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
import { fetchTrackingHistory } from '../integrations/tracking-service.js';

export const HISTORY_SOURCE = Object.freeze({
    TRACKING_SERVICE: 'TRACKING_SERVICE',
    ORDER_FALLBACK: 'ORDER_FALLBACK',
});

function sortOldestFirst(events) {
    return [...events].sort(
        (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)
    );
}

/**
 * Tracking history is owned by shiphub-tracking. Read it from there with a
 * short timeout; if the Tracking Service is slow, down, or has not received
 * the shipment's first event yet, fall back to the copy the Order service
 * keeps on the shipment row, so the query still answers.
 */
async function loadTrackingHistory(shipment, { fetchHistory = fetchTrackingHistory } = {}) {
    const fallback = {
        events: sortOldestFirst(shipment.trackingEvents ?? []),
        historySource: HISTORY_SOURCE.ORDER_FALLBACK,
    };

    try {
        const history = await fetchHistory(shipment.id);

        if (!history) {
            logger.info('Tracking Service has no history for shipment yet; using order copy', {
                event: 'tracking.history.fallback',
                reason: 'not_found',
                shipmentId: shipment.id,
            });
            return fallback;
        }

        return {
            events: sortOldestFirst(history.events),
            historySource: HISTORY_SOURCE.TRACKING_SERVICE,
        };
    } catch (error) {
        logger.warn('Tracking Service read failed; using order copy', {
            event: 'tracking.history.fallback',
            reason: error.message,
            shipmentId: shipment.id,
        });
        return fallback;
    }
}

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
 * Status comes from the Order service (source of truth for the shipment);
 * event history comes from the Tracking Service, see loadTrackingHistory.
 */
export async function getShipmentTracking({
    shipmentId,
    sellerId = null,
    refresh = false,
}, options = {}) {
    if (!UUID_PATTERN.test(String(shipmentId ?? ''))) {
        throw HttpError.badRequest('shipmentId must be a valid UUID');
    }

    // 1. Order-service shipment: cache first (skipped when the caller asks
    //    for a fresh carrier pull), then the database. The cache holds only
    //    the Order service's data; history is always read from the Tracking
    //    Service below, so a cache hit never hides newer tracking events.
    let shipment = null;
    if (!refresh) {
        const cached = await trackingCache.get(shipmentId);

        // Same rule as the database lookup: a seller only sees their own shipment.
        if (cached && (sellerId === null || String(cached.sellerId) === String(sellerId))) {
            shipment = cached;
        }
    }

    if (!shipment) {
        shipment = sellerId === null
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
    }

    // 2. Event history from the Tracking Service (order copy as fallback).
    const history = await loadTrackingHistory(shipment, options);

    return {
        ...shipment,
        trackingEvents: history.events,
        historySource: history.historySource,
        itemStatus: mapShipmentStatusToItemStatus(shipment.status),
    };
}
