import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { sqsClient as sqs } from '../../../core/config/aws.js';
import { config } from '../../../core/config/config.js';
import { logger } from '../../../core/observability/logger.js';

function send(queueUrl, event) {
    return sqs.send(
        new SendMessageCommand({
            QueueUrl: queueUrl,
            MessageBody: JSON.stringify(event),
        })
    );
}

/**
 * Publishes one tracking event to both consumers' queues:
 *  - SHIPMENT_WEBHOOK_QUEUE_URL  -> shiphub-worker (shipment + item status)
 *  - SHIPMENT_TRACKING_QUEUE_URL -> shiphub-tracking (event history)
 * Each consumer has its own queue, so both receive every event.
 * If either send fails the call throws; the carrier retries and both
 * consumers de-duplicate by eventId.
 */
export async function publishShipmentWebhook(event) {
    const { shipmentWebhookQueueUrl, trackingQueueUrl } = config.aws;

    if (!shipmentWebhookQueueUrl) {
        throw new Error('SHIPMENT_WEBHOOK_QUEUE_URL is not configured');
    }

    if (!trackingQueueUrl) {
        throw new Error('SHIPMENT_TRACKING_QUEUE_URL is not configured');
    }

    const [result] = await Promise.all([
        send(shipmentWebhookQueueUrl, event),
        send(trackingQueueUrl, event),
    ]);

    logger.info('Tracking event published', {
        event: 'tracking.event.published',
        outcome: 'success',
        eventId: event.event?.eventId,
        shipmentId: event.event?.shipmentId,
        status: event.event?.status,
        messageId: result.MessageId,
    });

    return {
        messageId: result.MessageId,
    };
}
