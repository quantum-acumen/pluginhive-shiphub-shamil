
import {
    formatMockExpressWebhook
} from "../../modules/mock-express/webhook.mapper.js";

import {
    formatSwiftPostWebhook
} from "../../modules/swift-post/webhook.mapper.js";


const WEBHOOK_FORMATTERS = {
    MOCK_EXPRESS: formatMockExpressWebhook,
    SWIFT_POST: formatSwiftPostWebhook
};


export async function insertTrackingOutboxEvent(
    client,
    shipment,
    event
) {
    const formatter = WEBHOOK_FORMATTERS[
        shipment.carrier_code
    ];

    if (!formatter) {
        throw new Error(
            `Webhook formatter missing for ${shipment.carrier_code}`
        );
    }

    const eventData = {
        event_id: event.event_id,
        occurred_at: event.occurred_at,

        tracking_number: shipment.tracking_number,
        reference: shipment.reference,

        previous_status: event.previous_status,
        current_status: event.current_status,

        description: event.description
    };

    const payload = formatter(eventData);

    await client.query(
        `
            INSERT INTO webhook_outbox (
                event_id,
                shipment_id,
                carrier_code,
                event_type,
                payload
            )
            VALUES ($1, $2, $3, $4, $5)
        `,
        [
            event.event_id,
            shipment.id,
            shipment.carrier_code,
            "SHIPMENT_STATUS_CHANGED",
            payload
        ]
    );
}
