
import { CarrierError } from "./error.js";
import { CORRELATION_HEADER, getCorrelationId } from "../../../core/observability/correlation-context.js";
import { logger } from "../../../core/observability/logger.js";
import { performance } from "node:perf_hooks";

async function carrierRequestInner(
    carrier,
    url,
    init = {},
    timeoutMs = 3000
) {
    let response;

    const headers = new Headers(init.headers ?? {});
    const correlationId = getCorrelationId();

    if (correlationId) {
        headers.set(CORRELATION_HEADER, correlationId);
    }

    try {
        response = await fetch(url, {
            ...init,
            headers,
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (error) {
        const timedOut =
            error?.name === 'TimeoutError' ||
            error?.name === 'AbortError';

        throw new CarrierError(
            carrier,
            timedOut ? 'timeout' : 'unavailable',
            timedOut
                ? `Carrier did not respond within ${timeoutMs}ms`
                : 'Could not connect to carrier',
            { cause: error }
        );
    }

    if (!response.ok) {
        const kind =
            response.status >= 500
                ? 'unavailable'
                : 'rejected';

        throw new CarrierError(
            carrier,
            kind,
            `Carrier returned HTTP ${response.status}`,
            { status: response.status }
        );
    }

    // Some operations may legitimately return no content.
    if (response.status === 204) {
        return null;
    }

    const contentType = response.headers.get('content-type') ?? '';

    if (!contentType.toLowerCase().includes('application/json')) {
        throw new CarrierError(
            carrier,
            'bad_response',
            `Expected JSON response, received ${contentType || 'no content type'}`
        );
    }

    try {
        return await response.json();
    } catch (error) {
        throw new CarrierError(
            carrier,
            'bad_response',
            'Carrier returned invalid JSON',
            { cause: error }
        );
    }
}

/**
 * Calls a carrier and logs one line with the outcome and duration.
 * Only the carrier, method and path are logged: never headers (API keys)
 * or request and response bodies.
 */
export async function carrierRequest(carrier, url, init = {}, timeoutMs = 3000) {
    const startedAt = performance.now();
    const fields = {
        event: 'carrier.request',
        carrierCode: carrier,
        method: init.method ?? 'GET',
        path: safePath(url),
    };

    try {
        const body = await carrierRequestInner(carrier, url, init, timeoutMs);

        logger.info('Carrier request completed', {
            ...fields,
            outcome: 'success',
            durationMs: Math.round(performance.now() - startedAt),
        });

        return body;
    } catch (error) {
        logger.warn('Carrier request failed', {
            ...fields,
            outcome: error?.kind ?? 'failure',
            statusCode: error?.status,
            durationMs: Math.round(performance.now() - startedAt),
            error,
        });

        throw error;
    }
}

function safePath(url) {
    try {
        return new URL(url).pathname;
    } catch {
        return undefined;
    }
}
