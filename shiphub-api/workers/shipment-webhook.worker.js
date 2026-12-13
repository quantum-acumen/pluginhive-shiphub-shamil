
import { setTimeout as sleep } from 'node:timers/promises';

import {
    receiveShipmentWebhooks,
    acknowledgeShipmentWebhook,
    changeShipmentWebhookVisibility,
} from '../queues/shipment-webhook.queue.js';

import { processShipmentWebhook } from '../services/shipment-webhook-processor.service.js';
import { logger } from '../lib/logger.js';
import { PermanentError } from '../lib/permanent-error.js';

function getRetryDelay(receiveCount) {
    const attempt = Math.max(1, Number(receiveCount) || 1);

    // 10, 20, 40, 80, 120, 120...
    return Math.min(10 * (2 ** (attempt - 1)), 120);
}

export function startShipmentWebhookWorker({
    concurrency = Number(
        process.env.SHIPMENT_WEBHOOK_CONCURRENCY ?? 3
    ),
    visibilityTimeout = 120,
} = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
        throw new Error('Worker concurrency must be a positive integer');
    }

    if (
        !Number.isInteger(visibilityTimeout) ||
        visibilityTimeout < 1 ||
        visibilityTimeout > 43200
    ) {
        throw new Error('Invalid SQS visibility timeout');
    }

    const controller = new AbortController();
    const { signal } = controller;

    async function processMessage(message, workerNumber) {
        const receiveCount = Number(
            message.Attributes?.ApproximateReceiveCount ?? 1
        );

        try {
            if (!message.Body || !message.ReceiptHandle) {
                throw new PermanentError('Invalid SQS message structure');
            }

            let payload;
            try {
                payload = JSON.parse(message.Body);
            } catch (error) {
                throw new PermanentError('SQS message body is not valid JSON', { cause: error });
            }

            const result = await processShipmentWebhook(payload);

            // Acknowledge only after processing succeeds.
            await acknowledgeShipmentWebhook(message.ReceiptHandle);

            logger.info('Shipment webhook acknowledged', {
                worker: workerNumber,
                messageId: message.MessageId,
                eventId: result.eventId,
                shipmentId: result.shipmentId,
                duplicate: result.duplicate,
                receiveCount,
            });
        } catch (error) {
            logger.error('Shipment webhook processing failed', {
                worker: workerNumber,
                messageId: message.MessageId,
                receiveCount,
                error: error.message,
            });

            // A permanent failure (bad message, unknown shipment) will never
            // succeed: delete it now instead of retrying it until the DLQ.
            if (error instanceof PermanentError && message.ReceiptHandle) {
                try {
                    await acknowledgeShipmentWebhook(message.ReceiptHandle);

                    logger.warn('Shipment webhook dropped (permanent failure)', {
                        worker: workerNumber,
                        messageId: message.MessageId,
                        receiveCount,
                        error: error.message,
                    });
                } catch (deleteError) {
                    logger.error('Failed to delete shipment webhook', {
                        worker: workerNumber,
                        messageId: message.MessageId,
                        error: deleteError.message,
                    });
                }
                return;
            }

            // Temporary failure: let SQS retry later and apply its configured
            // DLQ redrive policy after maxReceiveCount.
            if (message.ReceiptHandle) {
                try {
                    const retryDelay = getRetryDelay(receiveCount);

                    await changeShipmentWebhookVisibility(
                        message.ReceiptHandle,
                        retryDelay
                    );

                    logger.info('Shipment webhook retry scheduled', {
                        worker: workerNumber,
                        messageId: message.MessageId,
                        receiveCount,
                        retryDelaySeconds: retryDelay,
                    });
                } catch (visibilityError) {
                    logger.error(
                        'Failed to change shipment webhook visibility',
                        {
                            worker: workerNumber,
                            messageId: message.MessageId,
                            error: visibilityError.message,
                        }
                    );
                }
            }
        }
    }

    async function workerLoop(workerNumber) {
        while (!signal.aborted) {
            try {
                const messages = await receiveShipmentWebhooks({
                    maxMessages: 1,
                    waitTimeSeconds: 20,
                    visibilityTimeout,
                    abortSignal: signal,
                });

                for (const message of messages) {
                    if (signal.aborted) break;

                    await processMessage(message, workerNumber);
                }
            } catch (error) {
                if (signal.aborted) break;

                logger.error('Shipment webhook polling failed', {
                    worker: workerNumber,
                    error: error.message,
                });

                try {
                    await sleep(1000, undefined, { signal });
                } catch {
                    // Worker is shutting down.
                }
            }
        }

        logger.info('Shipment webhook worker stopped', {
            worker: workerNumber,
        });
    }

    const workers = Array.from(
        { length: concurrency },
        (_, index) => workerLoop(index + 1)
    );

    logger.info('Shipment webhook workers started', {
        concurrency,
        visibilityTimeout,
    });

    return {
        async stop() {
            if (signal.aborted) return;

            controller.abort();

            await Promise.all(workers);

            logger.info('All shipment webhook workers stopped');
        },
    };
}
