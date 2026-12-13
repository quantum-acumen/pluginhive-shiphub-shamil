import { findTrackingByShipmentId } from './tracking.repository.js';
import { HttpError } from '../../lib/http-error.js';

export async function getTrackingHistory(shipmentId) {
    if (!shipmentId) throw HttpError.badRequest('shipmentId is required');

    const tracking = await findTrackingByShipmentId(shipmentId);
    if (!tracking) throw HttpError.notFound('Tracking record not found');

    return tracking;
}
