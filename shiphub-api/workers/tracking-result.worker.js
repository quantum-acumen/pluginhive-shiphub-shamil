
import { setTimeout as sleep } from 'node:timers/promises';

import {
    receiveTrackingResults,
    acknowledgeTrackingResult,
    changeTrackingResultVisibility,
} from '../queues/tracking-result.queue.js'

import { processShipmentWebhook } from '../services/shipment-webhook-processor.service.js';
import { logger } from '../lib/logger.js';
import { runWithCorrelation } from '../lib/correlation-context.js';

function getRetryDelay(receiveCount) {
    const attempt = Math.max(1, Number(receiveCount) || 1);

    // 10, 20, 40, 80, 120, 120...
    return Math.min(10 * (2 ** (attempt - 1)), 120);
}

export function startTrackingResultWorker({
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

        let correlationId = null;

        try {
            if (!message.Body || !message.ReceiptHandle) {
                throw new Error('Invalid SQS message structure');
            }

            const payload = JSON.parse(message.Body);
            correlationId = payload.correlationId ?? null;

            const result = await runWithCorrelation(
                payload.correlationId,
                () => processShipmentWebhook(payload)
            );

            // Acknowledge only after processing succeeds.
            await acknowledgeTrackingResult(message.ReceiptHandle);

            logger.info('Shipment webhook acknowledged', {
                worker: workerNumber,
                messageId: message.MessageId,
                correlationId,
                eventId: result.eventId,
                shipmentId: result.shipmentId,
                duplicate: result.duplicate,
                receiveCount,
            });
        } catch (error) {
            logger.error('Shipment webhook processing failed', {
                worker: workerNumber,
                messageId: message.MessageId,
                correlationId,
                receiveCount,
                error: error.message,
            });

            // Do not delete failed messages.
            // Let SQS retry and apply its configured DLQ redrive policy.
            if (message.ReceiptHandle) {
                try {
                    const retryDelay = getRetryDelay(receiveCount);

                    await changeTrackingResultVisibility(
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
                const messages = await receiveTrackingResults({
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
