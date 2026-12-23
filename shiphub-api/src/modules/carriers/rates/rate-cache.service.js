import { getRedis } from '../../../core/clients/redis.js';
import { config } from '../../../core/config/config.js';
import { logger } from '../../../core/observability/logger.js';
import { recordCacheInvalidation, recordCacheLookup } from '../../../core/observability/metrics.js';
import { runInCacheSpan } from '../../../core/observability/tracing.js';

const KEY_VERSION = 'v1';

const normalizePincode = (pincode) => String(pincode ?? '').trim();

// Carriers are sent the weight in whole grams, so two weights that round to
// the same gram get the same price and share one entry.
const toGrams = (weightKg) => Math.round(Number(weightKg) * 1000);

/**
 * Key: one entry per carrier and lane and weight. These are the only inputs
 * the carrier adapters send, so they are the only inputs that change the rates.
 * The seller is not part of the key: rates come from the platform's own carrier
 * accounts, and the cached value has no seller data in it.
 */
export const rateKey = (carrierCode, { fromPincode, toPincode, weightKg }) =>
    `rates:${KEY_VERSION}:${carrierCode}:${normalizePincode(fromPincode)}:${normalizePincode(toPincode)}:${toGrams(weightKg)}`;

// Carrier codes are plain upper-case words; anything else is refused so a
// caller can never pass a glob that matches other carriers' keys.
const CARRIER_CODE = /^[A-Z][A-Z0-9_]{0,49}$/;

/** SCAN pattern for every cached lane of one carrier. */
export const carrierRatePattern = (carrierCode) => {
    if (!CARRIER_CODE.test(String(carrierCode ?? ''))) {
        throw new Error(`Invalid carrier code: ${carrierCode}`);
    }
    return `rates:${KEY_VERSION}:${carrierCode}:*`;
};

/**
 * Cache for one carrier's normalized rates (what adapter.getRates returns).
 * Only successful, non-empty answers are stored, so a carrier failure is
 * never replayed from the cache. Every method is safe to call when Redis is
 * off or down: reads return null (a miss) and writes do nothing.
 */
export function createRateCache({
    getClient = getRedis,
    ttlSeconds = config.rateCacheTtlSeconds,
} = {}) {
    const stats = { hits: 0, misses: 0, errors: 0 };

    async function get(carrierCode, shipment) {
        const client = getClient();
        if (!client) return null;

        const key = rateKey(carrierCode, shipment);

        return runInCacheSpan('rates', { 'cache.key': key, 'shiphub.carrier': carrierCode }, async (span) => {
            try {
                const raw = await client.get(key);

                if (!raw) {
                    stats.misses += 1;
                    recordCacheLookup('rates', 'miss');
                    logger.debug('Rate cache miss', { event: 'cache.miss', cache: 'rates', key });
                    return null;
                }

                const rates = JSON.parse(raw);
                if (!Array.isArray(rates)) throw new Error('Cached rates are not an array');

                stats.hits += 1;
                recordCacheLookup('rates', 'hit');
                logger.debug('Rate cache hit', { event: 'cache.hit', cache: 'rates', key });
                return rates;
            } catch (error) {
                stats.errors += 1;
                stats.misses += 1;
                recordCacheLookup('rates', 'error');
                span.setAttribute('cache.error', true);
                logger.debug('Rate cache read failed', {
                    event: 'cache.error',
                    cache: 'rates',
                    key,
                    error: error.message,
                });
                return null;
            }
        });
    }

    async function set(carrierCode, shipment, rates) {
        const client = getClient();
        if (!client || !Array.isArray(rates) || rates.length === 0) return;

        const key = rateKey(carrierCode, shipment);

        try {
            await client.set(key, JSON.stringify(rates), 'EX', ttlSeconds);
        } catch (error) {
            stats.errors += 1;
            logger.debug('Rate cache write failed', {
                event: 'cache.error',
                cache: 'rates',
                key,
                error: error.message,
            });
        }
    }

    /**
     * Removes every cached lane of one carrier (rates:v1:<carrier>:*).
     * Called when the carrier's rates change or the carrier is disabled or
     * re-enabled. Uses SCAN, never KEYS, so Redis is not blocked, and UNLINK
     * so large values are freed in the background.
     * Returns the number of keys removed. Throws if Redis fails, so the
     * caller can report that the old rates may still be served until the TTL.
     */
    async function invalidateCarrier(carrierCode, { reason = 'carrier_rates_changed' } = {}) {
        const pattern = carrierRatePattern(carrierCode);
        const client = getClient();
        if (!client) return 0;

        let cursor = '0';
        let removed = 0;
        do {
            const [next, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
            cursor = next;
            if (keys.length) removed += await client.unlink(...keys);
        } while (cursor !== '0');

        recordCacheInvalidation('rates', reason, removed);
        logger.info('Rate cache invalidated for carrier', {
            event: 'cache.invalidate',
            cache: 'rates',
            carrier: carrierCode,
            reason,
            keys: removed,
        });
        return removed;
    }

    return { get, set, invalidateCarrier, stats, ttlSeconds };
}

export const rateCache = createRateCache();
