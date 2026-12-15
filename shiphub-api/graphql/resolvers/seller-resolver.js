import { requireRole } from "../../authorization/guards.js";
import { summaryForSeller, listSellerItems } from "../../models/read-models/orderStatusView.queries.js";
import { getSellerItems } from "../../services/seller.service.js";
import { validateReqBody } from "../../validators/req-body.validator.js";
import { checkLimit } from "../validators/graphql-limit-validatoin.js";

export const SellerResolver = {
    Query: {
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
            return await listSellerItems(sellerId, {
                page, limit,
                status: filters.status, orderId: filters.orderId, search: filters.search,
            });

        },
    }
}