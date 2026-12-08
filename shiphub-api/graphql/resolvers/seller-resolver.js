import { requireRole } from "../../authorization/guards.js";
import { getSellerItems } from "../../services/seller.service.js";
import { checkLimit } from "../validators/graphql-limit-validatoin.js";

export const SellerResolver = {
    Query: {
        sellerItems: async (_, { filters = {}, page = 1, limit = 20 }, ctx) => {
            requireRole(ctx, ['SELLER']);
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
    }
}