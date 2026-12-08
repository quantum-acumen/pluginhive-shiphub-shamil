
const TRACKING_STATES = Object.freeze({
    LABEL_CREATED: {
        terminal: false,
        description: "Shipment label created",
        next: [
            { status: "PICKED_UP", weight: 100 }
        ]
    },

    PICKED_UP: {
        terminal: false,
        description: "Shipment picked up by carrier",
        next: [
            { status: "IN_TRANSIT", weight: 100 }
        ]
    },

    IN_TRANSIT: {
        terminal: false,
        description: "Shipment is in transit",
        next: [
            { status: "AT_TRANSIT_HUB", weight: 70 },
            { status: "AT_DESTINATION_HUB", weight: 30 }
        ]
    },

    AT_TRANSIT_HUB: {
        terminal: false,
        description: "Shipment arrived at transit hub",
        next: [
            { status: "IN_TRANSIT", weight: 35 },
            { status: "AT_DESTINATION_HUB", weight: 65 }
        ]
    },

    AT_DESTINATION_HUB: {
        terminal: false,
        description: "Shipment arrived at destination hub",
        next: [
            { status: "OUT_FOR_DELIVERY", weight: 100 }
        ]
    },

    OUT_FOR_DELIVERY: {
        terminal: false,
        description: "Shipment is out for delivery",
        next: [
            { status: "DELIVERED", weight: 85 },
            { status: "DELIVERY_ATTEMPT_FAILED", weight: 15 }
        ]
    },

    DELIVERY_ATTEMPT_FAILED: {
        terminal: false,
        description: "Delivery attempt was unsuccessful",
        next: [
            { status: "OUT_FOR_DELIVERY", weight: 80 },
            { status: "RETURN_INITIATED", weight: 20 }
        ]
    },

    RETURN_INITIATED: {
        terminal: false,
        description: "Shipment return initiated",
        next: [
            { status: "RETURNED", weight: 100 }
        ]
    },

    DELIVERED: {
        terminal: true,
        description: "Shipment delivered successfully",
        next: []
    },

    RETURNED: {
        terminal: true,
        description: "Shipment returned to sender",
        next: []
    },

    CANCELLED: {
        terminal: true,
        description: "Shipment cancelled",
        next: []
    }
});

export function getAllTrackingStatuses() {
    return Object.keys(TRACKING_STATES);
}

export function isValidTrackingStatus(status) {
    return Object.hasOwn(TRACKING_STATES, status);
}

export function isTerminalStatus(status) {
    const state = TRACKING_STATES[status];

    if (!state) {
        throw new Error(`Unknown tracking status: ${status}`);
    }

    return state.terminal;
}

export function getTrackingDescription(status) {
    const state = TRACKING_STATES[status];

    if (!state) {
        throw new Error(`Unknown tracking status: ${status}`);
    }

    return state.description;
}

function getTransitions(currentStatus, overrides = {}) {
    const state = TRACKING_STATES[currentStatus];

    if (!state) {
        throw new Error(
            `Unknown tracking status: ${currentStatus}`
        );
    }

    if (state.terminal) {
        return [];
    }

    return overrides[currentStatus] ?? state.next;
}

export function getReachableNextStates(
    currentStatus,
    { transitionOverrides = {} } = {}
) {
    const transitions = getTransitions(
        currentStatus,
        transitionOverrides
    );

    return [...new Set(
        transitions.map(({ status }) => status)
    )];
}

function weightedChoice(options, random = Math.random) {
    if (!options.length) {
        return null;
    }

    const sample = random();

    if (
        !Number.isFinite(sample) ||
        sample < 0 ||
        sample >= 1
    ) {
        throw new TypeError(
            "random must return a number between 0 and 1"
        );
    }

    const totalWeight = options.reduce(
        (total, option) => {
            if (
                !Number.isFinite(option.weight) ||
                option.weight <= 0
            ) {
                throw new TypeError(
                    "Transition weights must be positive numbers"
                );
            }

            return total + option.weight;
        },
        0
    );

    let threshold = sample * totalWeight;

    for (const option of options) {
        threshold -= option.weight;

        if (threshold < 0) {
            return option.status;
        }
    }

    return options.at(-1).status;
}

export function getNextTrackingStatus(
    currentStatus,
    {
        random = Math.random,
        transitionOverrides = {}
    } = {}
) {
    const state = TRACKING_STATES[currentStatus];

    if (!state) {
        throw new Error(
            `Unknown tracking status: ${currentStatus}`
        );
    }

    if (state.terminal) {
        return null;
    }

    const transitions = getTransitions(
        currentStatus,
        transitionOverrides
    );

    return weightedChoice(transitions, random);
}

export function getRandomTrackingDelay({
    minDelayMs,
    maxDelayMs,
    random = Math.random
}) {
    if (
        !Number.isFinite(minDelayMs) ||
        !Number.isFinite(maxDelayMs) ||
        minDelayMs < 0 ||
        maxDelayMs < minDelayMs
    ) {
        throw new TypeError("Invalid tracking delay range");
    }

    const sample = random();

    if (
        !Number.isFinite(sample) ||
        sample < 0 ||
        sample >= 1
    ) {
        throw new TypeError(
            "random must return a number between 0 and 1"
        );
    }

    return Math.floor(
        minDelayMs +
        sample * (maxDelayMs - minDelayMs + 1)
    );
}
