import {
    ReceiveMessageCommand,
    DeleteMessageCommand,
    ChangeMessageVisibilityCommand,
    GetQueueAttributesCommand,
} from '@aws-sdk/client-sqs';
import { sqsClient as sqs } from '../config/aws.js';
import { env } from '../config/env.js';

const INCOMING_QUEUE_URL = env.aws.trackingQueueUrl;

function assertQueueUrl() {
    if (!INCOMING_QUEUE_URL) {
        throw new Error('SHIPMENT_TRACKING_QUEUE_URL is not configured');
    }
}

export async function receiveTrackingEvents({ 
    maxMessages = 1,
    waitTimeSeconds = 20,
    visibilityTimeout = 120,
    abortSignal,
 } = {}) {

    assertQueueUrl();

    const command = new ReceiveMessageCommand({
        QueueUrl: INCOMING_QUEUE_URL,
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

    const result = await sqs.send(command, {
        abortSignal,
    });

    return result.Messages ?? [];
}

export async function acknowledgeTrackingEvent(receiptHandle) {
    if (!receiptHandle) throw new Error('SQS receipt handle is required');

    await sqs.send(new DeleteMessageCommand({
        QueueUrl: INCOMING_QUEUE_URL,
        ReceiptHandle: receiptHandle,
    }));
}

export async function retryTrackingEvent(receiptHandle, seconds) {
    if (!receiptHandle) throw new Error('SQS receipt handle is required');

    await sqs.send(new ChangeMessageVisibilityCommand({
        QueueUrl: INCOMING_QUEUE_URL,
        ReceiptHandle: receiptHandle,
        VisibilityTimeout: Math.max(0, Math.min(Math.floor(seconds), 43200)),
    }));
}

// Queue depth for the metrics endpoint. Short timeout so a slow SQS call
// never holds up a Prometheus scrape.
export async function getTrackingQueueAttributes(attributeNames) {
    assertQueueUrl();

    const result = await sqs.send(new GetQueueAttributesCommand({
        QueueUrl: INCOMING_QUEUE_URL,
        AttributeNames: attributeNames,
    }), { abortSignal: AbortSignal.timeout(2000) });

    return result.Attributes ?? {};
}
