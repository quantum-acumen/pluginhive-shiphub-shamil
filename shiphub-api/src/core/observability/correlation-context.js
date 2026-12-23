import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const CORRELATION_HEADER = 'x-correlation-id';

const storage = new AsyncLocalStorage();

// Accept a caller-supplied id only if it is short and plain; otherwise make one.
const SAFE_ID = /^[A-Za-z0-9._:-]{8,100}$/;

export function resolveCorrelationId(candidate) {
    const value = typeof candidate === 'string' ? candidate.trim() : '';
    return SAFE_ID.test(value) ? value : randomUUID();
}

export function runWithCorrelation(correlationId, fn) {
    return storage.run({ correlationId: resolveCorrelationId(correlationId) }, fn);
}

export function getCorrelationId() {
    return storage.getStore()?.correlationId ?? null;
}
