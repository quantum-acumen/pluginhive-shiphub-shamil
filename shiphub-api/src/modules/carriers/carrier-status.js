/**
 * Statuses a carrier can report. Tracking-event status and shipment status
 * use these values unchanged (no ShipHub-side translation).
 * Must match shiphub-carrier/src/core/tracking/tracking.engine.js.
 */
export const CARRIER_STATUSES = Object.freeze([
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
]);

const CARRIER_STATUS_SET = new Set(CARRIER_STATUSES);

export function isCarrierStatus(status) {
    return CARRIER_STATUS_SET.has(status);
}
