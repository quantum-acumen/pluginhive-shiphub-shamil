import { OrderStatusView } from './orderStatusView.model.js';

const STATUS_FIELDS = ['status', 'shipmentStatus', 'shipmentId', 'carrier', 'trackingNumber'];

async function ensureOrderDoc(orderId, fields = {}) {
    const update = { $setOnInsert: { items: [] } };
    const set = Object.fromEntries(
        Object.entries(fields).filter(([, v]) => v !== undefined && v !== null),
    );
    if (Object.keys(set).length) update.$set = set;
 
    try {
        await OrderStatusView.updateOne({ _id: orderId }, update, { upsert: true });
    } catch (error) {
        if (error?.code !== 11000) throw error;
        await OrderStatusView.updateOne({ _id: orderId }, update);
    }
}

async function ensureItem(orderId, { itemId, sellerId, name, type, pickUpAdress }) {
    // Fields that never change after the order is placed.
    const details = Object.fromEntries(
        Object.entries({ name, type, pickUpAdress }).filter(([, v]) => v !== undefined && v !== null),
    );
    await OrderStatusView.updateOne(
        { _id: orderId, 'items.itemId': { $ne: itemId } },
        { $push: { items: { itemId, sellerId: String(sellerId), ...details } } },
    );
    if (Object.keys(details).length) {
        await OrderStatusView.updateOne(
            { _id: orderId, 'items.itemId': itemId },
            { $set: Object.fromEntries(Object.entries(details).map(([k, v]) => [`items.$.${k}`, v])) },
        );
    }
}

async function applyIfNewer(orderId, itemId, eventAt, fields) {
    const set = { 'items.$.statusEventAt': eventAt, projectedAt: new Date() };
    for (const key of STATUS_FIELDS) {
        if (fields[key] !== undefined && fields[key] !== null) {
            set[`items.$.${key}`] = fields[key];
        }
    }

    const res = await OrderStatusView.updateOne(
        {
            _id: orderId,
            items: {
                $elemMatch: {
                    itemId,
                    $or: [
                        { statusEventAt: { $exists: false } },
                        { statusEventAt: { $lt: eventAt } },
                    ],
                },
            },
        },
        { $set: set },   // "items.$" targets the item matched by the $elemMatch above
    );

    return res.modifiedCount === 1 ? 'applied' : 'stale_skipped';
}

async function projectOrderCreated(e, eventAt) {
    await ensureOrderDoc(e.orderId, {
        customer: e.customer,
        priority: e.priority,
        channel: e.channel,
        createdAt: e.createdAt ? new Date(e.createdAt) : eventAt,
    });

    const results = [];
    for (const item of e.items ?? []) {
        await ensureItem(e.orderId, { 
            itemId: item.itemId, 
            sellerId: item.sellerId, 
            name: item.name,
            type: item.type,
            pickUpAdress: item.pickUpAdress ? { 
                id:  item.pickUpAdress.id,
                pickup_label:  item.pickUpAdress.pickup_label,
                city:   item.pickUpAdress.city,
                address: item.pickUpAdress.address,
                pincode:  item.pickUpAdress.pincode
            } : null,
        });
        results.push(await applyIfNewer(e.orderId, item.itemId, eventAt, { status: item.status }));
    }
    return results;
}

async function projectShipmentStatusChanged(e, eventAt) {
    await ensureOrderDoc(e.orderId);
    await ensureItem(e.orderId, { itemId: e.itemId, sellerId: e.sellerId });
    return [
        await applyIfNewer(e.orderId, e.itemId, eventAt, {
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