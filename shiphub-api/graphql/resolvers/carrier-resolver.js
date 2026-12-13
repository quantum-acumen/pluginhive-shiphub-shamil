import { requireRole } from '../../authorization/guards.js';
import { purchaseShippingLabel } from '../../services/carrier-booking.service.js';
import { getShipmentTracking } from '../../services/carrier-tracking.service.js';

import {
    getShippingRatesForItem,
} from '../../services/shipping-rate.service.js';
import { validateReqBody } from '../../validators/req-body.validator.js';
import { setCarrierEnabled } from '../../services/carrier-admin.service.js';

export const carrierResolvers = {

    Query: {
        shipmentTracking: async (_, { shipmentId, refresh = false }, ctx) => {
            const user = requireRole(ctx, ['SELLER', 'ADMIN']);

            // Sellers are scoped to their own shipments; admins see all.
            const shipment = await getShipmentTracking({
                shipmentId,
                sellerId: user.role === 'SELLER' ? user.sellerId : null,
                refresh,
            });

            return {
                shipmentId: shipment.id,
                shipmentReference: shipment.shipmentReference,
                itemId: shipment.itemId,
                carrier: shipment.carrierCode,
                carrierName: shipment.carrierName,
                trackingNumber: shipment.trackingNumber,
                status: shipment.status,
                carrierStatus: shipment.carrierStatus,
                itemStatus: shipment.itemStatus,
                events: shipment.trackingEvents,
                historySource: shipment.historySource,
                lastTrackedAt: shipment.lastTrackedAt,
            };
        },
    },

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