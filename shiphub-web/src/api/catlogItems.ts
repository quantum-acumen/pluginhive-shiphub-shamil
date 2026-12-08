import type { CatalogItem } from '../types';
import { graphqlRequest } from '../http/graphql-client';
import { CATALOG_ITEMS_QUERY } from '../graphql/catlogItems/queries';
import { orNull } from './shared';

export const fetchCatalogItems = async ({
    searchQuery,
    limit = 50,
}: {
    searchQuery: string;
    limit?: number;
}, accessToken: string): Promise<CatalogItem[]> => {
    const res = await graphqlRequest<{ catalogItems: CatalogItem[] }>(CATALOG_ITEMS_QUERY, {
        search: orNull(searchQuery.trim()),
        limit,
    }, accessToken);
    return res.catalogItems;
};