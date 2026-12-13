import { getRedis } from '../lib/redis.js';
import { config } from '../config/config.js';
import { logger } from '../lib/logger.js';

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

        try {
            const raw = await client.get(key);

            if (!raw) {
                stats.misses += 1;
                logger.debug('Rate cache miss', { event: 'cache.miss', cache: 'rates', key });
                return null;
            }

            const rates = JSON.parse(raw);
            if (!Array.isArray(rates)) throw new Error('Cached rates are not an array');

            stats.hits += 1;
            logger.debug('Rate cache hit', { event: 'cache.hit', cache: 'rates', key });
            return rates;
        } catch (error) {
            stats.errors += 1;
            stats.misses += 1;
            logger.debug('Rate cache read failed', {
                event: 'cache.error',
                cache: 'rates',
                key,
                error: error.message,
            });
            return null;
        }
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

    return { get, set, stats, ttlSeconds };
}

export const rateCache = createRateCache();
