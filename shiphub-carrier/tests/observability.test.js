import test from "node:test";
import assert from "node:assert/strict";

import { buildRecord, setLogService } from "../src/shared/logger.js";
import {
    getCorrelationId,
    isSafeCorrelationId,
    resolveCorrelationId,
    runWithCorrelation
} from "../src/shared/correlation-context.js";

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
    await runWithCorrelation("day41-scope-test", async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        assert.equal(getCorrelationId(), "day41-scope-test");
    });
    assert.equal(getCorrelationId(), null);
});
