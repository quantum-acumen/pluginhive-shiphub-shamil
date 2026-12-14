import { ItemStatusView } from './itemStatusView.model.js';

const toRow = (d) => ({
    orderId: d.orderId,
    itemId: d.itemId,
    name: d.name ?? null,
    status: d.status ?? null,
    shipmentStatus: d.shipmentStatus ?? null,
    shipmentId: d.shipmentId ?? null,
    carrier: d.carrier ?? null,
    trackingNumber: d.trackingNumber ?? null,
    statusUpdatedAt: d.statusEventAt ?? null,
    projectedAt: d.projectedAt ?? null,
});

export async function listForSeller(sellerId, { limit = 20, cursor, status } = {}) {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 20), 100);
    const filter = { sellerId: String(sellerId) };
    if (status) filter.status = status;
    if (cursor) filter._id = { $lt: cursor };

    const docs = await ItemStatusView.find(filter)
        .sort({ _id: -1 })
        .limit(safeLimit + 1)
        .lean();

    const hasMore = docs.length > safeLimit;
    const page = hasMore ? docs.slice(0, safeLimit) : docs;
    return {
        items: page.map(toRow),
        nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
    };
}

export async function summaryForSeller(sellerId) {
    const rows = await ItemStatusView.aggregate([
        { $match: { sellerId: String(sellerId) } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    return {
        totalItems: rows.reduce((s, r) => s + r.count, 0),
        byStatus: rows.map((r) => ({ status: r._id ?? 'UNKNOWN', count: r.count })),
    };
}