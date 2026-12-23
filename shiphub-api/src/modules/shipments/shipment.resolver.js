import { requireRole } from '../../core/security/guards.js';
import { validateReqBody } from '../../core/http/req-body.validator.js';
import { purchaseShippingLabel } from './booking/carrier-booking.service.js';
import { getShipmentTracking } from './tracking/carrier-tracking.service.js';

export const shipmentResolvers = {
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
