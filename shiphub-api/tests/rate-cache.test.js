import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const { createRateCache, rateKey } = await import('../src/modules/carriers/rates/rate-cache.service.js');
const { shopRates } = await import('../src/modules/carriers/rates/carrier-rate.service.js');

const lane = { fromPincode: '560001', toPincode: '682001', weightKg: 1.25 };

const rate = (overrides = {}) => ({
    carrier: 'MOCK_EXPRESS',
    carrierName: 'Mock Express',
    service: 'STANDARD',
    serviceName: 'Standard',
    pricePaise: 9900,
    minDays: 3,
    maxDays: 5,
    ...overrides,
});

// Just enough of ioredis for the cache: GET, and SET with EX.
function fakeRedis() {
    const store = new Map();
    const ttls = new Map();
    return {
        store,
        ttls,
        async get(key) { return store.get(key) ?? null; },
        async set(key, value, mode, seconds) {
            store.set(key, value);
            if (mode === 'EX') ttls.set(key, seconds);
            return 'OK';
        },
    };
}

function brokenRedis() {
    const fail = async () => { throw new Error('Connection is closed.'); };
    return { get: fail, set: fail };
}

describe('rate cache key', () => {
    test('is built from carrier, lane and weight in grams', () => {
        assert.equal(rateKey('MOCK_EXPRESS', lane), 'rates:v1:MOCK_EXPRESS:560001:682001:1250');
    });

    test('weights that round to the same gram share a key, as carriers see them the same', () => {
        assert.equal(
            rateKey('SWIFT_POST', { ...lane, weightKg: 1.2501 }),
            rateKey('SWIFT_POST', { ...lane, weightKg: 1.25 })
        );
    });

    test('each carrier gets its own key', () => {
        assert.notEqual(rateKey('MOCK_EXPRESS', lane), rateKey('SWIFT_POST', lane));
    });
});

describe('rate cache', () => {
    test('a repeated read is a hit, and the TTL is set', async () => {
        const client = fakeRedis();
        const cache = createRateCache({ getClient: () => client, ttlSeconds: 300 });

        assert.equal(await cache.get('MOCK_EXPRESS', lane), null);
        await cache.set('MOCK_EXPRESS', lane, [rate()]);

        assert.deepEqual(await cache.get('MOCK_EXPRESS', lane), [rate()]);
        assert.equal(client.ttls.get(rateKey('MOCK_EXPRESS', lane)), 300);
        assert.deepEqual({ hits: cache.stats.hits, misses: cache.stats.misses }, { hits: 1, misses: 1 });
    });

    test('an empty answer is not stored', async () => {
        const client = fakeRedis();
        const cache = createRateCache({ getClient: () => client, ttlSeconds: 300 });

        await cache.set('MOCK_EXPRESS', lane, []);
        assert.equal(client.store.size, 0);
    });

    test('a corrupt entry counts as a miss', async () => {
        const client = fakeRedis();
        client.store.set(rateKey('MOCK_EXPRESS', lane), '{"not":"an array"}');
        const cache = createRateCache({ getClient: () => client, ttlSeconds: 300 });

        assert.equal(await cache.get('MOCK_EXPRESS', lane), null);
        assert.equal(cache.stats.errors, 1);
    });

    test('when Redis is down, reads miss and writes do nothing, without throwing', async () => {
        const cache = createRateCache({ getClient: brokenRedis, ttlSeconds: 300 });

        assert.equal(await cache.get('MOCK_EXPRESS', lane), null);
        await cache.set('MOCK_EXPRESS', lane, [rate()]);
        assert.equal(cache.stats.errors, 2);
    });

    test('no client means every read is a miss and nothing throws', async () => {
        const cache = createRateCache({ getClient: () => null, ttlSeconds: 300 });

        assert.equal(await cache.get('MOCK_EXPRESS', lane), null);
        await cache.set('MOCK_EXPRESS', lane, [rate()]);
    });
});

describe('shopRates with the rate cache', () => {
    const carrierRecords = [
        { carrierCode: 'MOCK_EXPRESS', name: 'Mock Express' },
        { carrierCode: 'SWIFT_POST', name: 'Swift Post' },
    ];

    test('cached carriers are answered without a carrier call, and the result looks the same', async () => {
        const client = fakeRedis();
        const rateCache = createRateCache({ getClient: () => client, ttlSeconds: 300 });

        await rateCache.set('MOCK_EXPRESS', lane, [rate()]);
        await rateCache.set('SWIFT_POST', lane, [
            rate({ carrier: 'SWIFT_POST', carrierName: 'Swift Post', pricePaise: 7900, maxDays: 7 }),
        ]);

        // Both carriers are cached, so no network call is made (none is
        // reachable in tests: a call would come back FAILED).
        const result = await shopRates({
            itemId: 'item-1',
            sellerId: 'seller-1',
            ...lane,
            carrierRecords,
            rateCache,
        });

        assert.equal(result.successfulCarriers, 2);
        assert.equal(result.failedCarriers, 0);
        assert.equal(result.totalQuotes, 2);
        assert.ok(result.results.every((r) => r.cached === true));

        const cheapest = result.rates.find((r) => r.cheapest);
        assert.equal(cheapest.carrier, 'SWIFT_POST');
        assert.equal(result.rates.find((r) => r.fastest).carrier, 'MOCK_EXPRESS');
        assert.equal(cheapest.currency, 'INR');
    });

    test('a carrier failure is not cached', async () => {
        const client = fakeRedis();
        const rateCache = createRateCache({ getClient: () => client, ttlSeconds: 300 });

        // Nothing cached and no carrier reachable: both calls fail.
        const result = await shopRates({
            itemId: 'item-1',
            sellerId: 'seller-1',
            ...lane,
            carrierRecords,
            rateCache,
        });

        assert.equal(result.successfulCarriers, 0);
        assert.equal(client.store.size, 0);
    });
});
