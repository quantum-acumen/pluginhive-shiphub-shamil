import { describe, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

// What the service is given by its two backends, per test.
const calls = { search: [], db: [] };
let searchResult = null;   // object, or an Error to throw
let dbResult = { rows: [], total: 0 };

// The orders module's public API is the boundary: fake its two backends,
// keep every other export real.
const realOrders = await import('../src/modules/orders/index.js');
mock.module('../src/modules/orders/index.js', {
    namedExports: {
        ...realOrders,
        async findSellerItemMatches(params) {
            calls.search.push(params);
            if (searchResult instanceof Error) throw searchResult;
            return searchResult;
        },
        async findSellerItemsPage(params, options) {
            calls.db.push({ params, options });
            return dbResult;
        },
    },
});
const realOpenSearch = await import('../src/core/clients/opensearch.js');
mock.module('../src/core/clients/opensearch.js', { namedExports: { ...realOpenSearch, isSearchEnabled: () => true } });

const { getSellerItems, normalizeSellerItemFilters } = await import('../src/modules/sellers/seller.service.js');

const reset = () => {
    calls.search.length = 0;
    calls.db.length = 0;
    searchResult = null;
    dbResult = { rows: [], total: 0 };
};

describe('normalizeSellerItemFilters', () => {
    test('trims, upper-cases exact filters, empty means no filter', () => {
        assert.deepEqual(normalizeSellerItemFilters({
            status: ' in_transit ', carrier: 'swift_post', trackingNumber: 'sp7d', search: '  ', customer: ' Ana ',
        }), {
            status: 'IN_TRANSIT', carrier: 'SWIFT_POST', trackingNumber: 'SP7D', orderId: null,
            from: null, to: null, search: null, customer: 'Ana', product: null,
        });
    });

    test('older clients send searchQuery', () => {
        assert.equal(normalizeSellerItemFilters({ searchQuery: 'mug' }).search, 'mug');
    });

    test('rejects bad dates, from after to, and text over 100 characters', () => {
        assert.throws(() => normalizeSellerItemFilters({ from: '2026-13-01' }), /YYYY-MM-DD/);
        assert.throws(() => normalizeSellerItemFilters({ to: '2026-02-30' }), /YYYY-MM-DD/);
        assert.throws(() => normalizeSellerItemFilters({ from: '2026-12-10', to: '2026-12-01' }), /on or before/);
        assert.throws(() => normalizeSellerItemFilters({ product: 'x'.repeat(101) }), /at most 100/);
    });
});

describe('getSellerItems routing', () => {
    test('filters only: MongoDB, no search call', async () => {
        reset();
        dbResult = { rows: [{ item_id: 'A' }], total: 1 };
        const page = await getSellerItems({ sellerId: 7, filters: { status: 'delivered', carrier: 'SWIFT_POST' } });
        assert.equal(page.source, 'database');
        assert.equal(calls.search.length, 0);
        assert.deepEqual(calls.db[0].params, {
            sellerId: '7', status: 'DELIVERED', carrier: 'SWIFT_POST', trackingNumber: null, orderId: null,
            from: null, to: null, skip: 0, limit: 20, text: { search: null, customer: null, product: null },
        });
        assert.equal(page.pageInfo.total, 1);
    });

    test('free text: OpenSearch picks the page, MongoDB loads only those orders/items, total from OpenSearch', async () => {
        reset();
        searchResult = { orderIds: ['ORD-2'], itemIds: ['B'], total: 41 };
        dbResult = { rows: [{ item_id: 'B' }], total: null };
        const page = await getSellerItems({ sellerId: 7, filters: { search: 'Ailce', status: 'IN_TRANSIT' }, page: 3, limit: 10 });
        assert.equal(page.source, 'opensearch');
        assert.equal(calls.search[0].search, 'Ailce');
        assert.equal(calls.search[0].status, 'IN_TRANSIT');
        assert.equal(calls.search[0].page, 3);
        assert.deepEqual(calls.db[0].params.orderIds, ['ORD-2']);
        assert.deepEqual(calls.db[0].params.itemIds, ['B']);
        assert.equal(calls.db[0].params.skip, 0);
        assert.deepEqual(calls.db[0].options, { countTotal: false });
        assert.deepEqual(page.pageInfo, { page: 3, total: 41, totalPages: 5, limit: 10 });
    });

    test('free text with no match: empty page, no database call', async () => {
        reset();
        searchResult = { orderIds: [], itemIds: [], total: 0 };
        const page = await getSellerItems({ sellerId: 7, filters: { customer: 'nobody' } });
        assert.equal(page.source, 'opensearch');
        assert.equal(calls.db.length, 0);
        assert.deepEqual(page.data, []);
    });

    test('OpenSearch down: same request answered by MongoDB with the text', async () => {
        reset();
        searchResult = new Error('OpenSearch POST /orders/_search failed (503)');
        dbResult = { rows: [{ item_id: 'C' }], total: 1 };
        const page = await getSellerItems({ sellerId: 7, filters: { product: 'mug', carrier: 'MOCK_EXPRESS' } });
        assert.equal(page.source, 'database');
        assert.deepEqual(calls.db[0].params.text, { search: null, customer: null, product: 'mug' });
        assert.equal(calls.db[0].params.carrier, 'MOCK_EXPRESS');
        assert.deepEqual(page.data, [{ item_id: 'C' }]);
    });

    test('rejects a bad seller ID', async () => {
        await assert.rejects(getSellerItems({ sellerId: 'abc' }), /positive integer/);
    });
});
