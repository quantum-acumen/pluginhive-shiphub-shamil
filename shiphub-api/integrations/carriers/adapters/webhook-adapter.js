import { mapCarrierStatus } from "../../../utils/map-carrier-status.js";

function normalizeMockExpress(payload) {
    const data = payload?.data;

    if (
        typeof payload?.event_id !== 'string' ||
        typeof data?.reference !== 'string' ||
        typeof data?.current_status !== 'string' ||
        typeof payload?.occurred_at !== 'string'
    ) {
        throw new Error('Invalid MockExpress webhook payload');
    }

    return {
        carrier: 'mock_express',
        eventId: payload.event_id,
        trackingReference: data.reference,
        status: mapCarrierStatus('mock_express', data.current_status),
        occurredAt: new Date(payload.occurred_at).toISOString(),
        raw: payload,
    };
}

function normalizeSwiftPost(payload) {
    // Example if SwiftPost uses different field names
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
        trackingReference: payload.shipment.tracking_code,
        status: mapCarrierStatus('swift_post', payload.shipment.status),
        occurredAt: new Date(payload.timestamp).toISOString(),
        raw: payload,
    };
}

const ADAPTERS = {
    mock_express: normalizeMockExpress,
    swift_post: normalizeSwiftPost,
};

export function normalizeCarrierWebhook(carrier, payload) {
    const normalize = ADAPTERS[carrier];
    if (!normalize) {
        throw new Error(`Unsupported carrier webhook: ${carrier}`);
    }
    return normalize(payload);
}
