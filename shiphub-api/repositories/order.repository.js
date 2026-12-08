import { generateRequestHash } from "../lib/hash.js";
import { IdempotencyRecord } from "../models/mongoose-models/idempotency-model.js";
import { Order } from "../models/mongoose-models/order-model.js";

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