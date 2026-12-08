import { GraphQLError } from 'graphql';
import { checkLimit } from '../validators/graphql-limit-validatoin.js';
import { updateOrder } from '../../repositories/order.repository.js';
import { createOrder, findOrderById, getAllOrders } from '../../services/order.service.js';
import { getSellerById, getSellerItems } from '../../services/seller.service.js';
import { requireAdmin, requireRole } from '../../authorization/guards.js';

export const orderResolvers = {
    Query: {     
        orders: async (_, {page, limit, ...rest}, ctx ) => {

            requireRole(ctx, ['ADMIN']);

            checkLimit(limit)
            return await getAllOrders({...rest, page, limit})
        },

        order: async (_, { id }) => {
            return await findOrderById(id)
        },

        shippedOrders: async (_, {page, limit, ...rest}) => {
            checkLimit(limit)
            return await getAllOrders({filters:{...rest, status: 'Shipped'}, page, limit})
        },

        seller: async (_, { id }) => {
            const {rows} = await getSellerById(id);
            return rows[0] || null
        },
    },

    OrderItem: {
        seller: async (item, _args, context) => {

            const rawSellerId = Number(item.sellerId ?? item.seller_id);

            if (rawSellerId == null) {
                return null;
            }

            // Batch-load via DataLoader in context (replace `sellerLoader` with your exact context key)
            return await context.loaders?.seller.load(rawSellerId);
        },
    },

    Seller: {
        shippedItems: async (seller, { limit = 5 }) => {
            checkLimit(limit);  

            return await getSellerItems({
                sellerId: seller.id,
                filters: { status: 'Shipped'},
                limit
            });
        },
    },

    Mutation: {
        updateOrderStatus: async (_, { id, status }) => {
            const updatedOrder = await updateOrder(id, { status });

            if (!updatedOrder) {
                throw new Error('Order not found');
            }

            return updatedOrder;
        },
        
        createOrder: async (_parent, { input }, { idempotencyKey, ...rest }) => {

                requireAdmin(rest);

                try {
                    const { order } = await createOrder(input, idempotencyKey); // isReplay is available if you want a header
                    return order;
                } catch (err) {
                    throw err;
                }
            },
        },
};


    

