import { publishShipmentWebhook } from '../webhooks/shipment-webhook.queue.js';
import { buildTrackingMessage } from '../tracking/tracking-event.contract.js';
import { mapShipmentToTrackingEvent } from '../tracking/map-shipment-tracking-event.js';

export async function handleBookingConfirm({ shipment }) {
    const message = buildTrackingMessage(
        mapShipmentToTrackingEvent({ shipment })
    );

    const result = await publishShipmentWebhook(message);

    return {
        received: true,
        queued: true,
        messageId: result.messageId,
    };
}
