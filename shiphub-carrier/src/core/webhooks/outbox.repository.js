import { randomUUID } from 'node:crypto';
import { formatMockExpressWebhook } from "../../modules/mock-express/webhook.mapper.js";
import { formatSwiftPostWebhook } from "../../modules/swift-post/webhook.mapper.js";

// Set by the shipment's creating request (shipment.repository.js), or null.
const correlationOf = (shipment) => shipment?.metadata?.correlation_id ?? null;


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
                payload,
                correlation_id
            )
            VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [
            event.event_id,
            shipment.id,
            shipment.carrier_code,
            "SHIPMENT_STATUS_CHANGED",
            payload,
            correlationOf(shipment)
        ]
    );
}

export async function insertLabelCreatedOutboxEvent(
    client,
    shipment,
    labelSvg
) {
    if (!labelSvg) {
        throw new Error('Shipping label SVG is required');
    }

    const eventId = randomUUID();

    const payload = {
        event_id: eventId,
        event_type: 'SHIPMENT_LABEL_CREATED',
        event_version: 1,
        occurred_at: new Date().toISOString(),

        // ShipHub shipment reference, not carrier DB ID.
        reference: shipment.reference,

        carrier_code: shipment.carrier_code,
        carrier: shipment.carrier_code,
        tracking_number: shipment.tracking_number,

        label: {
            content_type: 'image/svg+xml',
            content: labelSvg
        }
    };

    await client.query(
        `
            INSERT INTO webhook_outbox (
                event_id,
                shipment_id,
                carrier_code,
                event_type,
                payload,
                correlation_id
            )
            VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [
            eventId,
            shipment.id,
            shipment.carrier_code,
            'SHIPMENT_LABEL_CREATED',
            payload,
            correlationOf(shipment)
        ]
    );

    return eventId;
}
