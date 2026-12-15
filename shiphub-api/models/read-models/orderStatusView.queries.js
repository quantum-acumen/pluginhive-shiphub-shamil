import { OrderStatusView } from './orderStatusView.model.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';
import { escapeRegex } from '../../lib/regex.js';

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

export async function listSellerItems(sellerId, { page = 1, limit = 20, status, orderId, search } = {}) {
    const sid = String(sellerId);
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));
    const normalizedStatus = status ? String(status).trim().toUpperCase() : null;
    const trimmedSearch = search?.trim();

    const itemMatch = {
        sellerId: sid,
        ...(normalizedStatus && { status: normalizedStatus }),
        ...(trimmedSearch && { name: { $regex: escapeRegex(trimmedSearch), $options: 'i' } }),
    };
    const prefixed = Object.fromEntries(Object.entries(itemMatch).map(([k, v]) => [`items.${k}`, v]));

    const [result] = await OrderStatusView.aggregate([
        // Uses the items.sellerId indexes before the array is unwound.
        { $match: { items: { $elemMatch: itemMatch }, ...(orderId && { _id: String(orderId) }) } },
        { $unwind: '$items' },
        { $match: prefixed },
        { $sort: { createdAt: -1, _id: -1, 'items.itemId': 1 } },
        {
            $facet: {
                data: [
                    { $skip: (safePage - 1) * safeLimit },
                    { $limit: safeLimit },
                    {
                        $project: {
                            _id: 0,
                            item_id: '$items.itemId',
                            orderId: '$_id',
                            customer: 1,
                            createdAt: 1,
                            name: '$items.name',
                            status: '$items.status',
                            pickUpAdress: '$items.pickUpAdress',
                            shipmentStatus: '$items.shipmentStatus',
                            shipmentId: '$items.shipmentId',
                            carrier: '$items.carrier',
                            trackingNumber: '$items.trackingNumber',
                            statusUpdatedAt: '$items.statusEventAt',
                        },
                    },
                ],
                total: [{ $count: 'count' }],
            },
        },
    ]);

    return buildPaginatedResponse({
        data: result?.data ?? [],
        total: result?.total[0]?.count ?? 0,
        page: safePage,
        limit: safeLimit,
    });
}
