import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const { buildSellerItemsQuery, toSellerItemRows } = await import('../src/modules/orders/read-model/orderStatusView.queries.js');
const { SELLER_ITEM_INDEXES } = await import('../src/modules/orders/read-model/orderStatusView.model.js');

const stage = (pipeline, name) => pipeline.find((s) => s[name])?.[name];

describe('buildSellerItemsQuery (MongoDB order_status_view)', () => {
    test('seller and exact filters share one $elemMatch, so they bound the same item in the index', () => {
        const { filter } = buildSellerItemsQuery({ sellerId: 7, status: 'IN_TRANSIT', carrier: 'SWIFT_POST' });
        assert.deepEqual(filter, { items: { $elemMatch: { sellerId: '7', status: 'IN_TRANSIT', carrier: 'SWIFT_POST' } } });
    });

    test('every exact filter has an index that starts with the seller and that field', () => {
        const keys = SELLER_ITEM_INDEXES.map(([k]) => Object.keys(k));
        for (const field of ['items.status', 'items.carrier', 'items.trackingNumber']) {
            assert.ok(keys.some((k) => k[0] === 'items.sellerId' && k[1] === field), field);
        }
        assert.ok(keys.some((k) => k[0] === 'items.sellerId' && k[1] === 'createdAt'), 'date range');
    });

    test('tracking number is an anchored prefix (an index range), regex characters escaped', () => {
        const { filter } = buildSellerItemsQuery({ sellerId: 7, trackingNumber: 'SP7.D' });
        assert.deepEqual(filter.items.$elemMatch.trackingNumber, { $regex: '^SP7\\.D' });
    });

    test('dates are whole UTC days on the order date', () => {
        const { filter } = buildSellerItemsQuery({ sellerId: 7, from: '2026-12-01', to: '2026-12-02' });
        assert.deepEqual(filter.$and[1], {
            createdAt: { $gte: new Date('2026-12-01T00:00:00.000Z'), $lt: new Date('2026-12-03T00:00:00.000Z') },
        });
    });

    test('pages by order, newest first, sort/skip/limit before anything that blocks the index', () => {
        const { pipeline } = buildSellerItemsQuery({ sellerId: 7, skip: 40, limit: 20 });
        assert.deepEqual(pipeline.slice(1, 4), [{ $sort: { createdAt: -1, _id: -1 } }, { $skip: 40 }, { $limit: 20 }]);
        assert.ok(!pipeline.some((s) => s.$unwind), 'no $unwind of every item');
    });

    test('only the seller\'s matching items are kept in each order', () => {
        const { pipeline } = buildSellerItemsQuery({ sellerId: 7, status: 'DELIVERED' });
        assert.deepEqual(stage(pipeline, '$project').items.$filter.cond.$and, [
            { $eq: ['$$item.sellerId', '7'] },
            { $eq: ['$$item.status', 'DELIVERED'] },
        ]);
    });

    test('free-text path: limited to the orders and items OpenSearch matched', () => {
        const { filter } = buildSellerItemsQuery({ sellerId: 7, orderIds: ['O1', 'O2'], itemIds: ['A'] });
        assert.deepEqual(filter.$and[0].items.$elemMatch.itemId, { $in: ['A'] });
        assert.deepEqual(filter.$and[1], { _id: { $in: ['O1', 'O2'] } });
    });

    test('fallback text: customer on the order, product on the item, search on either, escaped', () => {
        const { filter, pipeline } = buildSellerItemsQuery({
            sellerId: 7, text: { customer: 'ana', product: 'mug', search: 'a+b' },
        });
        assert.deepEqual(filter.$and[0].items.$elemMatch.name, { $regex: 'mug', $options: 'i' });
        assert.deepEqual(filter.$and[1], { customer: { $regex: 'ana', $options: 'i' } });
        assert.equal(filter.$and[2].$or.length, 3);
        assert.equal(filter.$and[2].$or[0].customer.$regex, 'a\\+b');
        assert.ok(stage(pipeline, '$project').items.$filter.cond.$and.some((c) => c.$or));
    });
});

test('toSellerItemRows: one row per item with the order fields', () => {
    const rows = toSellerItemRows({
        _id: 'ORD-1', customer: 'Ana', createdAt: '2026-12-01T00:00:00.000Z',
        items: [{ itemId: 'A', name: 'Mug', status: 'IN_TRANSIT', carrier: 'SWIFT_POST', trackingNumber: 'SP1' }],
    });
    assert.deepEqual(rows, [{
        item_id: 'A', orderId: 'ORD-1', customer: 'Ana', createdAt: '2026-12-01T00:00:00.000Z', name: 'Mug', type: null,
        status: 'IN_TRANSIT', pickUpAdress: null, shipmentStatus: null, shipmentId: null, carrier: 'SWIFT_POST',
        trackingNumber: 'SP1', statusUpdatedAt: null,
    }]);
});
