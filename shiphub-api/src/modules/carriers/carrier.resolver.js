import { requireRole } from '../../core/security/guards.js';
import { validateReqBody } from '../../core/http/req-body.validator.js';
import { getShippingRatesForItem } from './rates/shipping-rate.service.js';
import { setCarrierEnabled } from './admin/carrier-admin.service.js';

export const carrierResolvers = {
    Mutation: {
        setCarrierEnabled: async (_, { carrierCode, enabled }, ctx) => {
            requireRole(ctx, ['ADMIN']);
            return setCarrierEnabled({ carrierCode, enabled });
        },

        getShippingRates: async (_, { input }, ctx) => {
            requireRole(ctx, ['SELLER']);
            validateReqBody({ input })
        
            return await getShippingRatesForItem({
                itemId: input.itemId,
                sellerId: ctx.user.sellerId,
            });
        },
    },
};
