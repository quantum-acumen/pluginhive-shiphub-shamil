// Projector for the order_status_view read model.
// Event in -> read model updated -> { applied, skipped } out.

import { ItemStatusView } from './itemStatusView.model.js';

const STATUS_FIELDS = ['status', 'shipmentStatus', 'shipmentId', 'carrier', 'trackingNumber'];

/** Step 1: make sure the row exists (idempotent, race-safe). */
async function ensureItemDoc(itemId, { orderId, sellerId, name }) {
    const update = { $setOnInsert: { orderId, sellerId: String(sellerId) } };
    if (name) update.$set = { name };

    try {
        await ItemStatusView.updateOne({ itemId }, update, { upsert: true });
    } catch (error) {
        if (error?.code !== 11000) throw error;
        await ItemStatusView.updateOne({ itemId }, update);
    }
}

/**
 * Step 2: write only if this event is newer than the newest one applied.
 * A duplicate (same time) or late (older) event matches 0 rows and is skipped.
 */
async function applyIfNewer(itemId, eventAt, fields) {
    const set = { statusEventAt: eventAt, projectedAt: new Date() };
    for (const key of STATUS_FIELDS) {
        if (fields[key] !== undefined && fields[key] !== null) set[key] = fields[key];
    }

    const res = await ItemStatusView.updateOne(
        {
            itemId,
            $or: [
                { statusEventAt: { $exists: false } },
                { statusEventAt: { $lt: eventAt } },
            ],
        },
        { $set: set },
    );

    return res.modifiedCount === 1 ? 'applied' : 'stale_skipped';
}

async function projectOrderCreated(e, eventAt) {
    const results = [];
    for (const item of e.items ?? []) {
        await ensureItemDoc(item.itemId, { orderId: e.orderId, sellerId: item.sellerId, name: item.name });
        results.push(await applyIfNewer(item.itemId, eventAt, { status: item.status }));
    }
    return results;
}

async function projectShipmentStatusChanged(e, eventAt) {
    await ensureItemDoc(e.itemId, { orderId: e.orderId, sellerId: e.sellerId });
    return [
        await applyIfNewer(e.itemId, eventAt, {
            status: e.itemStatus,
            shipmentStatus: e.shipmentStatus,
            shipmentId: e.shipmentId,
            carrier: e.carrier,
            trackingNumber: e.trackingNumber,
        }),
    ];
}

export class InvalidProjectionEvent extends Error {}

export async function project(e) {
    const eventAt = new Date(e?.occurredAt);
    if (Number.isNaN(eventAt.getTime())) {
        throw new InvalidProjectionEvent('Projection event has no valid occurredAt');
    }

    let results;
    switch (e.type) {
        case 'OrderCreated':
            results = await projectOrderCreated(e, eventAt);
            break;
        case 'ShipmentStatusChanged':
            results = await projectShipmentStatusChanged(e, eventAt);
            break;
        default:
            return { applied: 0, skipped: 0, ignored: true };
    }

    return {
        applied: results.filter((r) => r === 'applied').length,
        skipped: results.filter((r) => r === 'stale_skipped').length,
        ignored: false,
    };
}