/**
 * ShipHub-internal lifecycle values that exist before (or without) carrier
 * tracking: BOOKING -> BOOKED, or FAILED / UNKNOWN when booking did not
 * complete. Once the carrier reports, shipments.status mirrors the carrier.
 */
export const INTERNAL_SHIPMENT_STATUSES = Object.freeze([
    'BOOKING',
    'BOOKED',
    'UNKNOWN',
    'FAILED',
]);

export const TERMINAL_SHIPMENT_STATUSES = new Set([
    'DELIVERED',
    'RETURNED',
    'CANCELLED',
    'FAILED',
]);

/** Shipments in these states no longer block a new shipment for the item. */
export const INACTIVE_SHIPMENT_STATUSES = Object.freeze([
    'FAILED',
    'CANCELLED',
    'RETURNED',
]);

/**
 * Carrier flows can legitimately loop (AT_TRANSIT_HUB -> IN_TRANSIT,
 * DELIVERY_ATTEMPT_FAILED -> OUT_FOR_DELIVERY), so ordering is decided by the
 * event timestamp; here we only block leaving a terminal state and stop the
 * internal BOOKED event from overwriting real carrier progress.
 */
export function canApplyShipmentStatus(current, incoming) {
    if (TERMINAL_SHIPMENT_STATUSES.has(current)) return false;

    if (incoming === 'BOOKED') {
        return current === 'BOOKING' || current === 'UNKNOWN';
    }

    return true;
}
