import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const docs = new Map();

mock.module('../src/modules/orders/read-model/orderStatusView.model.js', {
    namedExports: {
        OrderStatusView: {
            async updateOne(filter, update, opts = {}) {
                let doc = docs.get(filter._id);
                if (!doc) {
                    if (!opts.upsert) return { modifiedCount: 0 };
                    doc = { _id: filter._id, ...update.$setOnInsert };
                    docs.set(filter._id, doc);
                }

                let item;
                const byItemId = filter['items.itemId'];
                if (byItemId?.$ne !== undefined) {
                    if (doc.items.some((i) => i.itemId === byItemId.$ne)) return { modifiedCount: 0 };
                } else if (byItemId) {
                    item = doc.items.find((i) => i.itemId === byItemId);
                    if (!item) return { modifiedCount: 0 };
                }

                const match = filter.items?.$elemMatch;
                if (match) {
                    item = doc.items.find((i) => i.itemId === match.itemId);
                    if (!item) return { modifiedCount: 0 };
                    const newer = match.$or[1].statusEventAt.$lt;
                    if (item.statusEventAt && !(item.statusEventAt < newer)) return { modifiedCount: 0 };
                }

                if (update.$push) doc.items.push({ ...update.$push.items });
                for (const [key, value] of Object.entries(update.$set ?? {})) {
                    if (key.startsWith('items.$.')) item[key.slice('items.$.'.length)] = value;
                    else doc[key] = value;
                }
                return { modifiedCount: 1 };
            },
        },
    },
});

const { project } = await import('../src/modules/orders/read-model/orderStatusViewProjector.js');

const created = { type: 'OrderCreated', occurredAt: '2026-12-14T10:00:00Z', orderId: 'ORD-1', customer: 'Asha',
    items: [{ itemId: 'ORD-1-1', sellerId: '7', name: 'Mug', status: 'PENDING' }] };
const shipped = (at, shipmentStatus, itemStatus) => ({ type: 'ShipmentStatusChanged', occurredAt: at,
    orderId: 'ORD-1', itemId: 'ORD-1-1', sellerId: '7', shipmentId: 'SHP-1',
    shipmentStatus, itemStatus, carrier: 'MOCK_EXPRESS', trackingNumber: 'TRK1' });
const item = () => docs.get('ORD-1').items.find((i) => i.itemId === 'ORD-1-1');

beforeEach(() => docs.clear());

test('OrderCreated then a newer status updates the item', async () => {
    await project(created);
    const r = await project(shipped('2026-12-14T11:00:00Z', 'IN_TRANSIT', 'SHIPPED'));
    assert.deepEqual(r, { applied: 1, skipped: 0, ignored: false });
    assert.equal(docs.get('ORD-1').customer, 'Asha');
    assert.equal(docs.get('ORD-1').items.length, 1);
    assert.equal(item().status, 'SHIPPED');
    assert.equal(item().carrier, 'MOCK_EXPRESS');
    assert.equal(item().trackingNumber, 'TRK1');
});

test('a repeated event is skipped', async () => {
    await project(shipped('2026-12-14T11:00:00Z', 'IN_TRANSIT', 'SHIPPED'));
    const r = await project(shipped('2026-12-14T11:00:00Z', 'IN_TRANSIT', 'SHIPPED'));
    assert.equal(r.skipped, 1);
});

test('a late (older) event does not overwrite newer data', async () => {
    await project(shipped('2026-12-14T12:00:00Z', 'DELIVERED', 'DELIVERED'));
    await project(shipped('2026-12-14T11:00:00Z', 'IN_TRANSIT', 'SHIPPED'));
    await project(created); // OrderCreated arriving last
    assert.equal(docs.get('ORD-1').items.length, 1);
    assert.equal(item().status, 'DELIVERED');
    assert.equal(item().name, 'Mug');
    assert.equal(docs.get('ORD-1').customer, 'Asha');
});

test('unknown event types are ignored', async () => {
    assert.deepEqual(await project({ type: 'Nope', occurredAt: '2026-12-14T10:00:00Z' }),
        { applied: 0, skipped: 0, ignored: true });
});
