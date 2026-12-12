import { checkLimit } from '../validators/graphql-limit-validatoin.js';
import { updateOrder } from '../../repositories/order.repository.js';
import { createOrder, findOrderById, getAllOrders } from '../../services/order.service.js';
import { getSellerById, getSellerItems } from '../../services/seller.service.js';
import { requireAdmin, requireRole } from '../../authorization/guards.js';
import { validateReqBody } from '../../validators/req-body.validator.js';

const getShipmentForItem = (item, loaders) => {
    if (!item.item_id) {
        return null;
    }

    return loaders.shipmentByItem.load(String(item.item_id));
};

const shipmentStatus = async (item, _args, { loaders }) => {
    const shipment = await getShipmentForItem(item, loaders);

    return shipment?.status ?? item.status;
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

            validateReqBody(input, {
                schema: {
                    customer: 'string',
                    priority: 'string',
                    items: 'array',
                },
                required: ['customer', 'items'],
            });

            const { order } = await createOrder(input, idempotencyKey);

            return order;
        },
    },
};