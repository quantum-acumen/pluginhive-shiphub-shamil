import { getRedis } from '../../../core/clients/redis.js';
import { config } from '../../../core/config/config.js';
import { logger } from '../../../core/observability/logger.js';
import { recordCacheInvalidation, recordCacheLookup } from '../../../core/observability/metrics.js';
import { runInCacheSpan } from '../../../core/observability/tracing.js';

const KEY_VERSION = 'v1';
const DATE_FIELDS = ['bookedAt', 'lastTrackedAt', 'createdAt', 'updatedAt'];

// Key: one entry per shipment. Who may read it is checked on every read.
export const trackingKey = (shipmentId) => `tracking:${KEY_VERSION}:${shipmentId}`;

/**
 * Cache for the tracking view of one shipment (status + events).
 * Every method is safe to call when Redis is off or down: reads return
 * null (a miss) and writes do nothing, so callers fall back to the database.
 */
export function createTrackingCache({
    getClient = getRedis,
    ttlSeconds = config.trackingCacheTtlSeconds,
} = {}) {
    const stats = { hits: 0, misses: 0, errors: 0 };

    async function get(shipmentId) {
        const client = getClient();
        if (!client) return null;

        return runInCacheSpan('tracking', { 'cache.key': trackingKey(shipmentId) }, async (span) => {
            try {
                const raw = await client.get(trackingKey(shipmentId));

                if (!raw) {
                    stats.misses += 1;
                    recordCacheLookup('tracking', 'miss');
                    logger.debug('Tracking cache miss', { event: 'cache.miss', shipmentId });
                    return null;
                }

                const shipment = JSON.parse(raw);

                // JSON turns dates into strings; give them back as Dates so the
                // cached and uncached answers look identical.
                for (const field of DATE_FIELDS) {
                    if (shipment[field]) shipment[field] = new Date(shipment[field]);
                }

                stats.hits += 1;
                recordCacheLookup('tracking', 'hit');
                logger.debug('Tracking cache hit', { event: 'cache.hit', shipmentId });
                return shipment;
            } catch (error) {
                stats.errors += 1;
                stats.misses += 1;
                recordCacheLookup('tracking', 'error');
                span.setAttribute('cache.error', true);
                logger.debug('Tracking cache read failed', {
                    event: 'cache.error',
                    shipmentId,
                    error: error.message,
                });
                return null;
            }
        });
    }

    async function set(shipmentId, shipment) {
        const client = getClient();
        if (!client || !shipment) return;

        try {
            // A signed label link expires sooner than a long TTL could allow,
            // and the tracking view does not use it, so it is never cached.
            const { labelUrl: _labelUrl, ...cacheable } = shipment;

            await client.set(
                trackingKey(shipmentId),
                JSON.stringify(cacheable),
                'EX',
                ttlSeconds
            );
        } catch (error) {
            stats.errors += 1;
            logger.debug('Tracking cache write failed', {
                event: 'cache.error',
                shipmentId,
                error: error.message,
            });
        }
    }

    async function invalidate(shipmentId) {
        const client = getClient();
        if (!client || !shipmentId) return;

        try {
            const removed = await client.del(trackingKey(shipmentId));
            recordCacheInvalidation('tracking', 'shipment_updated', removed);
            logger.debug('Tracking cache invalidated', { event: 'cache.invalidate', shipmentId });
        } catch (error) {
            // The TTL is the safety net: the stale entry expires on its own.
            stats.errors += 1;
            logger.warn('Tracking cache invalidation failed', {
                event: 'cache.error',
                shipmentId,
                error: error.message,
            });
        }
    }

    return { get, set, invalidate, stats, ttlSeconds };
}

export const trackingCache = createTrackingCache();

export const invalidateShipmentTracking = (shipmentId) => trackingCache.invalidate(shipmentId);
