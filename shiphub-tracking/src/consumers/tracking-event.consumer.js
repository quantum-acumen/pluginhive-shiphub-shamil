import { setTimeout as sleep } from 'node:timers/promises';
import {
    receiveTrackingEvents,
    acknowledgeTrackingEvent,
    retryTrackingEvent,
} from '../queues/tracking-event.queue.js';
import { processTrackingEvent } from '../modules/tracking/tracking-event.processor.js';
import { logger } from '../lib/logger.js';
import { PermanentError } from '../lib/permanent-error.js';
import { env } from '../config/env.js';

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

        try {
            if (!message.Body || !message.ReceiptHandle) {
                throw new PermanentError('Invalid SQS message');
            }

            let event;
            try {
                event = JSON.parse(message.Body);
            } catch (error) {
                throw new PermanentError('SQS message body is not valid JSON', { cause: error });
            }
            const result = await processTrackingEvent(event);

            await acknowledgeTrackingEvent(message.ReceiptHandle);

            logger.info('Tracking event processed', {
                workerNumber,
                messageId: message.MessageId,
                eventId: result.eventId,
                correlationId: result.correlationId,
                shipmentId: result.shipmentId,
                duplicate: result.duplicate,
            });
        } catch (error) {
            logger.error('Tracking event processing failed', {
                workerNumber,
                messageId: message.MessageId,
                receiveCount,
                error: error.message,
            });

            if (error instanceof PermanentError && message.ReceiptHandle) {
                // Will never succeed: delete instead of retrying.
                try {
                    await acknowledgeTrackingEvent(message.ReceiptHandle);
                    logger.warn('Tracking event dropped (permanent failure)', {
                        workerNumber,
                        messageId: message.MessageId,
                        receiveCount,
                    });
                } catch (deleteError) {
                    logger.error('Could not delete SQS message', {
                        messageId: message.MessageId,
                        error: deleteError.message,
                    });
                }
                return;
            }

            try {
                await retryTrackingEvent(
                    message.ReceiptHandle,
                    retryDelay(receiveCount)
                );
            } catch (retryError) {
                logger.error('Could not change SQS visibility', {
                    messageId: message.MessageId,
                    error: retryError.message,
                });
            }
        }
    }

    async function loop(workerNumber) {
        while (!signal.aborted) {
            try {
                const messages = await receiveTrackingEvents({ abortSignal: signal });
                await Promise.all(messages.map((message) => handleMessage(message, workerNumber)));
            } catch (error) {
                if (signal.aborted) break;

                logger.error('Tracking SQS polling failed', { error: error.message });

                try {
                    await sleep(1000, undefined, { signal });
                } catch {
                    // Shutdown requested.
                }
            }
        }
    }

    const workers = Array.from({ length: concurrency }, (_, index) => loop(index + 1));

    logger.info('Tracking consumers started', { concurrency });

    return {
        async stop() {
            controller.abort();
            await Promise.all(workers);
            logger.info('Tracking consumers stopped');
        },
    };
}
