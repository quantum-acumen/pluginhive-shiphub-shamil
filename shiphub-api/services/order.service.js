import { Counter } from '../models/mongoose-models/counter-model.js';
import { IdempotencyRecord } from '../models/mongoose-models/idempotency-model.js';
import { HttpError } from '../lib/http-error.js';
import { generateRequestHash } from '../lib/hash.js';
import { validateNewOrder } from '../validators/order.validator.js';
import { findItemsWithPickupAddress } from '../repositories/item.repository.js';
import { validationError } from '../errors/app.errors.js';
import { findAllOrders, findOrderById, insertOrder } from '../repositories/order.repository.js';
import { ITEM_STATUS } from '../constants/item-status.js';
import { buildPaginatedResponse } from '../utils/pagination.js';
import { projectOrderStatus } from './order-status-projection.service.js';
// import { projectItemStatus } from './item-status-projection.service.js';

export { findOrderById } from '../repositories/order.repository.js';

export async function createOrder(input, idempotencyKey) {

    const { isValid, errors, data } = validateNewOrder(input);
    
    if (!isValid) throw validationError(errors.details, errors.fields);

    if (idempotencyKey) {
        // Hash the normalised request so the same items in a different order still match.
        const requestHash = generateRequestHash({
            customer: data.customer,
            priority: data.priority,
            itemIds: [...data.itemIds].sort((a, b) => a - b),
        });

        const replay = await claimIdempotencyKey(idempotencyKey, requestHash);
        if (replay) return { order: replay, isReplay: true };
    }

    try {
        const order = await saveOrder(data);

        const projectionData = {
            type: 'OrderCreated',
            occurredAt: order.createdAt ?? new Date(),
            orderId: order.id,
            customer: order.customer,
            priority: order.priority,
            channel: order.channel,
            createdAt: order.createdAt,
            items: order.items.map((i) => ({
                itemId: i.item_id, 
                sellerId: String(i.sellerId), 
                name: i.name, 
                type: i.type,
                status: i.status,
                pickUpAdress: i.pickUpAdress ? { 
                    id:  i.pickUpAdress.id,
                    pickup_label:  i.pickUpAdress.pickup_label,
                    city:   i.pickUpAdress.city,
                    address: i.pickUpAdress.address,
                    pincode:  i.pickUpAdress.pincode
                } : null,
            })),
        }

        // Read model + search index. Not awaited: the order is saved; this never throws.
        void projectOrderStatus(projectionData);

        if (idempotencyKey) {
            await IdempotencyRecord.updateOne({ key: idempotencyKey }, { resourceId: order.id });
        }
        return { order, isReplay: false };
    } catch (err) {
        // The order was not created, so free the key and let the client retry.
        if (idempotencyKey) {
            await IdempotencyRecord.deleteOne({ key: idempotencyKey, resourceId: { $exists: false } }).catch(() => {});
        }
        throw err;
    }
}

/**
 * Reserves the key BEFORE creating the order. The unique index on `key` makes the insert
 * atomic, so two simultaneous requests can't both create an order (the old
 * find-then-create could).
 * Returns null when this request owns the key, or the existing order for a replay.
 */
async function claimIdempotencyKey(key, requestHash) {
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            await IdempotencyRecord.create({ key, requestHash });
            return null;
        } catch (err) {
            if (err.code !== 11000) throw err; // 11000 = duplicate key, anything else is a real error
        }

        const record = await IdempotencyRecord.findOne({ key });
        if (!record) continue; // deleted between the two calls, try to claim again

        if (record.requestHash !== requestHash) {
            throw new HttpError(422, 'Idempotency key was already used with different data');
        }
        if (!record.resourceId) {
            throw new HttpError(409, 'A request with this idempotency key is still in progress');
        }
        const order = await findOrderById(record.resourceId);
        if (order) return order;
    }
    throw new HttpError(409, 'Could not resolve the idempotency key, please retry');
}

async function saveOrder({ customer, priority, itemIds }) {
    // 1. Look the items up in SQL and fail before touching the counter
    const rows = await findItemsWithPickupAddress(itemIds);
    const byId = new Map(rows.map((row) => [row.item_id, row]));

    const missing = itemIds.filter((id) => !byId.has(id));
    if (missing.length > 0) {
        const message = `unknown items or items without a pickup address: ${missing.join(', ')}`;
        throw validationError(`items: ${message}`, { items: message });
    }

    // 2. Next order id
    const counter = await Counter.findOneAndUpdate(
        { _id: 'orderId' },
        { $inc: { sequence: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    const orderId = `ORD-${String(counter.sequence).padStart(6, '0')}`;

    // 3. Snapshot each item and its pickup hub into the order, so later catalog edits
    //    don't change history. Fields are listed explicitly: nothing from the client is spread in.
    const items = itemIds.map((catalogId, index) => {
        const row = byId.get(catalogId);
        const line = index + 1;
        return {
            item_id: `${orderId}-${line}`, // unique per order line
            catalogItemId: String(row.item_id), // which catalog item it was
            name: row.name,
            type: row.type,
            sellerId: String(row.seller_id),
            pickUpAdress: {
                id: `PICKUP-${orderId}-${line}`,
                pickUpAdressId: String(row.address_id),
                seller_id: String(row.seller_id),
                pickup_label: row.pickup_label,
                city: row.city,
                address: row.address,
                pincode: row.pincode,
            },
            status: ITEM_STATUS.PENDING,
        };
    });

    return insertOrder({ id: orderId, customer, priority, status: 'Pending', items });
}

export async function getAllOrders(filters = {}) {
    const { search, status, priority, page = 1, limit = 10 } = filters;
    
    // 1. Safe pagination & filter normalization in Service
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit, 10) || 20));
    const skip = (safePage - 1) * safeLimit;

    const cleanFilters = {
        search: typeof search === 'string' && search.trim() ? search.trim() : null,
        status: status && status !== 'ALL' ? status : null,
        priority: priority && priority !== 'ALL' ? priority : null,
    };

    const { orders, total, itemStatusCounts } = await findAllOrders({
        filters: cleanFilters,
        skip,
        limit: safeLimit,
    });
    return {
        ...buildPaginatedResponse({
            data: orders,
            total,
            page: safePage,
            limit: safeLimit,
        }),
        itemStatusCounts,
    };
}

