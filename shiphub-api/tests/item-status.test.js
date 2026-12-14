import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

// In-memory stand-in for the read model, supporting the two filters the projector uses.
const rows = new Map();
mock.module('../models/read-models/itemStatusView.model.js', {
    namedExports: {
        ItemStatusView: {
            async updateOne(filter, update, opts = {}) {
                let row = rows.get(filter.itemId);
                if (!row) {
                    if (!opts.upsert) return { modifiedCount: 0 };
                    row = { itemId: filter.itemId, ...update.$setOnInsert };
                    rows.set(filter.itemId, row);
                }
                if (filter.$or) {
                    const newer = filter.$or[1].statusEventAt.$lt;
                    if (row.statusEventAt && !(row.statusEventAt < newer)) return { modifiedCount: 0 };
                }
                Object.assign(row, update.$set ?? {});
                return { modifiedCount: 1 };
            },
        },
    },
});

const { project } = await import('../models/read-models/itemStatusViewProjector.js');

const created = { type: 'OrderCreated', occurredAt: '2026-12-14T10:00:00Z', orderId: 'ORD-1',
    items: [{ itemId: 'ORD-1-1', sellerId: '7', name: 'Mug', status: 'PENDING' }] };
const shipped = (at, shipmentStatus, itemStatus) => ({ type: 'ShipmentStatusChanged', occurredAt: at,
    orderId: 'ORD-1', itemId: 'ORD-1-1', sellerId: '7', shipmentId: 'SHP-1',
    shipmentStatus, itemStatus, carrier: 'MOCK_EXPRESS', trackingNumber: 'TRK1' });

beforeEach(() => rows.clear());

test('OrderCreated then a newer status updates the item row', async () => {
    await project(created);
    const r = await project(shipped('2026-12-14T11:00:00Z', 'IN_TRANSIT', 'SHIPPED'));
    assert.deepEqual(r, { applied: 1, skipped: 0, ignored: false });
    const row = rows.get('ORD-1-1');
    assert.equal(row.status, 'SHIPPED');
    assert.equal(row.carrier, 'MOCK_EXPRESS');
    assert.equal(row.trackingNumber, 'TRK1');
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
    const row = rows.get('ORD-1-1');
    assert.equal(row.status, 'DELIVERED');
    assert.equal(row.name, 'Mug');
});

test('unknown event types are ignored', async () => {
    assert.deepEqual(await project({ type: 'Nope', occurredAt: '2026-12-14T10:00:00Z' }),
        { applied: 0, skipped: 0, ignored: true });
});