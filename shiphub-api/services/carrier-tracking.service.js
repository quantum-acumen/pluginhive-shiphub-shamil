import { ADAPTERS } from '../integrations/carriers/index.js';
import { HttpError } from '../lib/http-error.js';

import {
    findShipmentByIdForSeller,
    updateShipmentTracking,
} from '../repositories/shipment.repository.js';

export async function refreshShipmentTracking({
    shipmentId,
    sellerId,
}) {
    // 1. Retrieve existing shipment.
    const shipment = await findShipmentByIdForSeller({
        shipmentId,
        sellerId,
    });

    if (!shipment) {
        throw HttpError.notFound('Shipment not found');
    }

    // 2. Select carrier.
    const adapter = ADAPTERS[shipment.carrierCode];

    if (!adapter) {
        throw HttpError.badRequest('Carrier adapter not configured');
    }

    // 3. Ask the carrier for tracking.
    const tracking = await adapter.getTracking(
        shipment.trackingNumber
    );

    // 4. Persist the latest tracking information.
    return updateShipmentTracking({
        shipmentId: shipment.id,
        status: tracking.status,
        carrierStatus: tracking.carrierStatus,
        events: tracking.events,
        estimatedDeliveryAt: tracking.estimatedDeliveryAt,
        rawResponse: tracking.rawResponse,
    });
}