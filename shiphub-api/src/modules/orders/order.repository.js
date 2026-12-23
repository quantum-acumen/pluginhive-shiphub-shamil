import { HttpError } from '../../core/errors/http-error.js'
import { generateRequestHash } from "../../core/security/hash.js";
import { IdempotencyRecord } from "./models/idempotency.model.js";
import { Order } from "./models/order.model.js";
import { resolveNextItemStatus } from "./item-progression-engine.js"
import { ITEM_STATUS } from "./item-status.js";

// getOrderById
export const findOrderById = (id) => {
    return Order.findOne({ id });
}

/** Customer and item name of one order item (nulls when not found), copied onto a new shipment. */
export async function findOrderItemNames(orderId, itemId) {
    const order = orderId
        ? await Order.findOne({ id: orderId }, { customer: 1, items: 1 }).lean()
        : null;
    const item = order?.items?.find((i) => String(i.item_id) === String(itemId));
    return { customer: order?.customer ?? null, itemName: item?.name ?? null };
}

export async function findAllOrders({
    filters = {}, 
    skip = 0, 
    limit = 20
}) {
    const query = {};

    if (filters.search?.trim()) {
        const search = filters.search.trim();

        query.$or = [
        { customer: { $regex: search, $options: 'i' } },
        { id: { $regex: search, $options: 'i' } },
        ];
    }

    if (filters.status) {
        query.status = filters.status;
    }

    if (filters.priority) {
        query.priority = filters.priority;
    }

    // Item counts by status over ALL orders matching the filters, not just this page.
    const itemCountsPromise = Order.aggregate([
        { $match: query },
        { $unwind: '$items' },
        { $group: { _id: { $toUpper: '$items.status' }, count: { $sum: 1 } } },
    ]);

    const [orders, total, itemCounts] = await Promise.all([
        Order.find(query)
        .select('-_id')
        .sort({ priority: 1, createdAt: -1, id: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
        Order.countDocuments(query),
        itemCountsPromise,
    ]);

    const itemStatusCounts = itemCounts
        .map(({ _id, count }) => ({ status: _id, count }))
        .sort((a, b) => a.status.localeCompare(b.status));

    return { orders, total, itemStatusCounts };
}

export async function findIdempotentOrder(idempotencyKey, orderData) {
    if (!idempotencyKey) return null;

    const existingRecord = await IdempotencyRecord.findOne({
        key: idempotencyKey
    });  

    if (!existingRecord) return null;

    const requestHash = generateRequestHash(orderData);

    if (existingRecord.requestHash !== requestHash) {
        throw new HttpError(
            422,
            'Idempotency key was already used with different data'
        );
    }

    return findOrderById(existingRecord.resourceId);
}

export async function insertOrder(orderData) {
  return await Order.create(orderData);
}

export async function updateOrder(id, updates) {
    return Order.findOneAndUpdate(
        { id },
        { $set: updates },
        { new: true, runValidators: true }
    );
}

export function calculateOrderStatus(items) {
    const active = items.filter(
        (item) => item.status !== ITEM_STATUS.CANCELLED
    );

    if (active.length === 0) {
        return 'Cancelled';
    }

    const count = (statuses) =>
        active.filter((item) => statuses.includes(item.status)).length;

    const delivered = count([ITEM_STATUS.DELIVERED]);

    // Handed to the carrier and moving (or on its way back).
    const shipped = count([
        ITEM_STATUS.IN_TRANSIT,
        ITEM_STATUS.OUT_FOR_DELIVERY,
        ITEM_STATUS.DELIVERY_ATTEMPT_FAILED,
        ITEM_STATUS.RETURN_INITIATED,
        ITEM_STATUS.RETURNED,
        ITEM_STATUS.DELIVERED,
    ]);

    if (delivered === active.length) {
        return 'Delivered';
    }

    if (delivered > 0) {
        return 'Partially Delivered';
    }

    if (shipped === active.length) {
        return 'Shipped';
    }

    if (shipped > 0) {
        return 'Partially Shipped';
    }

    if (count([ITEM_STATUS.BOOKED]) > 0) {
        return 'Processing';
    }

    return 'Pending';
}

export async function syncOrderItemShipmentStatus({
    orderId,
    itemId,
    sellerId,
    itemStatus,
}) {
    // itemStatus is already a rigid item status (item-status.js).
    if (!itemStatus) return null;

    const order = await Order.findOne({
        id: orderId,
        items: {
            $elemMatch: {
                item_id: itemId,
                sellerId,
            },
        },
    });

    if (!order) {
        throw new Error(
            `Order not found while synchronizing shipment: ${orderId}`
        );
    }

    const item = order.items.find(
        (entry) =>
            entry.item_id === itemId &&
            entry.sellerId === sellerId
    );

    if (!item) {
        throw new Error(`Order item not found: ${itemId}`);
    }
    
    // Do not let an older event move an item backwards.
    item.status = resolveNextItemStatus(item.status, itemStatus);
    item.shipped = true;
    
    order.status = calculateOrderStatus(order.items);

    await order.save();

    return {
        itemId,
        itemStatus: item.status,
        orderStatus: order.status,
    };
}

export async function updateItemStatus({ orderId, itemId, status }) {
    return Order.findOneAndUpdate(
        { id: orderId, 'items.item_id': itemId },
        { $set: { 'items.$.status': status } },
        { new: true }
    ).lean();
}

export async function updateOrderStatusIfChanged(orderId, status) {
    return Order.updateOne(
        { id: orderId, status: { $ne: status } },
        { $set: { status } }
    );
}

// Seller-scoped reads of order items (moved from seller.repositories.js:
// only the orders module queries the orders collection).
export async function findPaginatedItemsBySeller({
  sellerId,
  status,
  searchRegex,
  skip,
  limit
}) {
    const itemMatch = {
        'items.sellerId': sellerId,
        ...(status && { 'items.status': status }),
    };

    const pipeline = [
        // 1. Pre-filter orders before $unwind so MongoDB can leverage indexes on items.sellerId
        { $match: itemMatch },

        // 2. Flatten embedded items array
        { $unwind: '$items' },

        // 3. Filter unwound items strictly to this seller (and optional item status)
        { $match: itemMatch },

        // 4. Optional search filter on item name or type
        ...(searchRegex
        ? [
            {
                $match: {
                $or: [
                    { 'items.name': { $regex: searchRegex, $options: 'i' } },
                    { 'items.type': { $regex: searchRegex, $options: 'i' } },
                ],
                },
            },
            ]
        : []),

    // 5. Sort BEFORE $project while items.priority is still accessible
    { $sort: { 'items.priority': 1, createdAt: -1, id: 1 } },

    // 6. Shape output fields
    {
        $project: {
            _id: 0,
            orderId: '$id',
            customer: 1,
            orderStatus: '$status',
            createdAt: 1,
            name: '$items.name',
            item_id: '$items.item_id',
            type: '$items.type',
            status: '$items.status',
            pickUpAdress: '$items.pickUpAdress'
        },
    },

    // 7. Paginate and count in a single pass
    {
      $facet: {
        data: [{ $skip: skip }, { $limit: limit }],
        total: [{ $count: 'count' }],
      },
    },
  ];

  const [result] = await Order.aggregate(pipeline);

  return {
    rows: result?.data ?? [],
    total: result?.total[0]?.count ?? 0,
  };
}


export async function findOrderItemForSeller({ itemId, sellerId }) {
    const [result] = await Order.aggregate([
        {
            $match: {
                items: {
                    $elemMatch: {
                        item_id: itemId,
                        sellerId: String(sellerId)
                    },
                },
            },
        },
        { $unwind: '$items' },
        {
            $match: {
                'items.item_id': itemId,
                'items.sellerId': String(sellerId),
            },
        },
        {
            $project: {
                _id: 0,
                orderId: '$id',
                orderStatus: '$status',
                customer: 1,
                item: {
                    itemId: '$items.item_id',
                    name: '$items.name',
                    type: '$items.type',
                    sellerId: '$items.sellerId',
                    status: '$items.status',
                    pickupAddress: '$items.pickUpAdress',
                },
            },
        },
    ]);

    return result ?? null;
}
