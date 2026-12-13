import { checkLimit } from '../validators/graphql-limit-validatoin.js';
import { updateOrder, calculateOrderStatus } from '../../repositories/order.repository.js';
import { createOrder, findOrderById, getAllOrders } from '../../services/order.service.js';
import { getSellerById, getSellerItems } from '../../services/seller.service.js';
import { requireAdmin, requireRole } from '../../authorization/guards.js';
import { validateReqBody } from '../../validators/req-body.validator.js';
import { mapShipmentStatusToItemStatus } from '../../constants/item-status.js';
import { ordersCreatedTotal, orderFailureOutcome } from '../../lib/metrics.js';

const getShipmentForItem = (item, loaders) => {
    if (!item.item_id) {
        return null;
    }

    return loaders.shipmentByItem.load(String(item.item_id));
};

// Item status is never a raw carrier/shipment status: derive the rigid
// item value from the shipment, fall back to the stored item status.
const shipmentStatus = async (item, _args, { loaders }) => {
    const shipment = await getShipmentForItem(item, loaders);

    return (
        mapShipmentStatusToItemStatus(shipment?.status) ?? item.status
    );
};

const shipmentResolver = async (item, _args, { loaders }) => {
   return await getShipmentForItem(item, loaders);
 
};

export const orderResolvers = {
    Query: {
        orders: async (_, { page, limit, ...rest }, ctx) => {
            requireRole(ctx, ['ADMIN']);

            validateReqBody(rest);

            checkLimit(limit);

            return await getAllOrders({ ...rest, page, limit });
        },

        order: async (_, { id }, ctx) => {
            requireAdmin(ctx);

            validateReqBody(
                { id },
                {
                    schema: { id: 'string' },
                    required: ['id'],
                }
            );

            return await findOrderById(id);
        },

        shippedOrders: async (_, { page, limit, ...rest }, ctx) => {
            requireAdmin(ctx);

            checkLimit(limit);
            validateReqBody(rest);

            return await getAllOrders({
                filters: { ...rest, status: 'Shipped' },
                page,
                limit,
            });
        },

        seller: async (_, { id }, ctx) => {
            requireAdmin(ctx);

            validateReqBody(
                { id },
                {
                    schema: { id: 'string' },
                    required: ['id'],
                }
            );

            const { rows } = await getSellerById(id);
            return rows[0] || null;
        },
    },

    Order: {
        // Order status follows the same item statuses the admin sees in the list.
        status: async (order, _args, ctx) => {
            if (!order.items?.length) return order.status;

            const items = await Promise.all(
                order.items.map(async (item) => ({
                    status: await shipmentStatus(item, _args, ctx),
                }))
            );

            return calculateOrderStatus(items);
        },
    },

    OrderItem: {
        status: shipmentStatus, 
        seller: async (item, _args, context) => {
            const rawSellerId = item.sellerId ?? item.seller_id;

            if (rawSellerId === null || rawSellerId === undefined) {
                return null;
            }

            const sellerId = Number(rawSellerId);
            if (!Number.isInteger(sellerId) || sellerId <= 0) {
                return null;
            }

            return await context.loaders?.seller.load(sellerId);

        },
    },

    SellerItem: {                    
        status: shipmentStatus,
        shipment: shipmentResolver,
    },
    
    Seller: {
        shippedItems: async (seller, { limit = 5 }) => {
            checkLimit(limit);

            return await getSellerItems({
                sellerId: seller.id,
                filters: { status: 'Shipped' },
                limit,
            });
        },
    },

    Mutation: {
        updateOrderStatus: async (_, { id, status }, ctx) => {
            requireAdmin(ctx);

            validateReqBody(
                { id, status },
                {
                    schema: {
                        id: 'string',
                        status: 'string',
                    },
                    required: ['id', 'status'],
                }
            );

            const updatedOrder = await updateOrder(id, { status });

            if (!updatedOrder) {
                throw new Error('Order not found');
            }

            return updatedOrder;
        },

        createOrder: async (_parent, { input }, { idempotencyKey, ...rest }) => {
            requireAdmin(rest);

            // Every attempt is counted once: created, replayed (idempotent
            // retry), rejected (caller's fault, 4xx) or failed (ours, 5xx).
            try {
                validateReqBody(input, {
                    schema: {
                        customer: 'string',
                        priority: 'string',
                        items: 'array',
                    },
                    required: ['customer', 'items'],
                });

                const { order, isReplay } = await createOrder(input, idempotencyKey);

                ordersCreatedTotal.inc({ outcome: isReplay ? 'replayed' : 'created' });
                return order;
            } catch (err) {
                ordersCreatedTotal.inc({ outcome: orderFailureOutcome(err) });
                throw err;
            }
        },
    },
};