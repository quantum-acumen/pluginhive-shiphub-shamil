import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createOrderItemLookup, clearOrderItemCache } from '../src/modules/carriers/rates/order-item-cache.js';

const row = (itemId, sellerId) => ({
    orderId: 'ORD-1',
    orderStatus: 'Pending',
    item: { itemId, sellerId, status: 'PENDING', name: 'n', pickupAddress: { pincode: '682001' } },
});

beforeEach(() => clearOrderItemCache());

test('a second ask for the same item and seller does not read the database again', async () => {
    let reads = 0;
    const find = createOrderItemLookup(async ({ itemId, sellerId }) => { reads++; return row(itemId, sellerId); });
    const first = await find({ itemId: 'I1', sellerId: '7' });
    const second = await find({ itemId: 'I1', sellerId: '7' });
    assert.equal(reads, 1);
    assert.deepEqual(second, first);
    assert.equal(second.item.pickupAddress.pincode, '682001');
    assert.equal(second.item.status, undefined, 'status changes, so it is not cached');
});

test('another seller asking for the same item is looked up, not served from the cache', async () => {
    const calls = [];
    const find = createOrderItemLookup(async (q) => { calls.push(q.sellerId); return q.sellerId === '7' ? row(q.itemId, '7') : null; });
    await find({ itemId: 'I1', sellerId: '7' });
    assert.equal(await find({ itemId: 'I1', sellerId: '8' }), null);
    assert.deepEqual(calls, ['7', '8']);
});

test('not found is never cached', async () => {
    let reads = 0;
    const find = createOrderItemLookup(async () => { reads++; return reads === 1 ? null : row('I2', '7'); });
    assert.equal(await find({ itemId: 'I2', sellerId: '7' }), null);
    assert.equal((await find({ itemId: 'I2', sellerId: '7' })).orderId, 'ORD-1');
    assert.equal(reads, 2);
});

test('an entry expires after its time and the oldest goes when the cache is full', async () => {
    let t = 0, reads = 0;
    const find = createOrderItemLookup(async (q) => { reads++; return row(q.itemId, q.sellerId); },
        { ttlMs: 1000, maxEntries: 2, now: () => t });
    await find({ itemId: 'A', sellerId: '1' });
    t = 1001;
    await find({ itemId: 'A', sellerId: '1' });
    assert.equal(reads, 2, 'expired entry is read again');
    await find({ itemId: 'B', sellerId: '1' });
    await find({ itemId: 'C', sellerId: '1' });
    await find({ itemId: 'A', sellerId: '1' });
    assert.equal(reads, 5, 'A was the oldest and was dropped when C came in');
});
