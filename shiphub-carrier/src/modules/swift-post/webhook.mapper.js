export function formatSwiftPostWebhook(event) {
    return {
        notification_id: event.event_id,
        notification_type: "CONSIGNMENT_UPDATE",
        carrier_code: "SWIFT_POST",
        timestamp: event.occurred_at,

        consignment: {
            consignment_number: event.tracking_number,
            reference_id: event.reference,
            old_state: event.previous_status,
            new_state: event.current_status,
            message: event.description
        }
    };
}