// Rate cache invalidation, Prometheus counters and trace marking
// (iteration-8 review, must-fix 2 and 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const { createRateCache, rateKey, carrierRatePattern } = await import('../src/modules/carriers/rates/rate-cache.service.js');
const { setCarrierEnabled, carrierRatesChanged } = await import('../src/modules/carriers/admin/carrier-admin.service.js');
const { registry } = await import('../src/core/observability/metrics.js');

const laneA = { fromPincode: '560001', toPincode: '682001', weightKg: 1 };
const laneB = { fromPincode: '110001', toPincode: '400001', weightKg: 2.5 };
const rates = [{ carrier: 'X', service: 'STANDARD', pricePaise: 100 }];

// GET/SET plus SCAN (glob on '*' only) and UNLINK, like ioredis.
function fakeRedis() {
    const store = new Map();
    return {
        store,
        async get(key) { return store.get(key) ?? null; },
        async set(key, value) { store.set(key, value); return 'OK'; },
        async scan(cursor, _match, pattern, _count, _n) {
            const prefix = pattern.replace(/\*$/, '');
            return ['0', [...store.keys()].filter((k) => k.startsWith(prefix))];
        },
        async unlink(...keys) { let n = 0; for (const k of keys) n += store.delete(k) ? 1 : 0; return n; },
    };
}

async function counter(name, labels) {
    const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === name);
    const value = metric?.values.find((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val));
    return value?.value ?? 0;
}

async function seeded() {
    const client = fakeRedis();
    const cache = createRateCache({ getClient: () => client, ttlSeconds: 300 });
    await cache.set('MOCK_EXPRESS', laneA, rates);
    await cache.set('MOCK_EXPRESS', laneB, rates);
    await cache.set('SWIFT_POST', laneA, rates);
    return { client, cache };
}

test('invalidateCarrier removes every lane of that carrier and nothing else', async () => {
    const { client, cache } = await seeded();

    const removed = await cache.invalidateCarrier('MOCK_EXPRESS');

    assert.equal(removed, 2);
    assert.equal(await cache.get('MOCK_EXPRESS', laneA), null);
    assert.equal(await cache.get('MOCK_EXPRESS', laneB), null);
    assert.deepEqual(await cache.get('SWIFT_POST', laneA), rates);
    assert.deepEqual([...client.store.keys()], [rateKey('SWIFT_POST', laneA)]);
});

test('carrier pattern refuses globs and odd input', () => {
    assert.equal(carrierRatePattern('MOCK_EXPRESS'), 'rates:v1:MOCK_EXPRESS:*');
    for (const bad of ['*', 'MOCK*', 'mock_express', '', 'A:B', null]) {
        assert.throws(() => carrierRatePattern(bad), /Invalid carrier code/);
    }
});

test('invalidateCarrier is a no-op when Redis is off', async () => {
    const cache = createRateCache({ getClient: () => null });
    assert.equal(await cache.invalidateCarrier('MOCK_EXPRESS'), 0);
});

test('disabling a carrier clears its cached rates', async () => {
    const { cache } = await seeded();
    const before = await counter('shiphub_cache_invalidated_keys_total', { cache: 'rates', reason: 'carrier_disabled' });

    const result = await setCarrierEnabled(
        { carrierCode: 'MOCK_EXPRESS', enabled: false },
        { rateCache: cache, update: async (code, enabled) => ({ code, name: 'Mock Express', is_enabled: enabled }) },
    );

    assert.deepEqual(result, { code: 'MOCK_EXPRESS', name: 'Mock Express', enabled: false, invalidatedRateKeys: 2 });
    assert.equal(await cache.get('MOCK_EXPRESS', laneA), null);
    assert.deepEqual(await cache.get('SWIFT_POST', laneA), rates);
    assert.equal(await counter('shiphub_cache_invalidated_keys_total', { cache: 'rates', reason: 'carrier_disabled' }), before + 2);
});

test('a rate change clears the carrier; a Redis failure does not fail the change', async () => {
    const { cache } = await seeded();
    assert.deepEqual(await carrierRatesChanged({ carrierCode: 'SWIFT_POST' }, { rateCache: cache }), { carrierCode: 'SWIFT_POST', invalidatedRateKeys: 1 });

    const broken = { invalidateCarrier: async () => { throw new Error('Connection is closed.'); } };
    assert.deepEqual(await carrierRatesChanged({ carrierCode: 'SWIFT_POST' }, { rateCache: broken }), { carrierCode: 'SWIFT_POST', invalidatedRateKeys: 0 });

    await assert.rejects(carrierRatesChanged({ carrierCode: 'NOPE' }, { rateCache: cache }), /Unknown carrier code/);
});

test('hits, misses and errors are Prometheus counters', async () => {
    const { cache } = await seeded();
    const read = (result) => counter('shiphub_cache_requests_total', { cache: 'rates', result });
    const [hits, misses, errors] = [await read('hit'), await read('miss'), await read('error')];

    await cache.get('MOCK_EXPRESS', laneA);                       // hit
    await cache.get('MOCK_EXPRESS', { ...laneA, toPincode: '1' }); // miss
    const broken = createRateCache({ getClient: () => ({ get: async () => { throw new Error('down'); } }) });
    await broken.get('MOCK_EXPRESS', laneA);                      // error

    assert.equal(await read('hit'), hits + 1);
    assert.equal(await read('miss'), misses + 1);
    assert.equal(await read('error'), errors + 1);
    assert.match(await registry.metrics(), /shiphub_cache_requests_total\{cache="rates",result="hit"/);
});
