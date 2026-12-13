const STATUS_MAP = {
    LABEL_CREATED: 'LABEL_CREATED',
    PICKED_UP: 'PICKED_UP',
    IN_TRANSIT: 'IN_TRANSIT',
    AT_TRANSIT_HUB: 'ARRIVED_AT_FACILITY',
    AT_DESTINATION_HUB: 'ARRIVED_AT_FACILITY',
    OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
    DELIVERY_ATTEMPT_FAILED: 'DELIVERY_ATTEMPT_FAILED', // Add to SUPPORTED_STATUSES
    RETURN_INITIATED: 'RETURN_INITIATED',               // Add to SUPPORTED_STATUSES
    DELIVERED: 'DELIVERED',
    RETURNED: 'RETURNED',                               // Add to SUPPORTED_STATUSES
    CANCELLED: 'CANCELLED',
};

export function mapCarrierStatus(carrier, status) {
    const normalizedStatus = String(status ?? '')
        .trim()
        .toUpperCase();

    const mappedStatus = STATUS_MAP[normalizedStatus];

    if (!mappedStatus) {
        throw new Error(
            `Unknown status "${status}" received from carrier "${carrier}"`
        );
    }

    return mappedStatus;
}