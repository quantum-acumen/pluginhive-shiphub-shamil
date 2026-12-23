
import { setTimeout as sleep } from 'node:timers/promises';

import {
    receiveTrackingResults,
    acknowledgeTrackingResult,
    changeTrackingResultVisibility,
    TRACKING_RESULT_QUEUE_URL,
} from './tracking-result.queue.js'

import { processShipmentWebhook } from './shipment-webhook-processor.service.js';
import { logger } from '../../../core/observability/logger.js';
import { PermanentError } from '../../../core/errors/permanent-error.js';
import { runWithCorrelation } from '../../../core/observability/correlation-context.js';
import { performance } from 'node:perf_hooks';
import { recordWebhookProcessing } from '../../../core/observability/metrics.js';
import { markActiveSpanFailed, runInMessageSpan } from '../../../core/observability/tracing.js';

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
        const startedAt = performance.now();

        // Read the correlation ID first so every line for this message,
        // failures included, carries the ID from the original webhook request.
        let payload = null;
        try {
            payload = message.Body ? JSON.parse(message.Body) : null;
        } catch {
            payload = null;
        }

        // Continue the trace the API started when it sent the message
        // (traceparent travels in the SQS message attributes).
        const spanAttributes = {
            'shiphub.correlation_id': payload?.correlationId,
            'shiphub.shipment_id': payload?.event?.shipmentId,
            'shiphub.event_id': payload?.event?.eventId,
            'shiphub.carrier_code': payload?.carrierCode,
        };

        return runInMessageSpan(message, { queueUrl: TRACKING_RESULT_QUEUE_URL, attributes: spanAttributes }, () => runWithCorrelation(payload?.correlationId, async () => {
            const base = {
                worker: workerNumber,
                messageId: message.MessageId,
                receiveCount,
            };

            try {
                if (!payload || !message.ReceiptHandle) {
                    throw new PermanentError('Invalid SQS message structure');
                }

                const result = await processShipmentWebhook(payload);

                // Acknowledge only after processing succeeds.
                await acknowledgeTrackingResult(message.ReceiptHandle);

                recordWebhookProcessing(
                    payload.carrierCode,
                    result.duplicate ? 'duplicate' : 'success',
                    (performance.now() - startedAt) / 1000
                );

                logger.info('Shipment webhook acknowledged', {
                    event: 'shipment.webhook.acknowledged',
                    outcome: result.duplicate ? 'duplicate' : 'success',
                    ...base,
                    eventId: result.eventId,
                    shipmentId: result.shipmentId,
                    duplicate: result.duplicate,
                    durationMs: Math.round(performance.now() - startedAt),
                });
            } catch (error) {
                markActiveSpanFailed(error);

                recordWebhookProcessing(
                    payload?.carrierCode,
                    'failure',
                    (performance.now() - startedAt) / 1000
                );

                logger.error('Shipment webhook processing failed', {
                    event: 'shipment.webhook.failed',
                    outcome: 'failure',
                    ...base,
                    eventId: payload?.event?.eventId,
                    shipmentId: payload?.event?.shipmentId,
                    durationMs: Math.round(performance.now() - startedAt),
                    error,
                });

                // Permanent failures will never succeed: delete them.
                if (error instanceof PermanentError && message.ReceiptHandle) {
                    try {
                        await acknowledgeTrackingResult(message.ReceiptHandle);
                        logger.warn('Shipment webhook dropped (permanent failure)', {
                            event: 'queue.message.dropped',
                            outcome: 'dropped',
                            ...base,
                        });
                    } catch (deleteError) {
                        logger.error('Failed to delete shipment webhook', {
                            event: 'queue.delete.failed',
                            outcome: 'failure',
                            ...base,
                            error: deleteError,
                        });
                    }
                    return;
                }

                // Temporary failure: let SQS retry later and apply its
                // configured DLQ redrive policy after maxReceiveCount.
                if (message.ReceiptHandle) {
                    try {
                        const retryDelay = getRetryDelay(receiveCount);

                        await changeTrackingResultVisibility(
                            message.ReceiptHandle,
                            retryDelay
                        );

                        logger.warn('Shipment webhook retry scheduled', {
                            event: 'queue.retry.scheduled',
                            outcome: 'retry',
                            ...base,
                            retryDelaySeconds: retryDelay,
                        });
                    } catch (visibilityError) {
                        logger.error('Failed to change shipment webhook visibility', {
                            event: 'queue.visibility.failed',
                            outcome: 'failure',
                            ...base,
                            error: visibilityError,
                        });
                    }
                }
            }
        }));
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
                    event: 'queue.poll.failed',
                    outcome: 'failure',
                    worker: workerNumber,
                    error,
                });

                try {
                    await sleep(1000, undefined, { signal });
                } catch {
                    // Worker is shutting down.
                }
            }
        }

        logger.info('Shipment webhook worker stopped', {
            event: 'worker.stopped',
            worker: workerNumber,
        });
    }

    const workers = Array.from(
        { length: concurrency },
        (_, index) => workerLoop(index + 1)
    );

    logger.info('Shipment webhook workers started', {
        event: 'worker.started',
        concurrency,
        visibilityTimeout,
    });

    return {
        async stop() {
            if (signal.aborted) return;

            controller.abort();

            await Promise.all(workers);

            logger.info('All shipment webhook workers stopped', { event: 'worker.stopped' });
        },
    };
}
