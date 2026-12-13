const STATUS_PROGRESSION = Object.freeze({
    PENDING: 0,
    BOOKED: 1,
    IN_TRANSIT: 2,
    OUT_FOR_DELIVERY: 3,
    DELIVERY_ATTEMPT_FAILED: 3, // Same rank so retry -> OUT_FOR_DELIVERY is allowed
    RETURN_INITIATED: 4,
    RETURNED: 5,
    DELIVERED: 5,
    CANCELLED: 5,
});

const TERMINAL_ITEM_STATUSES = new Set(['DELIVERED', 'RETURNED', 'CANCELLED']);

export function resolveNextItemStatus(currentStatus, carrierStatus) {
    const nextItemStatus = carrierStatus;

    // 1. Reject unknown carrier statuses
    if (!nextItemStatus) {
        throw new Error(`Unmapped carrier status: ${carrierStatus}`);
    }

    // 2. Never overwrite an already-terminal item status (DELIVERED, RETURNED, CANCELLED)
    if (TERMINAL_ITEM_STATUSES.has(currentStatus)) {
        return currentStatus;
    }

    // 3. Cancellation is allowed anytime before a terminal state
    if (nextItemStatus === 'CANCELLED') {
        return 'CANCELLED';
    }

    // 4. Enforce forward-only progression (protects against out-of-order SQS webhooks)
    const currentRank = STATUS_PROGRESSION[currentStatus] ?? -1;
    const nextRank = STATUS_PROGRESSION[nextItemStatus];

    if (nextRank >= currentRank) {
        return nextItemStatus;
    }

    // Ignore stale/out-of-order events
    return currentStatus;
}
