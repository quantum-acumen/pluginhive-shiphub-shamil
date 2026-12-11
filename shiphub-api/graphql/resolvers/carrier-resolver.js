import { requireRole } from '../../authorization/guards.js';
import { purchaseShippingLabel } from '../../services/carrier-booking.service.js';
// import { refreshShipmentTracking } from '../../services/carrier-tracking.service.js';

import {
    getShippingRatesForItem,
} from '../../services/shipping-rate.service.js';
import { validateReqBody } from '../../validators/req-body.validator.js';

export const carrierResolvers = {

    Mutation: {
        getShippingRates: async (_, { input }, ctx) => {
            requireRole(ctx, ['SELLER']);
            validateReqBody({ input })
        
            return await getShippingRatesForItem({
                itemId: input.itemId,
                sellerId: ctx.user.sellerId,
            });
        },

        purchaseShippingLabel: async (_, { input }, ctx) => {
            requireRole(ctx, ['SELLER']);
            validateReqBody(input, {
                schema: {
                    quoteId: "string",
                    idempotencyKey: "string",
                },
            });

            return await purchaseShippingLabel({
                quoteId: input.quoteId,
                idempotencyKey: input.idempotencyKey,
                sellerId: ctx.user.sellerId,
            });
        },

    },
};