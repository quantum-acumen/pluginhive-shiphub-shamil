import { isCarrierStatus } from '../constants/shipment-status.js';

/**
 * Carrier statuses are kept exactly as the carrier sends them (tracking and
 * shipment status mirror the carrier). This only normalizes case and rejects
 * values outside the carrier contract. Item statuses are derived separately
 * in constants/item-status.js.
 */
export function mapCarrierStatus(carrier, status) {
    const normalizedStatus = String(status ?? '').trim().toUpperCase();

    if (!isCarrierStatus(normalizedStatus)) {
        throw new Error(
            `Unknown status "${status}" received from carrier "${carrier}"`
        );
    }

    return normalizedStatus;
}
