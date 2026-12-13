
import { CarrierError } from "./error.js";
import { CORRELATION_HEADER, getCorrelationId } from "../../lib/correlation-context.js";

export async function carrierRequest(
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
