
import {
    SendMessageCommand,
    ReceiveMessageCommand,
    DeleteMessageCommand,
    ChangeMessageVisibilityCommand,
} from '@aws-sdk/client-sqs';

import { sqsClient as sqs } from '../config/aws.js';

const QUEUE_URL = process.env.SHIPMENT_WEBHOOK_QUEUE_URL;

function assertQueueUrl() {
    if (!QUEUE_URL) {
        throw new Error('SHIPMENT_WEBHOOK_QUEUE_URL is not configured');
    }
}

export async function publishShipmentWebhook(event) {
    assertQueueUrl();

    const result = await sqs.send(
        new SendMessageCommand({
            QueueUrl: QUEUE_URL,
            MessageBody: JSON.stringify(event),
        })
    );

    return {
        messageId: result.MessageId,
    };
}

export async function receiveShipmentWebhooks({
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

    const result = await sqs.send(command, {
        abortSignal,
    });

    return result.Messages ?? [];
}

export async function acknowledgeShipmentWebhook(receiptHandle) {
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

export async function changeShipmentWebhookVisibility(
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
