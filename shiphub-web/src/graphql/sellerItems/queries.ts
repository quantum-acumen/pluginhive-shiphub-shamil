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
        createdAt
        carrier
        trackingNumber
        pickUpAdress { id label city address pincode }
        shipment {
            id
            status
            trackingNumber
            labelUrl
            carrierStatus
            itemId
        }
      }
      pageInfo { page limit total totalPages }
    }
  }
`;

export const SELLER_ITEMS_SUMMARY_QUERY = /* GraphQL */ `
  query SellerItemsSummary {
    sellerItemSummary {
        totalItems
        byStatus { status count }
    }
  }
`;