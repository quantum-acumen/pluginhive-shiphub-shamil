import { requireAdmin, requireRole } from "../../core/security/guards.js";
import { summaryForSeller } from "../orders/index.js";
import { getSellerById, getSellerItems } from "./seller.service.js";
import { validateReqBody } from "../../core/http/req-body.validator.js";
import { checkLimit } from "../../core/http/check-limit.js";

export const SellerResolver = {
    Query: {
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

        sellerItems: async (_, { filters = {}, page = 1, limit = 20 }, ctx) => {
            requireRole(ctx, ['SELLER']);
            validateReqBody({ filters })
            checkLimit(limit);

            // sellerId comes from the authenticated user, never from args
            const sellerId = ctx.user.sellerId;
            return await getSellerItems({
                sellerId,
                filters: filters,
                page,
                limit
            })
        },

        sellerItemSummary: async (_, _args, ctx) => {
            requireRole(ctx, ['SELLER']);

            // sellerId comes from the authenticated user, never from args
            const sellerId = ctx.user.sellerId;
            return await summaryForSeller(sellerId)
        },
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
}
