import { mapCarrierStatus } from "../../../utils/map-carrier-status.js";

function parseOccurredAt(rawTimestamp) {
    const date = rawTimestamp ? new Date(rawTimestamp) : new Date();
    if (Number.isNaN(date.getTime())) {
        throw new Error(`Invalid webhook timestamp: ${rawTimestamp}`);
    }
    return date.toISOString();
}

function normalizeMockExpress(payload) {
    // Support both nested (`payload.data.*`) and flat (`payload.*`) shapes
    const data = payload?.data ?? payload;

    const eventId = payload?.event_id ?? payload?.eventId ?? payload?.id;
    const reference = data?.reference ?? data?.tracking_number ?? data?.tracking_id;
    const status = data?.current_status ?? data?.status;
    const rawTimestamp = payload?.occurred_at ?? data?.timestamp ?? payload?.timestamp;

    if (
        typeof eventId !== 'string' || !eventId.trim() ||
        typeof reference !== 'string' || !reference.trim() ||
        typeof status !== 'string' || !status.trim()
    ) {
        throw new Error('Invalid MockExpress webhook payload');
    }

    return {
        carrier: 'mock_express',
        eventId,
        reference,
        status: mapCarrierStatus('mock_express', status),
        occurredAt: parseOccurredAt(rawTimestamp),
        raw: payload,
    };
}

function normalizeSwiftPost(payload) {
    if (
        typeof payload?.id !== 'string' ||
        typeof payload?.shipment?.tracking_code !== 'string' ||
        typeof payload?.shipment?.status !== 'string' ||
        typeof payload?.timestamp !== 'string'
    ) {
        throw new Error('Invalid SwiftPost webhook payload');
    }

    return {
        carrier: 'swift_post',
        eventId: payload.id,
        reference: payload.shipment.tracking_code,
        status: mapCarrierStatus('swift_post', payload.shipment.status),
        occurredAt: parseOccurredAt(payload.timestamp),
        raw: payload,
    };
}

const ADAPTERS = {
    mock_express: normalizeMockExpress,
    swift_post: normalizeSwiftPost,
};

export function normalizeCarrierWebhook(carrier, payload) {
    if (typeof carrier !== 'string' || !carrier.trim()) {
        throw new Error('Carrier name is required');
    }

    const normalize = ADAPTERS[carrier.trim().toLowerCase()];
    if (!normalize) {
        throw new Error(`Unsupported carrier webhook: ${carrier}`);
    }

    return normalize(payload);
}
