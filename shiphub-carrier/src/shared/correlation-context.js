import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

import { setSpanCorrelationId } from "./tracing.js";

/**
 * Correlation ID for the current request or job, kept in AsyncLocalStorage
 * so the logger and outgoing calls can read it without passing it around.
 * Same rules as shiphub-api (src/core/observability/correlation-context.js).
 */

export const CORRELATION_HEADER = "x-correlation-id";

const storage = new AsyncLocalStorage();

// Accept a caller-supplied id only if it is short and plain; otherwise make one.
const SAFE_ID = /^[A-Za-z0-9._:-]{8,100}$/;

export function isSafeCorrelationId(candidate) {
    return typeof candidate === "string" && SAFE_ID.test(candidate.trim());
}

export function resolveCorrelationId(candidate) {
    return isSafeCorrelationId(candidate) ? candidate.trim() : randomUUID();
}

/** Run fn with this correlation ID in scope, and put it on the active span. */
export function runWithCorrelation(correlationId, fn) {
    const id = resolveCorrelationId(correlationId);
    return storage.run({ correlationId: id }, () => {
        setSpanCorrelationId(id);
        return fn();
    });
}

export function getCorrelationId() {
    return storage.getStore()?.correlationId ?? null;
}

/**
 * Express middleware: take the caller's x-correlation-id (shiphub-api sends
 * it on every carrier call), or make one, echo it back, and keep it in scope
 * for the rest of the request.
 */
export function correlationMiddleware() {
    return (req, res, next) => {
        const id = resolveCorrelationId(req.get(CORRELATION_HEADER));
        res.setHeader(CORRELATION_HEADER, id);
        runWithCorrelation(id, next);
    };
}
