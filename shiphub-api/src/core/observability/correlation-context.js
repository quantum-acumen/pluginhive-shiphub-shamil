import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { trace } from '@opentelemetry/api';

export const CORRELATION_HEADER = 'x-correlation-id';

const storage = new AsyncLocalStorage();

// Accept a caller-supplied id only if it is short and plain; otherwise make one.
const SAFE_ID = /^[A-Za-z0-9._:-]{8,100}$/;

export function resolveCorrelationId(candidate) {
    const value = typeof candidate === 'string' ? candidate.trim() : '';
    return SAFE_ID.test(value) ? value : randomUUID();
}

// Span attribute shared by every ShipHub service; the collector indexes it in
// X-Ray as the annotation `shiphub_correlation_id` (copied by deploy/otel/collector.yaml).
export const CORRELATION_ATTRIBUTE = 'shiphub.correlation_id';

/** Run fn with this correlation ID in scope, and put it on the active span. */
export function runWithCorrelation(correlationId, fn) {
    const id = resolveCorrelationId(correlationId);
    return storage.run({ correlationId: id }, () => {
        // No-op when tracing is off or no span is active.
        trace.getActiveSpan()?.setAttribute(CORRELATION_ATTRIBUTE, id);
        return fn();
    });
}

export function getCorrelationId() {
    return storage.getStore()?.correlationId ?? null;
}
