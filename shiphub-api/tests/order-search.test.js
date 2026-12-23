import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const {
    toOrderUpdate, orderUpsertBody, orderDocPath, buildOrderSearch, toItemMatches,
} = await import('../src/modules/orders/search/order-search.service.js');
const { ORDERS_MAPPING } = await import('../src/core/clients/opensearch.js');

const created = {
    type: 'OrderCreated',
    occurredAt: '2026-12-14T10:00:00Z',
    orderId: 'ORD-42',
    customer: 'Alice Smith',
    priority: 'high',
    channel: 'web',
    createdAt: '2026-12-14T10:00:00Z',
    items: [
        { itemId: 'ITEM-1', sellerId: 7, name: 'Steel Bottle', status: 'PENDING' },
        { itemId: 'ITEM-2', sellerId: '9', name: 'Desk Lamp', status: 'PENDING' },
    ],
};

const shipped = {
    type: 'ShipmentStatusChanged',
    occurredAt: '2026-12-14T11:00:00Z',
    orderId: 'ORD-42',
    itemId: 'ITEM-1',
    sellerId: '7',
    shipmentId: 'a1b2',
    shipmentStatus: 'IN_TRANSIT',
    itemStatus: 'SHIPPED',
    carrier: 'SWIFT_POST',
    trackingNumber: 'SP123',
};

describe('orders index mapping', () => {
    test('customer and item names are text; status and IDs are keyword', () => {
        const p = ORDERS_MAPPING.properties;
        assert.equal(p.customer.type, 'text');
        assert.equal(p.items.properties.name.type, 'text');
        for (const f of ['orderId', 'sellerIds']) assert.equal(p[f].type, 'keyword', f);
        for (const f of ['itemId', 'sellerId', 'status', 'shipmentId', 'carrier', 'trackingNumber']) {
            assert.equal(p.items.properties[f].type, 'keyword', f);
        }
        assert.equal(p.items.type, 'nested');
    });
});

describe('order events -> index updates', () => {
    test('the document ID is the order ID', () => {
        assert.equal(orderDocPath('ORD-42'), '/orders/_update/ORD-42?retry_on_conflict=3');
    });

    test('OrderCreated carries the customer and every item', () => {
        const u = toOrderUpdate(created);
        assert.equal(u.orderId, 'ORD-42');
        assert.equal(u.order.customer, 'Alice Smith');
        assert.deepEqual(u.items.map((i) => [i.itemId, i.sellerId, i.name, i.fields.status]), [
            ['ITEM-1', '7', 'Steel Bottle', 'PENDING'],
            ['ITEM-2', '9', 'Desk Lamp', 'PENDING'],
        ]);
        assert.equal(u.updatedAt, '2026-12-14T10:00:00.000Z');
    });

    test('ShipmentStatusChanged updates one item and leaves order fields alone', () => {
        const u = toOrderUpdate(shipped);
        assert.deepEqual(u.order, {});
        assert.equal(u.items.length, 1);
        assert.deepEqual(u.items[0].fields, {
            status: 'SHIPPED', shipmentStatus: 'IN_TRANSIT', shipmentId: 'a1b2',
            carrier: 'SWIFT_POST', trackingNumber: 'SP123',
        });
        assert.equal(u.items[0].statusEventAt, '2026-12-14T11:00:00.000Z');
    });

    test('other events and events without a time are ignored', () => {
        assert.equal(toOrderUpdate({ type: 'Nope', orderId: 'X', occurredAt: '2026-12-14T10:00:00Z' }), null);
        assert.equal(toOrderUpdate({ ...shipped, occurredAt: 'not a date' }), null);
    });

    test('the update is a scripted upsert, so the first event creates the document', () => {
        const body = orderUpsertBody(toOrderUpdate(shipped));
        assert.equal(body.scripted_upsert, true);
        assert.deepEqual(body.upsert, {});
        assert.match(body.script.source, /compareTo\(incoming\.statusEventAt\) < 0/);
    });
});

