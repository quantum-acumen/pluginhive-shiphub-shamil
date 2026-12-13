import { HttpError } from '../lib/http-error.js'
import { generateRequestHash } from "../lib/hash.js";
import { IdempotencyRecord } from "../models/mongoose-models/idempotency-model.js";
import { Order } from "../models/mongoose-models/order-model.js";
import { resolveNextItemStatus } from "../utils/item-progression-engine.js"

// getOrderById
export const findOrderById = (id) => {
    return Order.findOne({ id });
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

    const [orders, total] = await Promise.all([
        Order.find(query)
        .select('-_id')
        .sort({ priority: 1, createdAt: -1, id: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
        Order.countDocuments(query),
    ]);

    return { orders, total };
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

function getItemStatusFromShipment(status) {
    switch (status) {
        case 'BOOKED':
            return 'BOOKED';

        case 'IN_TRANSIT':
        case 'OUT_FOR_DELIVERY':
            return 'IN_TRANSIT';

        case 'DELIVERY_ATTEMPT_FAILED':
        case 'RETURN_INITIATED':
        case 'RETURNED':
        case 'DELIVERED':
        case 'CANCELLED':
            return status;

        default:
            return null;
    }
}

function calculateOrderStatus(items) {
    const activeItems = items.filter(
        (item) => item.status !== 'Cancelled'
    );

    if (activeItems.length === 0) {
        return 'Cancelled';
    }

    const delivered = activeItems.filter(
        (item) => item.status === 'Delivered'
    ).length;

    const shipped = activeItems.filter(
        (item) =>
            item.status === 'Shipped' ||
            item.status === 'Delivered'
    ).length;

    if (delivered === activeItems.length) {
        return 'Delivered';
    }

    if (delivered > 0) {
        return 'Partially Delivered';
    }

    if (shipped === activeItems.length) {
        return 'Shipped';
    }

    if (shipped > 0) {
        return 'Partially Shipped';
    }

    if (activeItems.some((item) => item.status === 'Processing')) {
        return 'Processing';
    }

    return 'Pending';
}

export async function syncOrderItemShipmentStatus({
    orderId,
    itemId,
    sellerId,
    shipmentStatus,
}) {
    const nextItemStatus = getItemStatusFromShipment(shipmentStatus);

    if (!nextItemStatus) return;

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
    item.status = resolveNextItemStatus(item.status, shipmentStatus);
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