import { setTimeout as sleep } from 'node:timers/promises';
import { project } from './orderStatusViewProjector.js';
import { logger } from '../../../core/observability/logger.js';
import { recordProjection } from '../../../core/observability/metrics.js';
import { markActiveSpanFailed, runInSpan } from '../../../core/observability/tracing.js';
import { indexOrderEvent } from '../search/order-search.service.js';

// Collection, metric label and span name. One document per order, items embedded.
const PROJECTION = 'order_status_view';

/**
 * Applies one event to the order status read model inside a
 * "projection order_status_view" span. Never throws: the write side has
 * already committed, so a failed projection is logged and counted; the
 * backfill script can repair it. lag = now - writtenAt.
 * Then applies the same event to the OpenSearch orders index.
 */
export async function projectOrderStatus(event, writtenAt = event.occurredAt) {
    const delayMs = Number(process.env.PROJECTION_DELAY_MS ?? 0);

    try {
        await runInSpan(`projection ${PROJECTION}`, {
            'shiphub.projection': PROJECTION,
            'shiphub.event_type': event.type,
            'shiphub.order_id': event.orderId,
            'shiphub.item_id': event.itemId,
            'shiphub.projection.delay_ms': delayMs,
        }, async (span) => {
            if (delayMs > 0) await sleep(delayMs);   // Day 38 debug exercise

            const result = await project(event);
            const lagSeconds = (Date.now() - new Date(writtenAt).getTime()) / 1000;
            const outcome = result.ignored ? 'ignored' : result.applied > 0 ? 'applied' : 'stale_skipped';

            span.setAttribute('shiphub.projection.applied', result.applied);
            span.setAttribute('shiphub.projection.skipped', result.skipped);
            span.setAttribute('shiphub.projection.lag_seconds', lagSeconds);
            recordProjection(PROJECTION, event.type, outcome, lagSeconds);

            logger.info('Order status projected', {
                event: 'projection.event.applied', outcome, projection: PROJECTION,
                eventType: event.type, orderId: event.orderId, itemId: event.itemId,
                applied: result.applied, skipped: result.skipped,
                lagSeconds: Number(lagSeconds.toFixed(3)),
            });
        });
    } catch (error) {
        markActiveSpanFailed(error);
        recordProjection(PROJECTION, event?.type, 'failure');
        logger.error('Order status projection failed', {
            event: 'projection.event.failed', outcome: 'failure',
            projection: PROJECTION, orderId: event?.orderId, itemId: event?.itemId, error,
        });
    }

    // Same event, second consumer: the OpenSearch orders index. Independent of
    // the read model above, and never throws.
    await indexOrderEvent(event, writtenAt);
}