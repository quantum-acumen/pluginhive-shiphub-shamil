import { setTimeout as sleep } from 'node:timers/promises';
import {
    receiveTrackingEvents,
    acknowledgeTrackingEvent,
    retryTrackingEvent,
    TRACKING_QUEUE_URL,
} from '../queues/tracking-event.queue.js';
import { processTrackingEvent } from '../modules/tracking/tracking-event.processor.js';
import { logger } from '../lib/logger.js';
import { PermanentError } from '../lib/permanent-error.js';
import { env } from '../config/env.js';
import { runWithCorrelation } from '../lib/correlation-context.js';
import { performance } from 'node:perf_hooks';
import { recordWebhookProcessing } from '../lib/metrics.js';
import { markActiveSpanFailed, runInMessageSpan } from '../lib/tracing.js';

function retryDelay(receiveCount) {
    const attempt = Math.max(1, Number(receiveCount) || 1);
    return Math.min(10 * (2 ** (attempt - 1)), 120);
}

export function startTrackingEventConsumer({
    concurrency = env.workerConcurrency,
} = {}) {
    const controller = new AbortController();
    const { signal } = controller;

    async function handleMessage(message, workerNumber) {
        const receiveCount = Number(message.Attributes?.ApproximateReceiveCount ?? 1);
        const startedAt = performance.now();

        // Read the correlation ID first so every line for this message,
        // failures included, carries the ID the order service logged.
        let event = null;
        try {
            event = message.Body ? JSON.parse(message.Body) : null;
        } catch {
            event = null;
        }

        // Continue the trace the order service started when it sent the
        // message (traceparent travels in the SQS message attributes).
        const spanAttributes = {
            'shiphub.correlation_id': event?.correlationId,
            'shiphub.shipment_id': event?.event?.shipmentId,
            'shiphub.event_id': event?.event?.eventId,
            'shiphub.carrier_code': event?.carrierCode,
        };

        return runInMessageSpan(message, { queueUrl: TRACKING_QUEUE_URL, attributes: spanAttributes }, () => runWithCorrelation(event?.correlationId, async () => {
            const base = {
                worker: workerNumber,
                messageId: message.MessageId,
                receiveCount,
            };

            try {
                if (!event || !message.ReceiptHandle) {
                    throw new PermanentError('Invalid SQS message');
                }

                const result = await processTrackingEvent(event);

                await acknowledgeTrackingEvent(message.ReceiptHandle);

                recordWebhookProcessing(
                    event.carrierCode,
                    result.duplicate ? 'duplicate' : 'success',
                    (performance.now() - startedAt) / 1000
                );

                logger.info('Tracking event processed', {
                    event: 'tracking.event.processed',
                    outcome: result.duplicate ? 'duplicate' : 'success',
                    ...base,
                    eventId: result.eventId,
                    shipmentId: result.shipmentId,
                    duplicate: result.duplicate,
                    durationMs: Math.round(performance.now() - startedAt),
                });
            } catch (error) {
                const retryDelaySeconds = retryDelay(receiveCount);

                markActiveSpanFailed(error);

                recordWebhookProcessing(
                    event?.carrierCode,
                    'failure',
                    (performance.now() - startedAt) / 1000
                );

                logger.error('Tracking event processing failed', {
                    event: 'tracking.event.failed',
                    outcome: 'failure',
                    ...base,
                    eventId: event?.event?.eventId,
                    shipmentId: event?.event?.shipmentId,
                    retryDelaySeconds,
                    durationMs: Math.round(performance.now() - startedAt),
                    error,
                });

                if (error instanceof PermanentError && message.ReceiptHandle) {
                    // Will never succeed: delete instead of retrying.
                    try {
                        await acknowledgeTrackingEvent(message.ReceiptHandle);
                        logger.warn('Tracking event dropped (permanent failure)', {
                            event: 'queue.message.dropped',
                            outcome: 'dropped',
                            ...base,
                        });
                    } catch (deleteError) {
                        logger.error('Could not delete SQS message', {
                            event: 'queue.delete.failed',
                            outcome: 'failure',
                            ...base,
                            error: deleteError,
                        });
                    }
                    return;
                }

                try {
                    await retryTrackingEvent(message.ReceiptHandle, retryDelaySeconds);
                } catch (retryError) {
                    logger.error('Could not change SQS visibility', {
                        event: 'queue.visibility.failed',
                        outcome: 'failure',
                        ...base,
                        error: retryError,
                    });
                }
            }
        }));
    }

    async function loop(workerNumber) {
        while (!signal.aborted) {
            try {
                const messages = await receiveTrackingEvents({ abortSignal: signal });
                await Promise.all(messages.map((message) => handleMessage(message, workerNumber)));
            } catch (error) {
                if (signal.aborted) break;

                logger.error('Tracking SQS polling failed', {
                    event: 'queue.poll.failed',
                    outcome: 'failure',
                    worker: workerNumber,
                    error,
                });

                try {
                    await sleep(1000, undefined, { signal });
                } catch {
                    // Shutdown requested.
                }
            }
        }
    }

    const workers = Array.from({ length: concurrency }, (_, index) => loop(index + 1));

    logger.info('Tracking consumers started', { event: 'worker.started', concurrency });

    return {
        async stop() {
            controller.abort();
            await Promise.all(workers);
            logger.info('Tracking consumers stopped', { event: 'worker.stopped' });
        },
    };
}