describe('buildOrderSearch', () => {
    test('one page of the seller\'s orders; filters on keyword fields inside one nested item', () => {
        const q = buildOrderSearch({
            sellerId: 7, status: 'SHIPPED', carrier: 'SWIFT_POST', trackingNumber: 'SP12', page: 2, limit: 10,
        });
        assert.equal(q.from, 10);
        assert.equal(q.size, 10);
        assert.equal(q._source, false);
        assert.deepEqual(q.query.bool.filter[0], { term: { sellerIds: '7' } });
        const nested = q.query.bool.filter[1].nested;
        assert.deepEqual(nested.query.bool.filter, [
            { term: { 'items.sellerId': '7' } },
            { term: { 'items.status': 'SHIPPED' } },
            { term: { 'items.carrier': 'SWIFT_POST' } },
            { prefix: { 'items.trackingNumber': { value: 'SP12', case_insensitive: true } } },
        ]);
        assert.equal(nested.inner_hits.name, 'items');
        assert.deepEqual(q.query.bool.must, []);
        assert.deepEqual(q.sort, [{ createdAt: 'desc' }, { orderId: 'desc' }]);
    });

    test('customer and product are fuzzy name filters; dates are whole days', () => {
        const q = buildOrderSearch({ sellerId: 7, customer: 'Ailce', product: 'mgu', from: '2026-12-01', to: '2026-12-02' });
        const itemFilter = q.query.bool.filter[1].nested.query.bool.filter;
        assert.equal(itemFilter[1].bool.should[0].match['items.name'].fuzziness, 'AUTO');
        assert.equal(q.query.bool.filter[2].bool.should[0].match.customer.fuzziness, 'AUTO');
        assert.deepEqual(q.query.bool.filter[3].range.createdAt, {
            gte: '2026-12-01||/d', lte: '2026-12-02||/d', format: 'yyyy-MM-dd', time_zone: 'UTC',
        });
    });

    test('free text is fuzzy on names and partial on IDs, each clause separately named', () => {
        const q = buildOrderSearch({ sellerId: 7, search: 'Ail*ce' });
        const should = q.query.bool.must[0].bool.should;
        assert.equal(should[0].match.customer.fuzziness, 'AUTO');
        assert.equal(should[0].match.customer._name, 'customer_text');
        assert.equal(should[1].wildcard.orderId.value, '*Ail\\*ce*');
        assert.equal(should[1].wildcard.orderId._name, 'order_id_text');
        assert.equal(should[2].nested.query.bool.should[0].match['items.name'].fuzziness, 'AUTO');
        assert.equal(should[2].nested.inner_hits.name, 'text_items');
    });
});

describe('toItemMatches', () => {
    const inner = (...ids) => ({ hits: { hits: ids.map((id) => ({ fields: { 'items.itemId': [id] } })) } });

    test('order-level match keeps all the seller\'s items; item-level match keeps only matching ones', () => {
        const body = {
            took: 3,
            hits: {
                total: { value: 12 },
                hits: [
                    { _id: 'ORD-1', matched_queries: ['customer_text'], inner_hits: { items: inner('A', 'B'), text_items: inner() } },
                    { _id: 'ORD-2', inner_hits: { items: inner('C', 'D'), text_items: inner('D') } },
                    { _id: 'ORD-3', inner_hits: { items: inner(), text_items: inner() } },
                ],
            },
        };
        assert.deepEqual(toItemMatches(body, { search: 'x' }), {
            orderIds: ['ORD-1', 'ORD-2'], itemIds: ['A', 'B', 'D'], total: 12, tookMs: 3,
        });
    });

    test('without free text every filtered item counts', () => {
        const body = { hits: { total: { value: 1 }, hits: [{ _id: 'ORD-9', inner_hits: { items: inner('X') } }] } };
        assert.deepEqual(toItemMatches(body, { customer: 'ana' }).itemIds, ['X']);
    });
});
