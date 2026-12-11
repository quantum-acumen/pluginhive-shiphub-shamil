const STATUS_MAP = {
    LABEL_CREATED: 'BOOKED',
    BOOKED: 'BOOKED',

    PICKED_UP: 'IN_TRANSIT',
    IN_TRANSIT: 'IN_TRANSIT',
    ARRIVED_AT_FACILITY: 'IN_TRANSIT',
    DEPARTED_FACILITY: 'IN_TRANSIT',

    OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
    DELIVERED: 'DELIVERED',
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