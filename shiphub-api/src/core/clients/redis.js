import Redis from 'ioredis';
import { config } from '../config/config.js';
import { logger } from '../observability/logger.js';

let client = null;
let isDown = false;

/**
 * Shared Redis client, or null when REDIS_URL is not set.
 * It fails fast (no offline queue, short timeouts) so a Redis outage
 * never slows down or breaks a request.
 */
export function getRedis() {
    if (!config.redisUrl) return null;
    if (client) return client;

    client = new Redis(config.redisUrl, {
        maxRetriesPerRequest: 1,
        connectTimeout: 500,
        commandTimeout: 300,
        enableOfflineQueue: false,
        retryStrategy: (times) => Math.min(times * 200, 2000),
    });

    // Log only when the state changes, not on every retry.
    client.on('error', (error) => {
        if (!isDown) {
            isDown = true;
            logger.warn('Redis unavailable, falling back to the database', {
                event: 'redis.down',
                error: error.message,
            });
        }
    });

    client.on('ready', () => {
        if (isDown) logger.info('Redis is back', { event: 'redis.up' });
        isDown = false;
    });

    return client;
}

export async function closeRedis() {
    if (client) {
        client.disconnect();
        client = null;
    }
}
