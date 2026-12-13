import { validateTrackingEventV1 } from '../../contracts/tracking-event.v1.js';
import { saveTrackingEvent } from './tracking.repository.js';
import { runWithCorrelation } from '../../lib/correlation-context.js';
import { logger } from '../../lib/logger.js';

/**
 * Validates and stores one tracking event. Idempotent: a repeated eventId
 * is a no-op, so SQS redelivery is safe. Runs under the event's correlation
 * ID so every log line here matches the order service's logs.
 */
export async function processTrackingEvent(rawEvent) {
    const event = validateTrackingEventV1(rawEvent);

    return runWithCorrelation(event.correlationId, async () => {
        const saved = await saveTrackingEvent(event);

        logger.info('Tracking event stored', {
            eventId: event.eventId,
            shipmentId: saved.shipmentId,
            status: saved.status,
            duplicate: saved.duplicate,
        });

        return {
            ...saved,
            eventId: event.eventId,
            correlationId: event.correlationId,
        };
    });
}
