
import test from "node:test";
import assert from "node:assert/strict";

import {
    getAllTrackingStatuses,
    isValidTrackingStatus,
    isTerminalStatus,
    getReachableNextStates,
    getNextTrackingStatus,
    getTrackingDescription,
    getRandomTrackingDelay
} from "../src/core/tracking/tracking.engine.js";


test("all tracking states are recognized", () => {
    assert.equal(
        isValidTrackingStatus("LABEL_CREATED"),
        true
    );

    assert.equal(
        isValidTrackingStatus("DELIVERED"),
        true
    );

    assert.equal(
        isValidTrackingStatus("UNKNOWN"),
        false
    );
});


test("terminal statuses are identified correctly", () => {
    assert.equal(isTerminalStatus("DELIVERED"), true);
    assert.equal(isTerminalStatus("RETURNED"), true);
    assert.equal(isTerminalStatus("CANCELLED"), true);

    assert.equal(isTerminalStatus("IN_TRANSIT"), false);
});


test("terminal states have no reachable next states", () => {
    assert.deepEqual(
        getReachableNextStates("DELIVERED"),
        []
    );

    assert.deepEqual(
        getReachableNextStates("CANCELLED"),
        []
    );
});


test("LABEL_CREATED can transition to PICKED_UP", () => {
    assert.deepEqual(
        getReachableNextStates("LABEL_CREATED"),
        ["PICKED_UP"]
    );
});


test("carrier override allows cancellation", () => {
    const overrides = {
        LABEL_CREATED: [
            { status: "PICKED_UP", weight: 95 },
            { status: "CANCELLED", weight: 5 }
        ]
    };

    assert.deepEqual(
        getReachableNextStates("LABEL_CREATED", {
            transitionOverrides: overrides
        }),
        ["PICKED_UP", "CANCELLED"]
    );
});


test("weighted choice selects the expected transition", () => {
    const overrides = {
        OUT_FOR_DELIVERY: [
            { status: "DELIVERED", weight: 85 },
            { status: "DELIVERY_ATTEMPT_FAILED", weight: 15 }
        ]
    };

    const delivered = getNextTrackingStatus(
        "OUT_FOR_DELIVERY",
        {
            transitionOverrides: overrides,
            random: () => 0.5
        }
    );

    assert.equal(delivered, "DELIVERED");

    const failed = getNextTrackingStatus(
        "OUT_FOR_DELIVERY",
        {
            transitionOverrides: overrides,
            random: () => 0.95
        }
    );

    assert.equal(failed, "DELIVERY_ATTEMPT_FAILED");
});


test("terminal state returns null", () => {
    assert.equal(
        getNextTrackingStatus("DELIVERED"),
        null
    );
});


test("random delay stays within configured range", () => {
    const delay = getRandomTrackingDelay({
        minDelayMs: 1000,
        maxDelayMs: 5000,
        random: () => 0.5
    });

    assert.ok(delay >= 1000);
    assert.ok(delay <= 5000);
});


test("invalid random values are rejected", () => {
    assert.throws(() => {
        getNextTrackingStatus("LABEL_CREATED", {
            random: () => 1
        });
    });

    assert.throws(() => {
        getRandomTrackingDelay({
            minDelayMs: 100,
            maxDelayMs: 200,
            random: () => -1
        });
    });
});


test("all defined states have descriptions", () => {
    for (const status of getAllTrackingStatuses()) {
        assert.ok(
            getTrackingDescription(status).length > 0
        );
    }
});
