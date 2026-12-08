import { requireRole } from '../../authorization/guards.js';
import { purchaseShippingLabel } from '../../services/carrier-booking.service.js';
// import { refreshShipmentTracking } from '../../services/carrier-tracking.service.js';

import {
    getShippingRatesForItem,
} from '../../services/shipping-rate.service.js';

export const carrierResolvers = {
    Query: {
        carrierShipment: async (_, { id }, ctx) => {
            requireRole(ctx, ['SELLER']);

            return getCarrierShipmentById({
                shipmentId: id,
                sellerId: ctx.user.sellerId,
            });
        },

        carrierShipmentByItem: async (_, { itemId }, ctx) => {
            requireRole(ctx, ['SELLER']);

            return getCarrierShipmentByItem({
                itemId,
                sellerId: ctx.user.sellerId,
            });
        },
    }, 

    Mutation: {
        getShippingRates: async (_, { input }, ctx) => {
            requireRole(ctx, ['SELLER']);
        
            return await getShippingRatesForItem({
                itemId: input.itemId,
                sellerId: ctx.user.sellerId,
            });
        },

        purchaseShippingLabel: async (_, { input }, ctx) => {
            requireRole(ctx, ['SELLER']);

            const a = await purchaseShippingLabel({
                quoteId: input.quoteId,
                idempotencyKey: input.idempotencyKey,
                sellerId: ctx.user.sellerId,
            });

            console.dir(a)
            return a
        },

        // refreshShipmentTracking: async (_, { shipmentId }, ctx) => {
        //     requireRole(ctx, ['SELLER']);

        //     return refreshShipmentTracking({
        //         shipmentId,
        //         sellerId: ctx.user.sellerId,
        //     });
        // },
    },
};