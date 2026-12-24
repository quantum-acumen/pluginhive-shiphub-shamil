
const STANDARD_TRANSITIONS = {
    LABEL_CREATED: [
        { status: "PICKED_UP", weight: 95 },
        { status: "CANCELLED", weight: 5 }
    ]
};

const EXPRESS_TRANSITIONS = {
    LABEL_CREATED: [
        { status: "PICKED_UP", weight: 98 },
        { status: "CANCELLED", weight: 2 }
    ]
};

const ECONOMY_TRANSITIONS = {
    LABEL_CREATED: [
        { status: "PICKED_UP", weight: 96 },
        { status: "CANCELLED", weight: 4 }
    ]
};

const PRIORITY_TRANSITIONS = {
    LABEL_CREATED: [
        { status: "PICKED_UP", weight: 98 },
        { status: "CANCELLED", weight: 2 }
    ]
};

export const trackingProfiles = Object.freeze({
    "MOCK_EXPRESS:STANDARD": {
        minDelayMs: 60_000,
        maxDelayMs: 180_000,
        transitionOverrides: STANDARD_TRANSITIONS
    },

    "MOCK_EXPRESS:EXPRESS": {
        minDelayMs: 15_000,
        maxDelayMs: 60_000,
        transitionOverrides: EXPRESS_TRANSITIONS
    },

    "SWIFT_POST:ECONOMY": {
        minDelayMs: 90_000,
        maxDelayMs: 240_000,
        transitionOverrides: ECONOMY_TRANSITIONS
    },

    "SWIFT_POST:PRIORITY": {
        minDelayMs: 20_000,
        maxDelayMs: 75_000,
        transitionOverrides: PRIORITY_TRANSITIONS
    }
});

// Demo mode (TRACKING_DEMO_MODE): straight to DELIVERED, no random detours.
export const DEMO_HAPPY_PATH = Object.freeze({
    LABEL_CREATED: [{ status: "PICKED_UP", weight: 100 }],
    PICKED_UP: [{ status: "IN_TRANSIT", weight: 100 }],
    IN_TRANSIT: [{ status: "AT_DESTINATION_HUB", weight: 100 }],
    AT_DESTINATION_HUB: [{ status: "OUT_FOR_DELIVERY", weight: 100 }],
    OUT_FOR_DELIVERY: [{ status: "DELIVERED", weight: 100 }]
});

export function getTrackingProfile(
    carrierCode,
    serviceCode,
    { demoMode = false, demoDelayMs = 5000 } = {}
) {
    const key = `${carrierCode}:${serviceCode}`;

    const profile = trackingProfiles[key];

    if (!profile) {
        throw new Error(
            `Tracking profile not found: ${key}`
        );
    }

    if (demoMode) {
        return {
            minDelayMs: demoDelayMs,
            maxDelayMs: demoDelayMs,
            transitionOverrides: DEMO_HAPPY_PATH
        };
    }

    return profile;
}
