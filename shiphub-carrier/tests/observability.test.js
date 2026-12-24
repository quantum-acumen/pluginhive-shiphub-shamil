import test from "node:test";
import assert from "node:assert/strict";

import { buildRecord, setLogService } from "../src/shared/logger.js";
import {
    getCorrelationId,
    isSafeCorrelationId,
    resolveCorrelationId,
    runWithCorrelation
} from "../src/shared/correlation-context.js";
import {
    carrierLabel,
    labelsTotal,
    recordLabel,
    recordStatusChange,
    recordWebhookDelivery,
    registry,
    statusChangesTotal,
    webhookDeliveriesTotal
} from "../src/shared/metrics.js";
import { DEMO_HAPPY_PATH, getTrackingProfile } from "../src/config/tracking-config.js";
import { getNextTrackingStatus } from "../src/core/tracking/tracking.engine.js";

setLogService("shiphub-carrier");

// ---- logger ----------------------------------------------------------------

test("a log record is one flat JSON object with the core fields", () => {
    const record = buildRecord("info", ["Webhook delivered", { event: "webhook.delivered", eventId: "e1" }]);

    assert.equal(record.level, "info");
    assert.equal(record.service, "shiphub-carrier");
    assert.equal(record.message, "Webhook delivered");
    assert.equal(record.event, "webhook.delivered");
    assert.equal(record.eventId, "e1");
    assert.match(record.timestamp, /^\d{4}-\d{2}-\d{2}T/);
    assert.doesNotThrow(() => JSON.parse(JSON.stringify(record)));
});

test("the correlation ID in scope is added to every record", () => {
    runWithCorrelation("day42-abcdef12", () => {
        assert.equal(buildRecord("info", ["inside"]).correlationId, "day42-abcdef12");
    });
    assert.equal(buildRecord("info", ["outside"]).correlationId, undefined);
});

test("secrets are redacted by key name, at any depth", () => {
    const record = buildRecord("info", ["calling", { headers: { authorization: "Bearer x", "x-api-key": "k" }, webhookSecret: "s" }]);

    assert.equal(record.headers.authorization, "[REDACTED]");
    assert.equal(record.headers["x-api-key"], "[REDACTED]");
    assert.equal(record.webhookSecret, "[REDACTED]");
});

test("callers cannot overwrite the core fields", () => {
    const record = buildRecord("info", ["real", { level: "error", service: "spoofed", message: "fake" }]);

    assert.equal(record.level, "info");
    assert.equal(record.service, "shiphub-carrier");
    assert.equal(record.message, "real");
});

test("older call styles still log: an Error, extra strings, a bare error", () => {
    const failed = buildRecord("error", ["Failed on migration 003:", new Error("boom")]);
    assert.equal(failed.message, "Failed on migration 003:");
    assert.equal(failed.error.message, "boom");

    assert.equal(buildRecord("info", ["[Worker 1]", "a:", "b -> c"]).message, "[Worker 1] a: b -> c");

    const bare = buildRecord("error", [new Error("lost connection")]);
    assert.equal(bare.message, "lost connection");
    assert.equal(bare.error.name, "Error");
});

// ---- correlation ID -------------------------------------------------------

test("a plain caller ID is kept; anything unsafe is replaced", () => {
    assert.equal(resolveCorrelationId("day41-4217de1d-50a3"), "day41-4217de1d-50a3");
    assert.equal(isSafeCorrelationId("short"), false);
    assert.equal(isSafeCorrelationId("has spaces in it"), false);
    assert.equal(isSafeCorrelationId("<script>alert(1)</script>"), false);
    assert.match(resolveCorrelationId("x\nInjected: header"), /^[0-9a-f-]{36}$/);
    assert.match(resolveCorrelationId(undefined), /^[0-9a-f-]{36}$/);
});

test("the correlation ID is only in scope inside runWithCorrelation", async () => {
    await runWithCorrelation("day42-scope-test", async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        assert.equal(getCorrelationId(), "day42-scope-test");
    });
    assert.equal(getCorrelationId(), null);
});

// ---- metrics --------------------------------------------------------------

test("unknown carriers, statuses and outcomes never create new series", async () => {
    labelsTotal.reset();
    statusChangesTotal.reset();
    webhookDeliveriesTotal.reset();

    recordLabel("MOCK_EXPRESS", "created");
    recordLabel("attacker-carrier", "whatever");
    recordStatusChange("SWIFT_POST", "NOT_A_STATUS");
    recordWebhookDelivery("mock_express", "delivered");

    assert.equal(carrierLabel("mock_express"), "MOCK_EXPRESS");

    const labels = (await labelsTotal.get()).values.map((v) => v.labels);
    assert.deepEqual(labels, [
        { carrier: "MOCK_EXPRESS", outcome: "created" },
        { carrier: "unknown", outcome: "error" },
    ]);
    assert.deepEqual((await statusChangesTotal.get()).values[0].labels, { carrier: "SWIFT_POST", status: "unknown" });

    const text = await registry.metrics();
    assert.match(text, /shiphub_carrier_webhook_deliveries_total\{carrier="MOCK_EXPRESS",outcome="delivered"\} 1/);
});

// ---- demo mode ------------------------------------------------------------

test("demo mode takes every shipment straight to DELIVERED at a fixed pace", () => {
    const profile = getTrackingProfile("MOCK_EXPRESS", "EXPRESS", { demoMode: true, demoDelayMs: 3000 });
    assert.equal(profile.minDelayMs, 3000);
    assert.equal(profile.maxDelayMs, 3000);

    const path = ["LABEL_CREATED"];
    while (path.length < 10) {
        // random() at the very top of the range would pick the last option of a
        // random choice; with one option per step the path cannot vary.
        const next = getNextTrackingStatus(path.at(-1), {
            random: () => 0.999,
            transitionOverrides: DEMO_HAPPY_PATH,
        });
        if (!next) break;
        path.push(next);
    }
    assert.deepEqual(path, ["LABEL_CREATED", "PICKED_UP", "IN_TRANSIT", "AT_DESTINATION_HUB", "OUT_FOR_DELIVERY", "DELIVERED"]);
});

test("without demo mode the normal profile is unchanged", () => {
    const profile = getTrackingProfile("MOCK_EXPRESS", "STANDARD");
    assert.equal(profile.minDelayMs, 60_000);
    assert.notEqual(profile.transitionOverrides, DEMO_HAPPY_PATH);
});

test("the worker starts the CloudWatch series at 0, for real carriers only", async () => {
    const { primeWorkerSeries, registry: reg } = await import("../src/shared/metrics.js");
    primeWorkerSeries();
    const text = await reg.metrics();
    assert.match(text, /shiphub_carrier_status_changes_total\{carrier="SWIFT_POST",status="RETURNED"[^}]*\} 0/);
    assert.match(text, /shiphub_carrier_webhook_deliveries_total\{carrier="MOCK_EXPRESS",outcome="failed"[^}]*\} 0/);
    assert.doesNotMatch(text, /status="IN_TRANSIT"[^}]*\} 0\n/);
});
