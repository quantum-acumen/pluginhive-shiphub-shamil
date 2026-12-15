import { OrderStatusView } from './orderStatusView.model.js';

const toRow = (orderId, i) => ({
    orderId,
    itemId: i.itemId,
    name: i.name ?? null,
    status: i.status ?? null,
    shipmentStatus: i.shipmentStatus ?? null,
    shipmentId: i.shipmentId ?? null,
    carrier: i.carrier ?? null,
    trackingNumber: i.trackingNumber ?? null,
    statusUpdatedAt: i.statusEventAt ?? null,
});

export async function listForSeller(sellerId, { limit = 20, cursor, status } = {}) {
    const sid = String(sellerId);
    const safeLimit = Math.min(Math.max(1, Number(limit) || 20), 100);

    const match = status
        ? { items: { $elemMatch: { sellerId: sid, status } } }
        : { 'items.sellerId': sid };
    if (cursor) match._id = { $lt: cursor };

    const itemCond = status
        ? { $and: [{ $eq: ['$$item.sellerId', sid] }, { $eq: ['$$item.status', status] }] }
        : { $eq: ['$$item.sellerId', sid] };

    const docs = await OrderStatusView.aggregate([
        { $match: match },
        { $sort: { _id: -1 } },
        { $limit: safeLimit + 1 },
        {
            $addFields: {
                items: { $filter: { input: '$items', as: 'item', cond: itemCond } },
            },
        },
    ]);

    const hasMore = docs.length > safeLimit;
    const page = hasMore ? docs.slice(0, safeLimit) : docs;
    return {
        orders: page.map((d) => ({
            orderId: String(d._id),
            projectedAt: d.projectedAt ?? null,
            items: d.items.map((i) => toRow(String(d._id), i)),
        })),
        nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
    };
}

export async function summaryForSeller(sellerId) {
    const sid = String(sellerId);
    const rows = await OrderStatusView.aggregate([
        { $match: { 'items.sellerId': sid } },
        { $unwind: '$items' },
        { $match: { 'items.sellerId': sid } }, 
        { $group: { _id: '$items.status', count: { $sum: 1 } } },
    ]);
    return {
        totalItems: rows.reduce((s, r) => s + r.count, 0),
        byStatus: rows.map((r) => ({ status: r._id ?? 'UNKNOWN', count: r.count }))
    };
}