export function formatMockExpressWebhook(event) {
    return {
        event_id: event.event_id,
        event_type: "shipment.status_changed",
        carrier: "MOCK_EXPRESS",
        occurred_at: event.occurred_at,

        data: {
            tracking_number: event.tracking_number,
            reference: event.reference,
            previous_status: event.previous_status,
            current_status: event.current_status,
            description: event.description
        }
    };
}