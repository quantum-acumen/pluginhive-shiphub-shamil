import { graphqlRequest } from "@/http/graphql-client";
import { fromPage, orNull, Paged, ServerPage } from "./shared";
import { SELLER_ITEMS_QUERY } from "@/graphql/sellerItems/queries";
import { SellerItem } from "@/types";

export const fetchSellerItems = async (
  args: { status: string; searchQuery: string; page: number; limit: number },
  accessToken: string,
): Promise<Paged<SellerItem>> => {
  const res = await graphqlRequest<{ sellerItems: ServerPage<SellerItem> }>(
    SELLER_ITEMS_QUERY,
    {
        filters: { status: orNull(args.status), search: orNull(args.searchQuery) },
        page: args.page,
        limit: args.limit,
    },
    accessToken,
  );
  return fromPage(res.sellerItems);
};