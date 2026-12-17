import { graphqlRequest } from "@/http/graphql-client";
import { fromPage, orNull, Paged, ServerPage } from "./shared";
import { SELLER_ITEMS_QUERY, SELLER_ITEMS_SUMMARY_QUERY } from "@/graphql/sellerItems/queries";
import { SellerItem, sellerItemSummary } from "@/types";
import type { SellerItemFilters } from "@/types/seller.types";
import { authRequest } from "@/http/http-client";
import { SellerEndPoints } from "./endpoints/sellerEndPonts"

/**
 * Seller order items: GET /search/orders. Filters run on database indexes;
 * search/customer/product are typo-tolerant (OpenSearch) when search is up.
 * Paged by order: `total` counts orders, each with this seller's matching items.
 */
export const fetchSellerItems = async (
    args: SellerItemFilters & { page: number; limit: number },
    accessToken: string,
): Promise<Paged<SellerItem>> => {
    const { page, limit, ...filters } = args;
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    for (const [key, value] of Object.entries(filters)) {
        if (value.trim()) params.set(key, value.trim());
    }
    const res: { data: ServerPage<SellerItem> } = await authRequest(
        `${SellerEndPoints.orders}?${params}`,
        accessToken,
    );
    return fromPage(res.data);
};

/** Same list through the GraphQL sellerItems query (same service on the server). */
export const fetchSellerItemsGraphql = async (
  args: SellerItemFilters & { page: number; limit: number },
  accessToken: string,
): Promise<Paged<SellerItem>> => {
    const { page, limit, ...filters } = args;
    const res = await graphqlRequest<{ sellerItems: ServerPage<SellerItem> }>(
        SELLER_ITEMS_QUERY,
        {
            filters: Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, orNull(v.trim())])),
            page,
            limit,
        },
        accessToken,
    );
  return fromPage(res.sellerItems);
};


export const fetchSellerItemsSummary = async (
    accessToken: string,
): Promise<{sellerItemSummary: sellerItemSummary}> => {
    return await graphqlRequest<{sellerItemSummary: sellerItemSummary}>(
        SELLER_ITEMS_SUMMARY_QUERY,
        {},
        accessToken,
    );
};

export const fetchSellerItemsSummaryByRest = async (
    accessToken: string,
): Promise<{data: sellerItemSummary}> => {
    return  await authRequest(SellerEndPoints.dashboardItemSummary,accessToken)

};


