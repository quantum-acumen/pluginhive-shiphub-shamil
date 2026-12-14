import { validateTrackingEventV1 } from '../../contracts/tracking-event.v1.js';
import { saveTrackingEvent } from './tracking.repository.js';
import { runWithCorrelation } from '../../lib/correlation-context.js';
import { logger } from '../../lib/logger.js';
import { PermanentError } from '../../lib/permanent-error.js';

/**
 * Validates and stores one tracking event. Idempotent: a repeated eventId
 * for the same shipment is a no-op, so SQS redelivery is safe. Runs under the event's correlation
 * ID so every log line here matches the order service's logs.
 */
export async function processTrackingEvent(rawEvent) {
    let event;
    try {
        event = validateTrackingEventV1(rawEvent);
    } catch (error) {
        // An invalid event will never succeed: don't retry it.
        throw new PermanentError(error.message, { cause: error });
    }

    return runWithCorrelation(event.correlationId, async () => {
        const saved = await saveTrackingEvent(event);

        logger.info('Tracking event stored', {
            event: 'tracking.event.stored',
            outcome: saved.duplicate ? 'duplicate' : 'success',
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
