export const SELLER_ITEMS_QUERY = /* GraphQL */ `
  query SellerItems($filters: SellerItemFilter, $page: Int, $limit: Int) {
    sellerItems(filters: $filters, page: $page, limit: $limit) {
      data {
        item_id
        orderId
        customer
        name
        type
        status
        pickUpAdress { id label city address pincode }
      }
      pageInfo { page limit total totalPages }
    }
  }
`;