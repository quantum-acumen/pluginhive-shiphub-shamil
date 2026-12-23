import { config } from '../../../core/config/config.js';
import { CORRELATION_HEADER, getCorrelationId } from '../../../core/observability/correlation-context.js';

export class TrackingServiceError extends Error {
    constructor(message, { status = null, cause } = {}) {
        super(message, cause ? { cause } : undefined);
        this.name = 'TrackingServiceError';
        this.status = status;
    }
}

function toIsoString(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

// Tracking Service rows (snake_case) -> the GraphQL TrackingEvent shape.
function mapEvent(row) {
    return {
        eventId: row.event_id ?? row.eventId ?? null,
        status: row.status,
        description: row.description ?? null,
        location: row.location ?? null,
        occurredAt: toIsoString(row.occurred_at ?? row.occurredAt),
    };
}

/**
 * Reads one shipment's tracking history from shiphub-tracking.
 * Returns null when the Tracking Service has no record yet (404).
 * Throws TrackingServiceError on timeout, network error or any other status.
 */
export async function fetchTrackingHistory(shipmentId, {
    fetchImpl = fetch,
    url = config.trackingService.url,
    timeoutMs = config.trackingService.timeoutMs,
    internalKey = config.apiInternalKey,
} = {}) {
    const headers = { Accept: 'application/json', 'x-internal-key': internalKey };
    const correlationId = getCorrelationId();
    if (correlationId) headers[CORRELATION_HEADER] = correlationId;

    let response;
    try {
        response = await fetchImpl(
            `${url}/internal/v1/shipments/${encodeURIComponent(shipmentId)}/tracking`,
            { headers, signal: AbortSignal.timeout(timeoutMs) },
        );
    } catch (error) {
        const reason = error?.name === 'TimeoutError'
            ? `timed out after ${timeoutMs}ms`
            : 'unreachable';
        throw new TrackingServiceError(`Tracking Service ${reason}`, { cause: error });
    }

    if (response.status === 404) return null;

    if (!response.ok) {
        throw new TrackingServiceError(
            `Tracking Service answered ${response.status}`,
            { status: response.status },
        );
    }

    const body = await response.json().catch(() => null);
    const data = body?.data;
    if (!data || !Array.isArray(data.events)) {
        throw new TrackingServiceError('Tracking Service returned an unexpected body');
    }

    return {
        status: data.current_status ?? null,
        carrierStatus: data.carrier_status ?? null,
        lastTrackedAt: toIsoString(data.last_tracked_at),
        events: data.events.map(mapEvent),
    };
}
