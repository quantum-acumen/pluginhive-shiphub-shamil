import { mapCarrierStatus } from "../../../utils/map-carrier-status.js";

function parseOccurredAt(rawTimestamp) {
    const date = rawTimestamp ? new Date(rawTimestamp) : new Date();
    if (Number.isNaN(date.getTime())) {
        throw new Error(`Invalid webhook timestamp: ${rawTimestamp}`);
    }
    return date.toISOString();
}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Mock Express payload (shiphub-carrier/.../mock-express/webhook.mapper.js):
 * { event_id, event_type, carrier, occurred_at,
 *   data: { tracking_number, reference, previous_status, current_status, description } }
 */
function normalizeMockExpress(payload) {
    const data = payload?.data;

    if (
        !isText(payload?.event_id) ||
        !isText(data?.reference) ||
        !isText(data?.current_status)
    ) {
        throw new Error('Invalid MockExpress webhook payload');
    }

    return {
        eventId: payload.event_id,
        reference: data.reference,
        trackingNumber: data.tracking_number ?? null,
        status: mapCarrierStatus('mock_express', data.current_status),
        previousStatus: data.previous_status ?? null,
        description: data.description ?? null,
        occurredAt: parseOccurredAt(payload.occurred_at),
        raw: payload,
    };
}

/**
 * Swift Post payload (shiphub-carrier/.../swift-post/webhook.mapper.js):
 * { notification_id, notification_type, carrier_code, timestamp,
 *   consignment: { consignment_number, reference_id, old_state, new_state, message } }
 */
function normalizeSwiftPost(payload) {
    const consignment = payload?.consignment;

    if (
        !isText(payload?.notification_id) ||
        !isText(consignment?.reference_id) ||
        !isText(consignment?.new_state)
    ) {
        throw new Error('Invalid SwiftPost webhook payload');
    }

    return {
        eventId: payload.notification_id,
        reference: consignment.reference_id,
        trackingNumber: consignment.consignment_number ?? null,
        status: mapCarrierStatus('swift_post', consignment.new_state),
        previousStatus: consignment.old_state ?? null,
        description: consignment.message ?? null,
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
