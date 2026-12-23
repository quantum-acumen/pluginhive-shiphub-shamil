import { OrderStatusView } from './orderStatusView.model.js';
import { escapeRegex } from '../../../core/utils/regex.js';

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

const DAY_MS = 24 * 60 * 60 * 1000;
const ci = (value) => ({ $regex: escapeRegex(value), $options: 'i' });
const matches = (field, regex, options) => ({
    $regexMatch: { input: { $ifNull: [field, ''] }, regex, ...(options && { options }) },
});

/**
 * Seller items list, paged by order: each page is `limit` orders (newest
 * first), and each order lists only this seller's items that match.
 * Pure (builds the query only), so tests and the explain script use exactly
 * what the API runs.
 *
 * Index use (see SELLER_ITEM_INDEXES): the seller and the exact filters sit in
 * one $elemMatch, so they are equality bounds on the same array element;
 * createdAt follows in the index, so sort + skip + limit are read from the
 * index: no SORT stage, no $unwind of every item just to count.
 *
 *   status, carrier      exact (stored upper case)
 *   trackingNumber       prefix, anchored, so it is an index range
 *   from / to            order date, whole UTC days (YYYY-MM-DD)
 *   orderId              exact
 *   orderIds, itemIds    what OpenSearch matched (free-text path)
 *   text                 fallback when OpenSearch is unavailable:
 *                        { search, customer, product }, contains, case-insensitive
 *
 * Returns { filter, pipeline }: filter is also what the total counts.
 */
export function buildSellerItemsQuery({
    sellerId, status, carrier, trackingNumber, orderId, from, to, orderIds, itemIds, text = {}, skip = 0, limit = 20,
}) {
    const sid = String(sellerId);
    const trackingPrefix = trackingNumber ? `^${escapeRegex(trackingNumber)}` : null;

    // Which of the order's items count: same conditions twice, once as a
    // query ($elemMatch, uses the index) and once as an expression ($filter).
    const itemFilter = { sellerId: sid };
    const itemCond = [{ $eq: ['$$item.sellerId', sid] }];
    if (status) {
        itemFilter.status = status;
        itemCond.push({ $eq: ['$$item.status', status] });
    }
    if (carrier) {
        itemFilter.carrier = carrier;
        itemCond.push({ $eq: ['$$item.carrier', carrier] });
    }
    if (trackingPrefix) {
        itemFilter.trackingNumber = { $regex: trackingPrefix };
        itemCond.push(matches('$$item.trackingNumber', trackingPrefix));
    }
    if (itemIds) {
        itemFilter.itemId = { $in: itemIds };
        itemCond.push({ $in: ['$$item.itemId', itemIds] });
    }
    if (text.product) {
        itemFilter.name = ci(text.product);
        itemCond.push(matches('$$item.name', escapeRegex(text.product), 'i'));
    }

    const and = [{ items: { $elemMatch: itemFilter } }];
    if (orderIds) and.push({ _id: { $in: orderId ? orderIds.filter((id) => id === orderId) : orderIds } });
    else if (orderId) and.push({ _id: orderId });
    if (from || to) {
        and.push({
            createdAt: {
                ...(from && { $gte: new Date(`${from}T00:00:00.000Z`) }),
                ...(to && { $lt: new Date(new Date(`${to}T00:00:00.000Z`).getTime() + DAY_MS) }),
            },
        });
    }
    if (text.customer) and.push({ customer: ci(text.customer) });
    if (text.search) {
        // The order matches (customer, order ID): all its seller items count.
        // Otherwise only the items whose name or tracking number matches.
        const re = ci(text.search);
        const source = escapeRegex(text.search);
        and.push({
            $or: [
                { customer: re },
                { _id: re },
                { items: { $elemMatch: { ...itemFilter, $or: [{ name: re }, { trackingNumber: re }] } } },
            ],
        });
        itemCond.push({
            $or: [
                matches('$customer', source, 'i'),
                matches('$_id', source, 'i'),
                matches('$$item.name', source, 'i'),
                matches('$$item.trackingNumber', source, 'i'),
            ],
        });
    }
    const filter = and.length === 1 ? and[0] : { $and: and };

    const pipeline = [
        { $match: filter },
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: skip },
        { $limit: limit },
        {
            $project: {
                _id: 1,
                customer: 1,
                createdAt: { $dateToString: { date: '$createdAt', format: '%Y-%m-%dT%H:%M:%S.%LZ' } },
                items: { $filter: { input: '$items', as: 'item', cond: { $and: itemCond } } },
            },
        },
    ];
    return { filter, pipeline };
}

/** One order (from the pipeline) -> one row per item, the SellerItem shape. */
export const toSellerItemRows = (order) => order.items.map((i) => ({
    item_id: i.itemId,
    orderId: String(order._id),
    customer: order.customer,
    createdAt: order.createdAt,
    name: i.name ?? null,
    type: i.type ?? null,
    status: i.status ?? null,
    pickUpAdress: i.pickUpAdress ?? null,
    shipmentStatus: i.shipmentStatus ?? null,
    shipmentId: i.shipmentId ?? null,
    carrier: i.carrier ?? null,
    trackingNumber: i.trackingNumber ?? null,
    statusUpdatedAt: i.statusEventAt ?? null,
}));

/**
 * Runs buildSellerItemsQuery: { rows, total } where rows are item rows and
 * total counts matching orders. countTotal: false skips the count (the
 * free-text path takes the total from OpenSearch).
 */
export async function findSellerItemsPage(params, { countTotal = true } = {}) {
    const { filter, pipeline } = buildSellerItemsQuery(params);
    const [orders, total] = await Promise.all([
        OrderStatusView.aggregate(pipeline),
        countTotal ? OrderStatusView.countDocuments(filter) : null,
    ]);
    return { rows: orders.flatMap(toSellerItemRows), total };
}
