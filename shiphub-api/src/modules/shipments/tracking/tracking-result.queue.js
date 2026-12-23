
import {
    ReceiveMessageCommand,
    DeleteMessageCommand,
    ChangeMessageVisibilityCommand,
    GetQueueAttributesCommand,
} from '@aws-sdk/client-sqs';
import { sqsClient as sqs } from '../../../core/config/aws.js';
import { config } from '../../../core/config/config.js';
import { withoutTracing } from '../../../core/observability/tracing.js';

// Same queue the API publishes to (webhooks/shipment-webhook.queue.js).
const QUEUE_URL = config.aws.shipmentWebhookQueueUrl;

export const TRACKING_RESULT_QUEUE_URL = QUEUE_URL;

function assertQueueUrl() {
    if (!QUEUE_URL) {
        throw new Error('SHIPMENT_WEBHOOK_QUEUE_URL is not configured');
    }
};

export async function receiveTrackingResults({
    maxMessages = 1,
    waitTimeSeconds = 20,
    visibilityTimeout = 120,
    abortSignal,
} = {}) {
    assertQueueUrl();

    const command = new ReceiveMessageCommand({
        QueueUrl: QUEUE_URL,
        MaxNumberOfMessages: Math.max(
            1,
            Math.min(Math.floor(maxMessages), 10)
        ),
        WaitTimeSeconds: Math.max(
            0,
            Math.min(Math.floor(waitTimeSeconds), 20)
        ),
        VisibilityTimeout: Math.max(
            0,
            Math.min(Math.floor(visibilityTimeout), 43200)
        ),
        AttributeNames: [
            'ApproximateReceiveCount',
            'SentTimestamp',
        ],
        MessageAttributeNames: ['All'],
    });

    // Long polls run all the time, so they get no span of their own. Each
    // message gets a "process" span in the worker instead.
    const result = await withoutTracing(() => sqs.send(command, {
        abortSignal,
    }));

    return result.Messages ?? [];
}

export async function acknowledgeTrackingResult(receiptHandle) {
    assertQueueUrl();

    if (!receiptHandle) {
        throw new Error('SQS receipt handle is required');
    }

    await sqs.send(
        new DeleteMessageCommand({
            QueueUrl: QUEUE_URL,
            ReceiptHandle: receiptHandle,
        })
    );
}

export async function changeTrackingResultVisibility(
    receiptHandle,
    visibilityTimeout
) {
    assertQueueUrl();

    if (!receiptHandle) {
        throw new Error('SQS receipt handle is required');
    }

    await sqs.send(
        new ChangeMessageVisibilityCommand({
            QueueUrl: QUEUE_URL,
            ReceiptHandle: receiptHandle,
            VisibilityTimeout: Math.max(
                0,
                Math.min(Math.floor(visibilityTimeout), 43200)
            ),
        })
    );
}

// Queue depth for the metrics endpoint. Short timeout so a slow SQS call
// never holds up a Prometheus scrape.
export async function getTrackingResultQueueAttributes(attributeNames) {
    assertQueueUrl();

    const result = await withoutTracing(() => sqs.send(
        new GetQueueAttributesCommand({
            QueueUrl: QUEUE_URL,
            AttributeNames: attributeNames,
        }),
        { abortSignal: AbortSignal.timeout(2000) }
    ));

    return result.Attributes ?? {};
}
