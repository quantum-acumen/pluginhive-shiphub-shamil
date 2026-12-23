import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import Redis from 'ioredis';
import './helpers/test-env.js';

const { createTrackingCache, trackingKey } = await import('../src/modules/shipments/tracking/tracking-cache.service.js');

const PORT = 6391;
const hasRedisServer = ['/usr/bin/redis-server', '/usr/local/bin/redis-server'].some(existsSync);
const skip = hasRedisServer ? false : 'redis-server is not installed';

const shipment = (overrides = {}) => ({
    id: '3f2b7c1e-8a44-4d8e-9a55-1c2d3e4f5a6b',
    sellerId: 'seller-1',
    status: 'IN_TRANSIT',
    carrierStatus: 'IN_TRANSIT',
    labelUrl: 'https://signed.example/label?sig=abc',
    trackingEvents: [{ eventId: 'e1', status: 'IN_TRANSIT' }],
    lastTrackedAt: new Date('2026-12-13T08:00:00.000Z'),
    ...overrides,
});

describe('tracking cache with a real Redis', { skip }, () => {
    let server;
    let client;

    const startRedis = () => new Promise((resolve, reject) => {
        server = spawn('redis-server', ['--port', String(PORT), '--save', '', '--appendonly', 'no'], {
            stdio: 'ignore',
        });
        server.on('error', reject);
        setTimeout(resolve, 400);
    });

    const makeClient = () => new Redis({
        port: PORT,
        lazyConnect: false,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        commandTimeout: 300,
        retryStrategy: () => null,
    });

    before(async () => {
        await startRedis();
        client = makeClient();
        await new Promise((resolve) => client.once('ready', resolve));
    });

    after(() => {
        client?.disconnect();
        server?.kill();
    });

    test('a repeated read is a hit, and dates and the label link survive correctly', async () => {
        const cache = createTrackingCache({ getClient: () => client, ttlSeconds: 30 });
        const row = shipment();

        assert.equal(await cache.get(row.id), null);
        await cache.set(row.id, row);

        const hit = await cache.get(row.id);
        assert.equal(hit.status, 'IN_TRANSIT');
        assert.ok(hit.lastTrackedAt instanceof Date);
        assert.equal(hit.lastTrackedAt.toISOString(), '2026-12-13T08:00:00.000Z');
        assert.equal(hit.labelUrl, undefined, 'signed label links are never cached');
        assert.deepEqual({ hits: cache.stats.hits, misses: cache.stats.misses }, { hits: 1, misses: 1 });
    });

    test('an update invalidates the entry', async () => {
        const cache = createTrackingCache({ getClient: () => client, ttlSeconds: 30 });
        const row = shipment({ id: 'aaaaaaaa-8a44-4d8e-9a55-1c2d3e4f5a6b' });

        await cache.set(row.id, row);
        assert.ok(await cache.get(row.id));

        await cache.invalidate(row.id);
        assert.equal(await cache.get(row.id), null);
    });

    test('entries expire after the TTL', async () => {
        const cache = createTrackingCache({ getClient: () => client, ttlSeconds: 30 });
        const row = shipment({ id: 'bbbbbbbb-8a44-4d8e-9a55-1c2d3e4f5a6b' });

        await cache.set(row.id, row);
        const ttl = await client.ttl(trackingKey(row.id));

        assert.ok(ttl > 0 && ttl <= 30, `ttl was ${ttl}`);
    });

    test('when Redis is stopped, reads miss and writes do nothing, without throwing', async () => {
        const dead = new Redis({
            port: 6399,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
            commandTimeout: 300,
            retryStrategy: () => null,
            lazyConnect: true,
        });
        dead.on('error', () => {});

        const cache = createTrackingCache({ getClient: () => dead, ttlSeconds: 30 });

        assert.equal(await cache.get('x'), null);
        await cache.set('x', shipment());
        await cache.invalidate('x');
        assert.ok(cache.stats.errors >= 1);

        dead.disconnect();
    });
});

describe('tracking cache switched off', () => {
    test('no client means every read is a miss and nothing throws', async () => {
        const cache = createTrackingCache({ getClient: () => null, ttlSeconds: 30 });

        assert.equal(await cache.get('x'), null);
        await cache.set('x', shipment());
        await cache.invalidate('x');
    });
});
