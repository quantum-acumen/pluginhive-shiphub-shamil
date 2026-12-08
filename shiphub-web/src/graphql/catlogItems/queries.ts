export const CATALOG_ITEMS_QUERY = /* GraphQL */ `
  query CatalogItems($search: String, $limit: Int!) {
    catalogItems(search: $search, limit: $limit) {
      item_id
      name
      type
    }
  }
`;